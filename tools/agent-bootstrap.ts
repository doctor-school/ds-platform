#!/usr/bin/env tsx
/**
 * tools/agent-bootstrap.ts — deterministic session bootstrap.
 *
 * Spec: apps/docs/content/adr/0007-ai-stack-design-en.md §4
 * ADR:  apps/docs/content/adr/0007-ai-stack-en.md §2.5
 *
 * Prints a ≤ 2 KB markdown snapshot of git + GitHub state + active spec metadata.
 * Used by the SessionStart hook (pnpm bootstrap), or the manual fallback
 * required by AGENTS.md §3.5 and portable agent discipline at session entry.
 *
 * FACTS ONLY (#1700). The former `## Recommendation` rollup is gone: it was a
 * derived re-ranking of the same buckets printed just above it, and AGENTS.md
 * §3.5 already forbids treating it as ground truth. The agent triages the open
 * board itself (`pnpm backlog:triage`); the bootstrap reports state.
 *
 * `## Epics` (#2957): every open `epic:` Issue with its native sub-issue bar
 * (`<completed>/<total> sub-issues closed`) and each open child as `ready` or
 * `blocked … — by #X` (open native `blocked_by` edges). Which child is next is
 * the lead's call per track (#3560), so none is marked. A failed fetch prints
 * `(unknown — see Warnings)`.
 *
 * `## Stage suite (main)` (#3269): the newest main commit's `stage-suite` status
 * and the newest green SHA (`tools/staging/stage-suite.mjs`, shared with
 * `pnpm pr:land`); a `## Warnings` row when main is red (naming the first red
 * commit of the streak) or the newest commit has no verdict > 1 h after it.
 *
 * `## Release holds` (#3643): every OPEN Issue named by `Release-requires:` in
 * a PR merged on main but not yet on prod (`<prod sha>..origin/main`, parsed by
 * the release gate's `extractReleaseRequires`), as `#N <title> — held by PR #M`
 * plus its owner state from facts — open PR(s) referencing `#N`, a claim /
 * worktree signal, or `NO OWNER (no PR, no claim)`. Closed prerequisites are
 * omitted; a malformed declaration is its own row; a failed source prints
 * `unavailable`; unowned holds add one count-only `## Warnings` row.
 *
 * `## Team chat` (#4677): the private desk's counts (team-chat design §4.8) —
 * untriaged log messages, requests in `proposal`, requests in
 * `awaiting-release` — from one bounded GraphQL call, plus a warning when the
 * last successful desk run is older than 3 h (#4726). Unlike every other
 * source, an unreachable desk prints NOTHING (no section, no warning): most
 * sessions have no access to the private repo, and its absence is not a fault.
 *
 * Weekly repair (#5087): one `## Warnings` row per open non-draft PR whose head
 * branch in this repository ends in `-weekly-repair`, from the PR list already fetched.
 *
 * Hard rule: NEVER throw an unhandled error. Every failure path returns a
 * printable warning so the SessionStart hook does not crash. Exit code is
 * always 0 (warnings reported in a "Warnings" section).
 */
import { execa } from "execa";
import { readFile, rm, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";
import { scanHarnessSessions } from "./agent/session-activity.mjs";
import { isCodex } from "./hooks/harness.mjs";
import { gitWorktreeRoots } from "./hooks/worktree-path-guard.mjs";
import {
  evaluateMainSync,
  mainSyncFixCommand,
  mainSyncMessage,
  primaryWorktreePath,
  probeMainSync,
} from "./main-sync";
import {
  claimLabel,
  detectClaim,
  fetchClaimComments,
  issueStream,
  probeClaim,
  worktreeClaimMtime,
} from "./backlog-triage";
import { extractReleaseRequires } from "./deploy/release-gate.mjs";
import { extractPrNumbers } from "./deploy/release-notes.mjs";
import {
  evaluateProjectReality,
  probeProjectReality,
  releaseFromProbe,
  renderProjectReality,
  type ProjectRealityProbe,
} from "./project-reality";
import {
  evaluateContextStaleness,
  probeContextFreshness,
  renderContextFreshness,
} from "./context-freshness";
import {
  buildBoardItemsPageQuery,
  parseBoardItemsPage,
} from "./gh/lib/projects-v2.mjs";
import {
  parseIssueBoardNode,
  roadmapHygiene,
  roadmapHygieneWarnings,
} from "./gh/lib/roadmap-taxonomy.mjs";
import { unreviewedShowPrs } from "./gh/merge-gate.mjs";
import { loadTrackQueues, renderTracksSection } from "./track-queues";
import { teamChatDeskRepo } from "./team-chat/clients.mjs";
import { LOG_LABEL } from "./team-chat/desk-records.mjs";
import {
  probeStageSlots,
  renderStageSlotSection,
} from "./staging/slot-probe.mjs";
import {
  probeStageSuite,
  renderStageSuiteSection,
  stageSuiteWarnings,
} from "./staging/stage-suite.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

interface Warn {
  source: string;
  message: string;
}
const warnings: Warn[] = [];

function note(source: string, err: unknown): void {
  const message =
    err instanceof Error ? err.message.split("\n")[0] : String(err);
  warnings.push({ source, message });
}

/**
 * Roadmap-hygiene warnings (#1729): sweep the Projects v2 board with the single
 * sanctioned paginated GraphQL scan (#984 — never `gh project item-list`) and
 * classify every OPEN Issue row against the spec §7.1 taxonomy. Bootstrap is
 * FACTS-ONLY (#1700) and runs on EVERY SessionStart, so the findings are rolled
 * up to ONE `## Warnings` row per rule carrying the count only — the per-Issue
 * list lives in `pnpm backlog:triage`. Never throws: a scan failure degrades to
 * a single warning, so SessionStart still exits 0.
 */
async function roadmapHygieneRows(): Promise<Warn[]> {
  try {
    const rows: unknown[] = [];
    let after: string | null = null;
    // Hard page cap as a runaway guard (≈100 pages = 10k items ≫ any real board).
    for (let page = 0; page < 100; page++) {
      const { stdout } = await execa(
        "gh",
        ["api", "graphql", "-f", `query=${buildBoardItemsPageQuery(after)}`],
        { cwd: REPO_ROOT },
      );
      const parsed = JSON.parse(stdout) as {
        data?: unknown;
        errors?: Array<{ message?: string }>;
      };
      if (Array.isArray(parsed.errors) && parsed.errors.length > 0)
        throw new Error(
          `GraphQL errors: ${parsed.errors.map((e) => e.message).join("; ")}`,
        );
      const pageData = parseBoardItemsPage(parsed.data);
      if (!pageData) break;
      for (const node of pageData.nodes) {
        const row = parseIssueBoardNode(node);
        if (row) rows.push(row);
      }
      if (!pageData.hasNextPage) break;
      after = pageData.endCursor;
      if (!after) break;
    }
    return roadmapHygieneWarnings(roadmapHygiene(rows));
  } catch (e) {
    note("roadmap hygiene board scan", e);
    return [];
  }
}

export interface GitState {
  branch: string;
  clean: boolean;
  recent: string[];
  aheadOfMain: string; // "?" if unknown
  behindMain?: string; // absent for legacy callers; "?" if unknown
}

/** Label the CURRENT checkout branch separately from the primary checkout's
 * local `main` freshness banner. A feature worktree may be in sync while the
 * primary checkout main is behind; naming both subjects prevents a false
 * contradiction in the bootstrap output (#1243). */
export function renderCurrentBranchSummary(git: GitState): string {
  const behind = git.behindMain ?? "?";
  const relation =
    git.aheadOfMain === "?" || behind === "?"
      ? "origin/main relation unknown"
      : git.aheadOfMain === "0" && behind === "0"
        ? "current branch in sync with origin/main"
        : git.aheadOfMain === "0"
          ? `current branch ${behind} behind origin/main`
          : behind === "0"
            ? `current branch ${git.aheadOfMain} ahead of origin/main`
            : `current branch diverged from origin/main (${git.aheadOfMain} ahead, ${behind} behind)`;
  return `- Current checkout branch: \`${git.branch}\` ${git.clean ? "(clean)" : "(DIRTY)"} — ${relation}`;
}

async function gitState(): Promise<GitState> {
  let branch = "(unknown)";
  let clean = true;
  let recent: string[] = [];
  let aheadOfMain = "?";
  let behindMain = "?";

  try {
    const { stdout } = await execa("git", ["branch", "--show-current"], {
      cwd: REPO_ROOT,
    });
    branch = stdout.trim() || "(detached)";
  } catch (e) {
    note("git branch", e);
  }

  try {
    const { stdout } = await execa("git", ["status", "--porcelain"], {
      cwd: REPO_ROOT,
    });
    clean = stdout.trim() === "";
  } catch (e) {
    note("git status", e);
  }

  try {
    const { stdout } = await execa("git", ["log", "-5", "--pretty=%h %s"], {
      cwd: REPO_ROOT,
    });
    recent = stdout.split("\n").filter(Boolean);
  } catch (e) {
    note("git log", e);
  }

  try {
    const { stdout } = await execa(
      "git",
      ["rev-list", "--left-right", "--count", "origin/main...HEAD"],
      {
        cwd: REPO_ROOT,
      },
    );
    const [behind, ahead] = stdout.trim().split(/\s+/);
    behindMain = /^\d+$/.test(behind) ? behind : "?";
    aheadOfMain = /^\d+$/.test(ahead) ? ahead : "?";
  } catch {
    // origin/main not fetched yet — common on fresh clone / fresh repo.
    aheadOfMain = "?";
    behindMain = "?";
  }

  return { branch, clean, recent, aheadOfMain, behindMain };
}

interface GhIssue {
  number: number;
  title: string;
  labels?: Array<{ name: string }>;
  milestone?: { title: string } | null;
  assignees?: Array<{ login: string }>;
  updatedAt?: string;
  body?: string;
}

interface GhPR {
  number: number;
  title: string;
  reviewDecision?: string | null;
  updatedAt?: string;
  headRefName?: string;
  isDraft?: boolean;
  isCrossRepository?: boolean;
  author?: { login: string };
  statusCheckRollup?: Array<{
    conclusion?: string | null;
    status?: string | null;
  }>;
}

interface GhPRGroups {
  mine: GhPR[];
  others: GhPR[];
}

type CiState = "red" | "yellow" | "green" | "none";

function ciState(p: GhPR): CiState {
  const rollup = p.statusCheckRollup ?? [];
  if (rollup.length === 0) return "none";
  if (
    rollup.some(
      (c) =>
        c.conclusion === "FAILURE" ||
        c.conclusion === "TIMED_OUT" ||
        c.conclusion === "CANCELLED" ||
        c.conclusion === "STARTUP_FAILURE",
    )
  ) {
    return "red";
  }
  if (rollup.some((c) => c.status !== "COMPLETED")) return "yellow";
  return "green";
}

const CI_BADGE: Record<CiState, string> = {
  red: "CI ❌",
  yellow: "CI ⏳",
  green: "CI ✅",
  none: "CI —",
};

const CI_RANK: Record<CiState, number> = {
  red: 0,
  yellow: 1,
  green: 2,
  none: 3,
};

async function ghIssues(args: string[]): Promise<GhIssue[]> {
  try {
    const { stdout } = await execa(
      "gh",
      [
        "issue",
        "list",
        ...args,
        "--json",
        "number,title,labels,milestone,assignees,updatedAt,body",
      ],
      { cwd: REPO_ROOT },
    );
    return JSON.parse(stdout) as GhIssue[];
  } catch (e) {
    note(`gh issue list ${args.join(" ")}`, e);
    return [];
  }
}

/** `gh issue list` has no `--no-assignee` flag in all versions — post-filter. */
async function ghUnassignedIssues(args: string[]): Promise<GhIssue[]> {
  const all = await ghIssues(args);
  return all.filter((i) => !i.assignees || i.assignees.length === 0);
}

/**
 * Raw count of ALL open issues — independent of the agent-ready/working/awaiting
 * labels (#306). This is the un-maskable backlog signal: an empty triage bucket
 * must never present as an empty board. Returns `null` on failure so the caller
 * can print "(unknown)" rather than a misleading "0".
 */
async function ghOpenIssueCount(): Promise<number | null> {
  try {
    const { stdout } = await execa(
      "gh",
      [
        "issue",
        "list",
        "--state",
        "open",
        "--limit",
        "200",
        "--json",
        "number",
      ],
      { cwd: REPO_ROOT },
    );
    return (JSON.parse(stdout) as Array<{ number: number }>).length;
  } catch (e) {
    note("gh issue list --state open", e);
    return null;
  }
}

async function meLogin(): Promise<string> {
  try {
    const { stdout } = await execa("gh", ["api", "user", "--jq", ".login"], {
      cwd: REPO_ROOT,
    });
    return stdout.trim();
  } catch (e) {
    note("gh api user", e);
    return "";
  }
}

/** `gh pr list --json` fields of the open PR list. */
export const OPEN_PR_FIELDS =
  "number,title,reviewDecision,updatedAt,headRefName,isDraft,isCrossRepository,author,statusCheckRollup";

async function ghPRs(): Promise<GhPRGroups> {
  try {
    const [{ stdout }, me] = await Promise.all([
      execa(
        "gh",
        [
          "pr",
          "list",
          "--state",
          "open",
          "--limit",
          "50",
          "--json",
          OPEN_PR_FIELDS,
        ],
        { cwd: REPO_ROOT },
      ),
      meLogin(),
    ]);
    const all = JSON.parse(stdout) as GhPR[];
    const mine: GhPR[] = [];
    const others: GhPR[] = [];
    for (const p of all) {
      if (me && p.author?.login === me) mine.push(p);
      else others.push(p);
    }
    others.sort((a, b) => CI_RANK[ciState(a)] - CI_RANK[ciState(b)]);
    return { mine, others };
  } catch (e) {
    note("gh pr list", e);
    return { mine: [], others: [] };
  }
}

/**
 * One row per open weekly flaky-test repair PR (#5087): the scheduled session
 * stops at the open PR, so a local session has to land it. A fork is never that
 * session's, and the repository is public. An unreadable PR list arrives here as
 * empty groups — `ghPRs` has already noted it.
 */
export function weeklyRepairWarnings({ mine, others }: GhPRGroups): Warn[] {
  return [...mine, ...others]
    .filter(
      (p) =>
        !p.isDraft &&
        !p.isCrossRepository &&
        p.headRefName?.endsWith("-weekly-repair"),
    )
    .map((p) => ({
      source: "weekly repair PR",
      message: `#${p.number} ${p.title} — ${CI_BADGE[ciState(p)]} — waits for a local lead: apps/docs/content/skills/repair-flaky-test/SKILL.md → Review and landing`,
    }));
}

// ── post-merge Show review (#2808) ──────────────────────────────────────────
// A verified Show PR merges on green CI; its Mode (a) review runs after the
// merge. This section is what keeps that review from being forgotten: a Show
// PR stays listed until its verdict exists — there is no rolling window.
//
// The rule's effective start. PRs merged before it were under the old rule
// (Show reviewed before merge) and owe nothing. Set when #2808 was finalised
// (its rework commit, on top of origin/main 118493a0); a pre-rule Show PR
// merged between this instant and #2808's landing carries its pre-merge
// verdict pinned to the merged head, which `unreviewedShowPrs` already clears.
export const SHOW_REVIEW_SINCE = "2026-10-12T10:19:42Z";
/** `gh pr list --limit`; a full page is reported, never silently truncated. */
export const SHOW_REVIEW_LIMIT = 100;

export function showReviewSearchQuery(): string {
  return `"Change-tier: show" in:body merged:>=${SHOW_REVIEW_SINCE.slice(0, 10)}`;
}

interface MergedPR {
  number: number;
  title: string;
  mergedAt: string | null;
}

/** The search returned a full page: older Show PRs may be missing. */
export function showReviewWarning(prs: unknown[] | null): Warn | null {
  if (prs === null || prs.length < SHOW_REVIEW_LIMIT) return null;
  return {
    source: "gh pr list (merged show)",
    message: `hit the ${SHOW_REVIEW_LIMIT}-row limit — the post-merge Show review list may be incomplete; raise SHOW_REVIEW_LIMIT in tools/agent-bootstrap.ts`,
  };
}

/** `null` = the source could not be read (rendered as unavailable, not none). */
export function renderShowReviewSection(prs: unknown[] | null): string[] {
  const head = "## Show PRs awaiting post-merge Mode (a)";
  if (prs === null)
    return [head, "(unavailable — gh pr list failed; see Warnings)"];
  const sinceMs = Date.parse(SHOW_REVIEW_SINCE);
  const owing = (unreviewedShowPrs(prs) as MergedPR[]).filter(
    (p) => Date.parse(p.mergedAt ?? "") >= sinceMs,
  );
  if (owing.length === 0)
    return [head, `(none merged since ${SHOW_REVIEW_SINCE})`];
  return [
    head,
    ...owing.map(
      (p) =>
        `- #${p.number} ${p.title} — merged ${(p.mergedAt ?? "").slice(0, 10)} · dispatch request-mode-a-review (post-merge)`,
    ),
  ];
}

async function ghMergedShowPRs(): Promise<unknown[] | null> {
  try {
    const { stdout } = await execa(
      "gh",
      [
        "pr",
        "list",
        "--state",
        "merged",
        "--search",
        showReviewSearchQuery(),
        "--limit",
        String(SHOW_REVIEW_LIMIT),
        "--json",
        "number,title,body,mergedAt,headRefOid,reviews,comments",
      ],
      { cwd: REPO_ROOT },
    );
    return JSON.parse(stdout) as unknown[];
  } catch (e) {
    note("gh pr list (merged show)", e);
    return null;
  }
}

// ── Release holds (#3643) ───────────────────────────────────────────────────
// A `Release-requires: #N` prerequisite on a merged PR holds the next release
// (repo-conventions «Deferred prod action»), but only `release-gate.mjs` read
// it, at deploy time. A hold left by a rotated session was then invisible: this
// section prints each open prerequisite on main with its owner state from facts.

/** `gh pr list --limit` for the merged-since-prod search; a full page warns. */
export const RELEASE_HOLDS_LIMIT = 100;

export interface ReleaseHoldRow {
  issue: number;
  title: string;
  state: "OPEN" | "CLOSED";
  /** Merged-undeployed PRs declaring this Issue in `Release-requires`. */
  heldBy: number[];
  /** Open PRs that reference the Issue (body, title or branch). */
  prs: number[];
  /** `claimLabel` of a claim/worktree signal, or null. */
  claim: string | null;
  /** The claim comments could not be read: owner state unknown, never NO OWNER. */
  ownerUnavailable: boolean;
}

/** `null` = a source could not be read (rendered unavailable, never none). */
export interface ReleaseHolds {
  rows: ReleaseHoldRow[];
  /** PRs whose `Release-requires` line the gate parser rejects. */
  malformed: number[];
}

/**
 * Prerequisite → declaring PRs, over the PRs on main but not on prod only.
 * Parsing is `extractReleaseRequires` — the release gate's own parser.
 */
export function collectReleaseHolds(
  prs: Array<{ number: number; body?: string | null }>,
  undeployed: ReadonlySet<number>,
): { heldBy: Map<number, number[]>; malformed: number[] } {
  const heldBy = new Map<number, number[]>();
  const malformed: number[] = [];
  for (const pr of [...prs].sort((a, b) => a.number - b.number)) {
    if (!undeployed.has(pr.number)) continue;
    let refs: number[];
    try {
      refs = extractReleaseRequires(pr.body ?? "") as number[];
    } catch {
      malformed.push(pr.number);
      continue;
    }
    for (const n of refs) heldBy.set(n, [...(heldBy.get(n) ?? []), pr.number]);
  }
  return { heldBy, malformed };
}

/** Open PRs whose body/title names `#N` / `(N)` or whose branch is `<prefix>/N-…`. */
export function referencingOpenPrs(
  issue: number,
  openPrs: Array<{
    number: number;
    title?: string | null;
    body?: string | null;
    headRefName?: string | null;
  }>,
): number[] {
  const ref = new RegExp(`#${issue}(?!\\d)`);
  const titleRef = new RegExp(`(?:#|\\()${issue}(?!\\d)`);
  const branch = new RegExp(`^[^/]+/${issue}-`);
  return openPrs
    .filter(
      (p) =>
        ref.test(p.body ?? "") ||
        titleRef.test(p.title ?? "") ||
        branch.test(p.headRefName ?? ""),
    )
    .map((p) => p.number)
    .sort((a, b) => a - b);
}

const NO_OWNER = "NO OWNER (no PR, no claim)";

/**
 * The merged-PR search, bounded by the prod commit's date in UTC: `%cI`
 * carries the committer's offset, while GitHub's `merged:` qualifier is UTC.
 */
export function releaseHoldsSearchQuery(prodCommitIso: string): string {
  const ms = Date.parse(prodCommitIso.trim());
  if (Number.isNaN(ms))
    throw new Error(`unparsable prod commit date: ${prodCommitIso.trim()}`);
  return `"Release-requires" in:body merged:>=${new Date(ms).toISOString().slice(0, 10)}`;
}

function openHolds(holds: ReleaseHolds): ReleaseHoldRow[] {
  return holds.rows.filter((r) => r.state === "OPEN");
}

export function renderReleaseHoldsSection(
  holds: ReleaseHolds | null,
): string[] {
  const head = "## Release holds";
  if (holds === null) return [head, "(unavailable — see Warnings)"];
  const lines = openHolds(holds).map((r) => {
    const owner = [
      ...r.prs.map((n) => `PR #${n}`),
      ...(r.claim ? [r.claim] : []),
    ];
    const by = r.heldBy.map((n) => `PR #${n}`).join(", ");
    const state =
      owner.length > 0
        ? owner.join(" · ")
        : r.ownerUnavailable
          ? "owner unavailable (claim fetch failed) — see Warnings"
          : NO_OWNER;
    return `- #${r.issue} ${r.title} — held by ${by} — ${state}`;
  });
  for (const n of holds.malformed)
    lines.push(`- PR #${n} — malformed Release-requires`);
  return [head, ...(lines.length > 0 ? lines : ["(none)"])];
}

/** One Warnings row carrying the count of unowned holds (count only). */
export function releaseHoldsWarning(holds: ReleaseHolds | null): Warn | null {
  if (holds === null) return null;
  const n = openHolds(holds).filter(
    (r) => r.prs.length === 0 && !r.claim && !r.ownerUnavailable,
  ).length;
  if (n === 0) return null;
  return {
    source: "Release holds",
    message: `${n} open Release-requires prerequisite(s) on main have ${NO_OWNER} — see ## Release holds`,
  };
}

/**
 * Collector: PRs in `<prod sha>..origin/main` (squash subjects), their bodies
 * from ONE merged-PR search bounded by the prod commit's date, then each
 * declared Issue's state, the open PRs and the claim probe. Any failed source
 * → `null` + a Warnings row. Never throws. Discovery rides GitHub's search
 * index, which can lag a just-merged PR or a just-edited body; this is a
 * session-entry view — `release-gate.mjs` re-reads every PR and stays the
 * authoritative check at deploy time.
 */
async function probeReleaseHolds(
  realityProbe: ProjectRealityProbe,
): Promise<ReleaseHolds | null> {
  try {
    const prodSha = realityProbe.healthSha ?? realityProbe.deploymentSha;
    if (!prodSha) throw new Error("no prod SHA (health/Deployment) to anchor");
    const [{ stdout: subjects }, { stdout: prodDate }] = await Promise.all([
      execa("git", ["log", "--format=%s", `${prodSha}..origin/main`], {
        cwd: REPO_ROOT,
      }),
      execa("git", ["log", "-1", "--format=%cI", prodSha], { cwd: REPO_ROOT }),
    ]);
    const undeployed = new Set(
      extractPrNumbers(subjects.split(/\r?\n/).filter(Boolean)) as number[],
    );
    if (undeployed.size === 0) return { rows: [], malformed: [] };
    const { stdout: mergedOut } = await execa(
      "gh",
      [
        "pr",
        "list",
        "--state",
        "merged",
        "--search",
        releaseHoldsSearchQuery(prodDate),
        "--limit",
        String(RELEASE_HOLDS_LIMIT),
        "--json",
        "number,body",
      ],
      { cwd: REPO_ROOT },
    );
    const merged = JSON.parse(mergedOut) as Array<{
      number: number;
      body: string;
    }>;
    if (merged.length >= RELEASE_HOLDS_LIMIT)
      warnings.push({
        source: "gh pr list (release holds)",
        message: `hit the ${RELEASE_HOLDS_LIMIT}-row limit — release holds may be incomplete; raise RELEASE_HOLDS_LIMIT in tools/agent-bootstrap.ts`,
      });
    const { heldBy, malformed } = collectReleaseHolds(merged, undeployed);
    if (heldBy.size === 0) return { rows: [], malformed };
    const issues = await Promise.all(
      [...heldBy.keys()].map(async (n) => {
        const issue = await ghApiJson<{ title?: string; state?: string }>(
          `repos/{owner}/{repo}/issues/${n}`,
        );
        return { n, issue };
      }),
    );
    const open = issues.filter((i) => i.issue.state !== "closed");
    const openPrs =
      open.length === 0
        ? []
        : (JSON.parse(
            (
              await execa(
                "gh",
                [
                  "pr",
                  "list",
                  "--state",
                  "open",
                  "--limit",
                  String(RELEASE_HOLDS_LIMIT),
                  "--json",
                  "number,title,body,headRefName",
                ],
                { cwd: REPO_ROOT },
              )
            ).stdout,
          ) as Parameters<typeof referencingOpenPrs>[1]);
    if (openPrs.length >= RELEASE_HOLDS_LIMIT)
      warnings.push({
        source: "gh pr list (release holds, open)",
        message: `hit the ${RELEASE_HOLDS_LIMIT}-row limit — a PR working on a hold may be missed; raise RELEASE_HOLDS_LIMIT in tools/agent-bootstrap.ts`,
      });
    const mainRoot = await primaryWorktreePath(REPO_ROOT);
    const nowMs = Date.now();
    const rows = await Promise.all(
      issues.map(async ({ n, issue }): Promise<ReleaseHoldRow> => {
        const isOpen = issue.state !== "closed";
        // Not `probeClaim`: it reads a failed comments fetch as "no claim",
        // which here would print a false NO OWNER.
        const [worktreeMtimeMs, comments] = isOpen
          ? await Promise.all([
              worktreeClaimMtime(mainRoot, n),
              fetchClaimComments(n, REPO_ROOT),
            ])
          : [undefined, []];
        const ownerUnavailable = isOpen && comments === undefined;
        if (ownerUnavailable)
          note(
            `release holds claim probe #${n}`,
            "gh issue view --json comments failed",
          );
        const claim = isOpen
          ? detectClaim({ worktreeMtimeMs, comments, nowMs })
          : null;
        return {
          issue: n,
          title: issue.title ?? "",
          state: isOpen ? "OPEN" : "CLOSED",
          heldBy: heldBy.get(n) ?? [],
          prs: isOpen ? referencingOpenPrs(n, openPrs) : [],
          claim: claim ? claimLabel(claim) : null,
          ownerUnavailable,
        };
      }),
    );
    return { rows: rows.sort((a, b) => a.issue - b.issue), malformed };
  } catch (e) {
    note("release holds", e);
    return null;
  }
}

/**
 * Open epics and their native sub-issue progress (#2957). An epic carries no
 * milestone (repo-conventions «Track ≠ milestone ≠ epic»): its progress is the
 * native sub-issue bar, so the session entry prints that bar and the readiness
 * of every open child — the epic is the goal a session must not lose.
 */
export interface EpicChild {
  number: number;
  title: string;
  /** Open native `blocked_by` edges; empty = ready. */
  blockedBy: number[];
}

export interface EpicRow {
  number: number;
  title: string;
  completed: number;
  total: number;
  /** Open sub-issues in native sub-issue order. */
  openChildren: EpicChild[];
}

export const EPIC_TITLE_MAX = 90;

function clip(title: string): string {
  return title.length > EPIC_TITLE_MAX
    ? `${title.slice(0, EPIC_TITLE_MAX - 1)}…`
    : title;
}

/** `null` = the source could not be read (rendered as unknown, not none). */
export function renderEpicsSection(epics: EpicRow[] | null): string[] {
  const head = "## Epics";
  if (epics === null) return [head, "(unknown — see Warnings)"];
  if (epics.length === 0) return [head, "(none)"];
  // Progress only (#3942): the next task per track comes from `## Tracks`; a
  // list of equal «ready» children here read as a second place to pick from.
  const out = [head, "Progress only — the next task comes from `## Tracks`."];
  for (const e of epics) {
    const blocked = e.openChildren.filter((c) => c.blockedBy.length > 0).length;
    out.push(
      `- #${e.number} ${clip(e.title)} — ${e.completed}/${e.total} sub-issues closed, ${e.openChildren.length} open (${blocked} blocked)`,
    );
  }
  return out;
}

// ── Team chat (#4677) ───────────────────────────────────────────────────────
// The desk (`tools/team-chat/`, design 2026-12-10 §4.2) marks a log comment
// triaged with the lead's `eyes` reaction; the lead runs as the `gh` account,
// so «the lead's» is `viewerHasReacted`. Only OPEN logs are read: the
// `triage-team-chat` skill closes a day log once every comment in it is
// triaged, which keeps this one call bounded.

/** Open log Issues read per call; more marks the count partial. */
export const TEAM_CHAT_LOGS_LIMIT = 50;
/** Comments read per log Issue; more marks the count partial. */
export const TEAM_CHAT_COMMENTS_PER_LOG = 100;
/** The whole probe's deadline: a slow desk must not slow the session start. */
const TEAM_CHAT_TIMEOUT_MS = 8_000;

export interface TeamChatCounts {
  untriaged: number;
  /** A log or the log list was larger than one page: `untriaged` is a floor. */
  partial: boolean;
  proposal: number;
  awaitingRelease: number;
}

export function teamChatQuery(): string {
  return `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    logs: issues(states: OPEN, labels: ["${LOG_LABEL}"], first: ${TEAM_CHAT_LOGS_LIMIT}) {
      totalCount
      nodes { comments(first: ${TEAM_CHAT_COMMENTS_PER_LOG}) { totalCount nodes { reactionGroups { content viewerHasReacted } } } }
    }
    proposal: issues(states: OPEN, labels: ["proposal"], first: 1) { totalCount }
    awaiting: issues(states: OPEN, labels: ["awaiting-release"], first: 1) { totalCount }
  }
}`;
}

interface TeamChatAnswer {
  data?: {
    repository?: {
      logs?: {
        totalCount?: number;
        nodes?: {
          comments?: {
            totalCount?: number;
            nodes?: {
              reactionGroups?: {
                content?: string;
                viewerHasReacted?: boolean;
              }[];
            }[];
          };
        }[];
      };
      proposal?: { totalCount?: number };
      awaiting?: { totalCount?: number };
    } | null;
  };
}

/** The counts from a GraphQL answer, or `null` when it holds no repository. */
export function parseTeamChatCounts(answer: unknown): TeamChatCounts | null {
  const repo = (answer as TeamChatAnswer | null)?.data?.repository;
  if (!repo?.logs || !repo.proposal || !repo.awaiting) return null;
  const logs = repo.logs.nodes ?? [];
  let untriaged = 0;
  let partial = (repo.logs.totalCount ?? 0) > logs.length;
  for (const log of logs) {
    const comments = log.comments?.nodes ?? [];
    if ((log.comments?.totalCount ?? 0) > comments.length) partial = true;
    for (const c of comments) {
      const eyes = (c.reactionGroups ?? []).some(
        (g) => g.content === "EYES" && g.viewerHasReacted === true,
      );
      if (!eyes) untriaged += 1;
    }
  }
  return {
    untriaged,
    partial,
    proposal: repo.proposal.totalCount ?? 0,
    awaitingRelease: repo.awaiting.totalCount ?? 0,
  };
}

/** A desk run is due hourly; past this age collection is stale (§4.3, #4726). */
export const DESK_STALE_MS = 3 * 3_600_000;

/** When the newest successful desk run started; `none` = there is none. */
export type DeskLastSuccess = Date | "none" | "unknown";

/** From the REST answer of the desk workflow's runs with `status=success`. */
export function parseDeskLastSuccess(answer: unknown): DeskLastSuccess {
  const runs = (
    answer as { workflow_runs?: { run_started_at?: string }[] } | null
  )?.workflow_runs;
  if (!Array.isArray(runs)) return "unknown";
  if (runs.length === 0) return "none";
  const started = new Date(runs[0]?.run_started_at ?? "");
  return Number.isNaN(started.getTime()) ? "unknown" : started;
}

function deskStaleLine(last: DeskLastSuccess, now: Date): string | null {
  if (last === "unknown")
    return "- ⚠ the last desk run could not be read — collection may be stale";
  let what = "no successful desk run";
  if (last !== "none") {
    const age = now.getTime() - last.getTime();
    if (age <= DESK_STALE_MS) return null;
    what = `last successful desk run ${Math.floor(age / 3_600_000)} h ago`;
  }
  return `- ⚠ ${what} — check \`ds-team-desk-dispatch.timer\` on ds-stage-1 and its token (\`tools/team-chat/README.md\` → «The hourly timer»)`;
}

/** `null` (desk unreachable) renders no lines at all, by design §4.8. */
export function renderTeamChatSection(
  counts: TeamChatCounts | null,
  lastSuccess: DeskLastSuccess,
  now: Date = new Date(),
): string[] {
  if (counts === null) return [];
  const stale = deskStaleLine(lastSuccess, now);
  const untriaged = `${counts.partial ? "≥" : ""}${counts.untriaged}`;
  return [
    "## Team chat",
    `- untriaged messages: ${untriaged} · proposal (owner): ${counts.proposal} · awaiting-release: ${counts.awaitingRelease} — counts only; on the owner's «проверь чат» / «разбери чат» / «дежурь в чате»: \`triage-team-chat\` skill`,
    ...(stale === null ? [] : [stale]),
  ];
}

async function probeTeamChat(): Promise<TeamChatCounts | null> {
  const repo = teamChatDeskRepo();
  const [owner, name] = repo.split("/");
  if (!owner || !name) return null;
  try {
    const { stdout } = await execa(
      "gh",
      [
        "api",
        "graphql",
        "-f",
        `query=${teamChatQuery()}`,
        "-F",
        `owner=${owner}`,
        "-F",
        `name=${name}`,
      ],
      { cwd: REPO_ROOT, timeout: TEAM_CHAT_TIMEOUT_MS },
    );
    return parseTeamChatCounts(JSON.parse(stdout));
  } catch {
    // Deliberately silent (no `note`): no access is the normal case.
    return null;
  }
}

/** Read beside the counts, under the same deadline; never throws. */
async function probeDeskLastSuccess(): Promise<DeskLastSuccess> {
  try {
    const { stdout } = await execa(
      "gh",
      [
        "api",
        `repos/${teamChatDeskRepo()}/actions/workflows/desk.yml/runs?status=success&per_page=1`,
      ],
      { cwd: REPO_ROOT, timeout: TEAM_CHAT_TIMEOUT_MS },
    );
    return parseDeskLastSuccess(JSON.parse(stdout));
  } catch {
    return "unknown"; // silent unless the desk itself answered (§4.8)
  }
}

interface GhIssueRef {
  number: number;
  title: string;
  state: string;
}

async function ghApiJson<T>(path: string, paginate = false): Promise<T> {
  const args = ["api", path];
  if (paginate) args.push("--paginate", "--slurp");
  const { stdout } = await execa("gh", args, { cwd: REPO_ROOT });
  return JSON.parse(stdout) as T;
}

async function ghOpenEpics(): Promise<EpicRow[] | null> {
  try {
    const { stdout } = await execa(
      "gh",
      [
        "issue",
        "list",
        "--state",
        "open",
        "--search",
        "epic: in:title",
        "--limit",
        "50",
        "--json",
        "number,title",
      ],
      { cwd: REPO_ROOT },
    );
    const epics = (
      JSON.parse(stdout) as Array<{ number: number; title: string }>
    )
      .filter((i) => /^epic:/i.test(i.title))
      .sort((a, b) => a.number - b.number);
    return await Promise.all(
      epics.map(async (epic): Promise<EpicRow> => {
        const repoPath = `repos/{owner}/{repo}/issues/${epic.number}`;
        const [issue, pages] = await Promise.all([
          ghApiJson<{
            sub_issues_summary?: { completed?: number; total?: number };
          }>(repoPath),
          ghApiJson<GhIssueRef[][]>(`${repoPath}/sub_issues`, true),
        ]);
        const open = pages.flat().filter((c) => c.state === "open");
        const openChildren = await Promise.all(
          open.map(async (c): Promise<EpicChild> => {
            const blockers = await ghApiJson<GhIssueRef[][]>(
              `repos/{owner}/{repo}/issues/${c.number}/dependencies/blocked_by`,
              true,
            );
            return {
              number: c.number,
              title: c.title,
              blockedBy: blockers
                .flat()
                .filter((b) => b.state === "open")
                .map((b) => b.number),
            };
          }),
        );
        return {
          number: epic.number,
          title: epic.title,
          completed: issue.sub_issues_summary?.completed ?? 0,
          total: issue.sub_issues_summary?.total ?? 0,
          openChildren,
        };
      }),
    );
  } catch (e) {
    note("gh epics (sub-issues)", e);
    return null;
  }
}

interface SpecMeta {
  status: string;
  adrs: string[];
  terms: string[];
  path: string;
}

// The spec folder is the slug of the `feature:NNN-<slug>` label (AGENTS.md §2 —
// the milestone is the track release, not a spec folder). Product specs may use
// the bilingual `NNN-requirements-en.md` split, so accept either filename.
async function readSpecMeta(featureSlug: string): Promise<SpecMeta | null> {
  const specDir = resolve(
    REPO_ROOT,
    "apps/docs/content/specs/features",
    featureSlug,
  );
  const numMatch = featureSlug.match(/^(\d{3})-/);
  if (!numMatch) return null;
  try {
    const nnn = numMatch[1];
    let raw: string;
    try {
      raw = await readFile(resolve(specDir, `${nnn}-requirements.md`), "utf-8");
    } catch {
      raw = await readFile(
        resolve(specDir, `${nnn}-requirements-en.md`),
        "utf-8",
      );
    }
    const parsed = matter(raw);
    const content = parsed.content;
    const data = parsed.data as Record<string, unknown>;
    const adrs = Array.from(new Set(content.match(/ADR-\d{4}/g) ?? []));
    const terms = Array.from(
      new Set(
        (content.match(/\[\[([a-z][a-z0-9_-]*)\]\]/g) ?? []).map((m) =>
          m.slice(2, -2),
        ),
      ),
    );
    const status =
      typeof data["status"] === "string"
        ? (data["status"] as string)
        : "unknown";
    return { status, adrs, terms, path: specDir };
  } catch {
    // Spec folder does not exist yet (Issue may predate spec creation).
    return null;
  }
}

// ── concurrency detector (#359) ─────────────────────────────────────────────
// The user runs PARALLEL Claude sessions in one repo. A session editing the
// SHARED main tree while another is live sweeps uncommitted edits into the wrong
// PR (happened on #345/#355 — now AGENTS.md §6). These pure seams let the
// detector be unit-tested without firing `main()`'s subprocesses.

/** One Claude session log: its session id, mtime, and which tree it runs in. */
export interface SessionLog {
  id: string;
  harness?: "claude" | "codex";
  mtimeMs: number;
  inSharedMainTree: boolean;
  /** Absolute path to the `.jsonl` log — lets the PreToolUse guard re-check
   * liveness later (a stale flag must never warn). Optional: older callers /
   * tests omit it. */
  logPath?: string;
}

export interface LiveSessionOpts {
  nowMs: number;
  windowMs: number;
  /** Current session id to exclude; "" excludes nothing (over-count is safe). */
  selfId: string;
}

/**
 * Count live parallel sessions: logs touched within `windowMs` of `nowMs`,
 * excluding the current session. A future mtime (clock skew) is "live", never
 * negative. Returns the total plus the shared-main-tree subset (the ones that
 * can actually collide with a main-tree edit).
 */
export function liveParallelSessions(
  logs: SessionLog[],
  opts: LiveSessionOpts,
): { total: number; inMainTree: number; live: SessionLog[] } {
  const live = logs.filter(
    (l) => l.id !== opts.selfId && opts.nowMs - l.mtimeMs <= opts.windowMs,
  );
  return {
    total: live.length,
    inMainTree: live.filter((l) => l.inSharedMainTree).length,
    live,
  };
}

// ── parallel-sessions flag + directive (#823) ───────────────────────────────
// When live parallel sessions exist AND this session is in the SHARED main
// tree, the bootstrap (1) prints one imperative first-action banner line and
// (2) drops a machine-readable flag file that the BLOCK-level PreToolUse hook
// `tools/hooks/worktree-path-guard.mjs` consults when classifying a main-tree
// WRITE. When no parallel sessions exist, the flag is removed so the guard
// stays silent. (#1700 retired the read-side WARN hook that also read this
// flag; the write guard still does, so the flag stays.)

/** MUST match `FLAG_REL` in `tools/hooks/main-tree-state.mjs` (asserted equal
 * by the guard-tests spec). Gitignored — session-local state, not repo. */
export const PARALLEL_FLAG_REL = ".claude/parallel-sessions.flag.json";

export interface ParallelSessionsFlag {
  generatedAt: string; // ISO timestamp of the bootstrap that wrote the flag
  liveSessions: number;
  liveInMainTree: number;
  sessions: Array<{ id: string; logPath: string; inSharedMainTree: boolean }>;
}

export function buildParallelFlag(
  live: SessionLog[],
  generatedAt: string,
): ParallelSessionsFlag {
  return {
    generatedAt,
    liveSessions: live.length,
    liveInMainTree: live.filter((l) => l.inSharedMainTree).length,
    sessions: live.map((l) => ({
      id: l.id,
      logPath: l.logPath ?? "",
      inSharedMainTree: l.inSharedMainTree,
    })),
  };
}

/**
 * Imperative first-action directive — ONE compact banner line (#1700). The
 * former multi-clause paragraph re-argued the rule the agent is already bound
 * by (AGENTS.md §6 worktree-per-session); the banner only has to name the
 * trigger and the command.
 */
export function mainTreeIsolationDirective(liveSessions: number): string {
  return (
    `> 🛑 **ISOLATE FIRST (AGENTS.md §6)** — ${liveSessions} other live session(s), ` +
    "you are in the SHARED main tree: run `pnpm task:worktree <N>` → " +
    (isCodex()
      ? "lead stays on main. Workers use absolute paths in .claude/worktrees/<N> and `git -C` from the first read."
      : "`EnterWorktree path:.claude/worktrees/<N>` before any repo-file read.")
  );
}

/**
 * True when the CWD is the PRIMARY working tree, not a linked worktree. In the
 * primary tree `git rev-parse --git-dir` and `--git-common-dir` resolve to the
 * same `.git`; in a linked worktree the git-dir is `.git/worktrees/<name>`.
 * Both inputs are resolved against `cwd` so a relative `.git` compares equal.
 */
export function isSharedMainTree(
  gitDir: string,
  gitCommonDir: string,
  cwd: string,
): boolean {
  const norm = (p: string) =>
    resolve(cwd, p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return norm(gitDir) === norm(gitCommonDir);
}

/**
 * Encode an absolute path the way Claude Code names its project log directory
 * under `~/.claude/projects/` — every non-alphanumeric run is a single dash...
 * (`C:\Users\…\ds-platform` → `C--Users-…-ds-platform`). Used to locate the
 * repo's session logs — the primary tree's slug, plus each linked worktree's
 * `…--claude-worktrees-<name>` sibling (see `isRepoSessionDir`).
 */
export function encodeProjectSlug(absPath: string): string {
  return absPath.replace(/[^a-zA-Z0-9]/g, "-");
}

/**
 * Is `dirName` a session-log dir for THIS repo? The primary tree is `mainSlug`
 * exactly; a linked worktree is `mainSlug` + a `--claude-worktrees-<name>`
 * suffix. A bare `startsWith(mainSlug)` would also match a SIBLING repo whose
 * slug merely starts the same way (`…-ds-platform` vs `…-ds-platform-2`), so the
 * suffix must be the worktree separator, never an arbitrary continuation.
 */
export function isRepoSessionDir(dirName: string, mainSlug: string): boolean {
  return (
    dirName === mainSlug || dirName.startsWith(`${mainSlug}--claude-worktrees-`)
  );
}

/**
 * One compact line for a raw `git worktree list` row (#1700).
 * `C:/repo/.claude/worktrees/1700  a1b2c3d [tooling/1700-slug]` → `1700 [tooling/1700-slug]`.
 * The absolute path and the HEAD sha are noise in a session snapshot — the
 * directory name plus the branch is what the agent acts on. An unparseable row
 * is returned untouched (never lose information to a formatting helper).
 */
export function compactWorktreeLine(row: string): string {
  const m = /^(\S+)\s+[0-9a-f]{7,40}\s+(\[.+\]|\(.+\))\s*$/.exec(row.trim());
  if (!m) return row.trim();
  const dir = m[1]!.replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop();
  return `${dir || m[1]} ${m[2]}`;
}

interface Concurrency {
  inSharedMainTree: boolean;
  liveSessions: number;
  liveInMainTree: number;
  liveList: SessionLog[];
  worktrees: string[];
}

const SESSION_WINDOW_MS = 10 * 60 * 1000; // 10 min — validated on the #345 session.

async function concurrency(): Promise<Concurrency> {
  let inSharedMainTree = true;
  let mainRoot = REPO_ROOT;
  try {
    const [gd, gcd] = await Promise.all([
      execa("git", ["rev-parse", "--git-dir"], { cwd: REPO_ROOT }),
      execa("git", ["rev-parse", "--git-common-dir"], { cwd: REPO_ROOT }),
    ]);
    inSharedMainTree = isSharedMainTree(
      gd.stdout.trim(),
      gcd.stdout.trim(),
      REPO_ROOT,
    );
    // The primary tree's root = parent of the common `.git` dir.
    mainRoot = dirname(resolve(REPO_ROOT, gcd.stdout.trim()));
  } catch (e) {
    note("git rev-parse (concurrency)", e);
  }

  let worktrees: string[] = [];
  try {
    const { stdout } = await execa("git", ["worktree", "list"], {
      cwd: REPO_ROOT,
    });
    worktrees = stdout.split("\n").filter(Boolean);
  } catch (e) {
    note("git worktree list", e);
  }

  let liveSessions = 0;
  let liveInMainTree = 0;
  let liveList: SessionLog[] = [];
  try {
    const selfId =
      process.env["DS_HOOK_SESSION_ID"] ||
      process.env["CODEX_SESSION_ID"] ||
      process.env["CODEX_THREAD_ID"] ||
      process.env["CLAUDE_CODE_SESSION_ID"] ||
      "";
    const nowMs = Date.now();
    const roots = gitWorktreeRoots(REPO_ROOT);
    const scan = scanHarnessSessions({
      roots: roots.length ? roots : [mainRoot],
      nowMs,
    });
    for (const warning of scan.warnings) note("session-log scan", warning);
    const logs: SessionLog[] = scan.logs;

    const counts = liveParallelSessions(logs, {
      nowMs,
      windowMs: SESSION_WINDOW_MS,
      selfId,
    });
    liveSessions = counts.total;
    liveInMainTree = counts.inMainTree;
    liveList = counts.live;
  } catch (e) {
    note("session-log scan", e);
  }

  return {
    inSharedMainTree,
    liveSessions,
    liveInMainTree,
    liveList,
    worktrees,
  };
}

/**
 * Maintain the machine-readable parallel-sessions flag (#823). Only a
 * main-tree bootstrap manages it: write when live parallel sessions exist,
 * remove when none do (so the PreToolUse guard goes silent). A worktree
 * bootstrap never touches it — its REPO_ROOT is the worktree, not the main
 * tree, and the flag belongs to the main tree.
 */
async function syncParallelFlag(conc: Concurrency): Promise<void> {
  if (!conc.inSharedMainTree) return;
  const flagPath = resolve(REPO_ROOT, PARALLEL_FLAG_REL);
  try {
    if (conc.liveSessions > 0) {
      const flag = buildParallelFlag(conc.liveList, new Date().toISOString());
      await writeFile(flagPath, JSON.stringify(flag, null, 2) + "\n", "utf-8");
    } else {
      await rm(flagPath, { force: true });
    }
  } catch (e) {
    note("parallel-sessions flag", e);
  }
}

/**
 * Parallel-session claim signals (#811) for the ready-queue rollup — the SAME
 * check `pnpm backlog:triage` runs (single implementation: `probeClaim` is
 * imported from `tools/backlog-triage.ts`, never duplicated). Returns
 * issue-number → `IN-FLIGHT-ELSEWHERE (worktree|start-comment, age <a>)`.
 * Never throws — a probe failure degrades to "no signal" with a warning.
 */
async function claimSignals(ready: GhIssue[]): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  if (ready.length === 0) return map;
  const mainRoot = await primaryWorktreePath(REPO_ROOT);
  const nowMs = Date.now();
  for (const i of ready) {
    try {
      const claim = await probeClaim(i.number, mainRoot, REPO_ROOT, nowMs);
      if (claim) map.set(i.number, claimLabel(claim));
    } catch (e) {
      note(`claim probe #${i.number}`, e);
    }
  }
  return map;
}

function ts(): string {
  // YYYY-MM-DD HH:mm UTC — stable, sortable.
  return new Date().toISOString().slice(0, 16).replace("T", " ");
}

async function main(): Promise<void> {
  const [
    git,
    working,
    awaiting,
    ready,
    prs,
    openCount,
    conc,
    syncProbe,
    realityProbe,
    stageSlots,
    mergedShow,
    epics,
    stageSuite,
    trackQueues,
    teamChat,
    deskLastSuccess,
  ] = await Promise.all([
    gitState(),
    ghIssues(["--assignee", "@me", "--label", "agent-working"]),
    ghIssues(["--assignee", "@me", "--label", "awaiting-review"]),
    ghUnassignedIssues(["--label", "agent-ready", "--limit", "20"]).then((rs) =>
      rs.slice(0, 5),
    ),
    ghPRs(),
    ghOpenIssueCount(),
    concurrency(),
    probeMainSync(REPO_ROOT),
    // #927 W1 — derive prod reality (GitHub Deployment ⋈ /v1/health + Release).
    // The probe never throws; a defensive catch keeps SessionStart exit-0 even
    // on an unexpected fault, degrading to a "reality-source unavailable" banner.
    probeProjectReality(REPO_ROOT).catch((e): ProjectRealityProbe => {
      note("project-reality probe", e);
      return {
        deploymentSha: null,
        deploymentState: null,
        deploymentFound: false,
        healthSha: null,
        releaseTag: null,
        releasePublishedAt: null,
        mergedNotDeployed: null,
      };
    }),
    // Live staging slots + their Stage-B request status (#2233). Never throws.
    probeStageSlots(),
    // Merged Show PRs owing their post-merge Mode (a) review (#2808).
    ghMergedShowPRs(),
    // Open epics + native sub-issue progress and child readiness (#2957).
    ghOpenEpics(),
    // main's `stage-suite` verdict + newest green SHA (#3269). Never throws.
    probeStageSuite(),
    // Owner-ordered track queues resolved live (#3942). Never throws.
    primaryWorktreePath(REPO_ROOT).then((mainRoot) =>
      loadTrackQueues(REPO_ROOT, mainRoot),
    ),
    // The private team-chat desk's counts (#4677). Never throws; null = absent.
    probeTeamChat(),
    probeDeskLastSuccess(),
  ]);
  for (const w of trackQueues.warnings) warnings.push(w);
  // The slot probe collects its own degrade reasons (unreachable box, a failing
  // `gh pr view`) instead of reaching into the module-level list; merge them so
  // they reach `## Warnings` alongside every other partial-source failure.
  for (const w of stageSlots.warnings) warnings.push(w);
  const sync = evaluateMainSync(syncProbe);
  // Surface any partial-source failures as warnings (the section itself still
  // renders — it degrades per-source rather than blanking).
  for (const [source, message] of [
    ["prod GitHub Deployment", realityProbe.deploymentError],
    ["prod /v1/health", realityProbe.healthError],
    ["latest GitHub Release", realityProbe.releaseError],
    ["merged-not-deployed delta", realityProbe.mergedNotDeployedError],
  ] as const) {
    if (message) warnings.push({ source, message });
  }
  await syncParallelFlag(conc);
  // Parallel-session claim signal (#811) — same check as `pnpm backlog:triage`.
  // Release holds (#3643) need the reality probe's prod SHA, hence after it.
  const [claims, releaseHolds] = await Promise.all([
    claimSignals(ready),
    probeReleaseHolds(realityProbe),
  ]);

  const activeSpecs = await Promise.all(
    working.map(async (i) => {
      const slug = (i.labels ?? [])
        .map((l) => l.name.match(/^feature:(\d{3}-[\w-]+)$/)?.[1])
        .find(Boolean);
      if (!slug) return { issue: i, spec: null as SpecMeta | null };
      return { issue: i, spec: await readSpecMeta(slug) };
    }),
  );

  const out: string[] = [];
  out.push(`# Agent bootstrap — ${ts()} UTC`);
  out.push("");

  // Freshness banner (#630): loud header warning when the LOCAL `main` ref is
  // behind `origin/main` — running tools (triage, this bootstrap) against stale
  // main code / a stale graph is the #624/#418 miss. A fetch failure (offline)
  // degrades to the softer stale banner and never blocks.
  const syncMsg = mainSyncMessage(sync);
  if (sync.kind === "behind") {
    const fix = mainSyncFixCommand(await primaryWorktreePath(REPO_ROOT));
    out.push(
      `> 🛑 **STALE PRIMARY CHECKOUT MAIN — ${syncMsg}.** The primary checkout's local \`main\` is behind \`origin/main\`; this is separate from the current worktree branch relation below. Readiness and tooling computed now may be stale (#630/#418). Run this exact command, then re-run bootstrap/triage before trusting readiness:\n> \`${fix}\``,
    );
    out.push("");
  } else if (syncMsg) {
    out.push(`> ${syncMsg}`);
    out.push("");
  }

  out.push("## Git");
  out.push(renderCurrentBranchSummary(git));
  if (git.recent.length > 0) {
    out.push("- Recent commits:");
    for (const c of git.recent) out.push(`  - ${c}`);
  } else {
    out.push("- Recent commits: (none)");
  }
  out.push("");

  // Project reality (#927 W1) — the production model DERIVED from GitHub
  // Releases/Deployments + /v1/health, never hand-authored prose (D4/L3). Placed
  // right after Git: it is the "where is this repo actually deployed" anchor a
  // session reads before reasoning about scope. Never throws (probe + pure
  // classifier + formatters); degrades per-source to a printable banner.
  const reality = evaluateProjectReality(realityProbe);
  for (const line of renderProjectReality(
    reality,
    releaseFromProbe(realityProbe),
  )) {
    out.push(line);
  }
  // Release-notes reconciliation (#927 core) — the CHANGELOG-head fallback (when
  // no GitHub Release is cut yet) + the deterministic AGENTS.md §1 staleness
  // flag: if §1's deploy-scope pointer was last reconciled BEFORE the latest
  // release/changeset head, a session must re-sync scope BEFORE its first
  // grooming/triage output (the #927 incident: §1 ran three releases stale).
  // Never throws; a defensive catch keeps SessionStart exit-0.
  const freshProbe = await probeContextFreshness(
    REPO_ROOT,
    releaseFromProbe(realityProbe),
  ).catch((e) => {
    note("context-freshness probe", e);
    return null;
  });
  if (freshProbe) {
    if (freshProbe.section1Error)
      warnings.push({
        source: "AGENTS.md §1 marker",
        message: freshProbe.section1Error,
      });
    if (freshProbe.headError)
      warnings.push({
        source: "changeset-head fallback",
        message: freshProbe.headError,
      });
    const staleness = evaluateContextStaleness({
      section1Date: freshProbe.section1Date,
      headDate: freshProbe.headDate,
      headTag: freshProbe.headTag,
    });
    for (const line of renderContextFreshness(freshProbe, staleness)) {
      out.push(line);
    }
  }
  out.push("");

  out.push("## Concurrency");
  out.push(
    `- Working tree: ${conc.inSharedMainTree ? "SHARED main tree" : "isolated worktree"}`,
  );
  out.push(
    `- Live parallel sessions (excl. self): ${conc.liveSessions}${
      conc.liveSessions > 0
        ? ` (${conc.liveInMainTree} in the shared main tree)`
        : ""
    }`,
  );
  if (conc.worktrees.length > 1) {
    // One compact line per worktree (#1700): the raw `git worktree list` row
    // repeats the absolute path and the HEAD sha, neither of which the agent
    // acts on — the directory name and the branch are the whole signal.
    out.push(`- Worktrees (${conc.worktrees.length}):`);
    for (const w of conc.worktrees) out.push(`  - ${compactWorktreeLine(w)}`);
  }
  if (conc.inSharedMainTree && conc.liveSessions > 0) {
    out.push("");
    out.push(mainTreeIsolationDirective(conc.liveSessions));
  }
  out.push("");

  out.push(...renderTracksSection(trackQueues.tracks, trackQueues.fileDate));
  out.push("");

  out.push(...renderEpicsSection(epics));
  out.push("");

  out.push("## Issues (working / awaiting / ready)");
  // Raw open-issue total — independent of the triage buckets below (#306). An
  // empty bucket set is NOT an empty backlog; this line is the un-maskable signal.
  out.push(
    `- Open issues: ${openCount ?? "(unknown)"} (\`gh issue list --state open\`)`,
  );
  // Readiness is COMPUTED from the dependency graph, never a label (#497,
  // AGENTS.md §3.5). The bucket lines below are the label-driven view; the
  // authoritative blocked-vs-takeable split comes from `pnpm backlog:triage`.
  out.push(
    "- Readiness (blocked vs takeable) resolved from the native blocked_by graph, NOT labels: `pnpm backlog:triage`",
  );
  if (working.length === 0 && awaiting.length === 0 && ready.length === 0) {
    out.push(
      openCount && openCount > 0
        ? "(no triage buckets populated — see open-issue total above; take your track's next item from `## Tracks`)"
        : "(none)",
    );
  } else {
    // Stream split (#1009): product stream FIRST, each with its own count —
    // presentation grouping from kind labels (issueStream is the single
    // implementation, shared with `pnpm backlog:triage`); readiness/bucket
    // logic is untouched. No kind label → process, marked.
    const streamOf = (i: GhIssue) =>
      issueStream((i.labels ?? []).map((l) => l.name));
    const lineFor = (i: GhIssue, bucket: "working" | "awaiting" | "ready") => {
      const mark = streamOf(i).noKindLabel ? " (no kind label)" : "";
      if (bucket === "working")
        return `- working  #${i.number} ${i.title}${mark} — milestone: ${i.milestone?.title ?? "(none)"}`;
      if (bucket === "awaiting")
        return `- awaiting #${i.number} ${i.title}${mark} — review-response needed`;
      // A claimed ready item is IN-FLIGHT-ELSEWHERE (#811), not takeable — the
      // age is surfaced (an abandoned claim is the human's call).
      const claim = claims.get(i.number);
      return `- ready    #${i.number} ${i.title}${mark} — milestone: ${i.milestone?.title ?? "(none)"}${
        claim ? ` — ⚠ ${claim}` : ""
      }`;
    };
    const buckets: Array<["working" | "awaiting" | "ready", GhIssue[]]> = [
      ["working", working],
      ["awaiting", awaiting],
      ["ready", ready],
    ];
    for (const stream of ["product", "process"] as const) {
      const lines: string[] = [];
      for (const [bucket, items] of buckets) {
        for (const i of items) {
          if (streamOf(i).stream === stream) lines.push(lineFor(i, bucket));
        }
      }
      out.push(
        `### ${stream === "product" ? "Product" : "Process"} stream (${lines.length})`,
      );
      out.push(...(lines.length > 0 ? lines : ["(none)"]));
    }
  }
  out.push("");

  out.push("## PRs");
  if (prs.mine.length === 0 && prs.others.length === 0) {
    out.push("(none)");
  } else {
    out.push(`### Yours (${prs.mine.length})`);
    if (prs.mine.length === 0) {
      out.push("(none)");
    } else {
      for (const p of prs.mine) {
        out.push(
          `- #${p.number} ${p.title} — ${p.reviewDecision ?? "pending"} · ${CI_BADGE[ciState(p)]}`,
        );
      }
    }
    out.push("");
    out.push(`### Others (${prs.others.length})`);
    if (prs.others.length === 0) {
      out.push("(none)");
    } else {
      for (const p of prs.others) {
        const who = p.author?.login ?? "?";
        out.push(
          `- #${p.number} [@${who}] ${p.title} — ${CI_BADGE[ciState(p)]}`,
        );
      }
    }
  }
  out.push("");

  warnings.push(...weeklyRepairWarnings(prs));

  out.push(...renderShowReviewSection(mergedShow));
  const showWarn = showReviewWarning(mergedShow);
  if (showWarn) warnings.push(showWarn);
  out.push("");

  out.push(...renderReleaseHoldsSection(releaseHolds));
  const holdsWarn = releaseHoldsWarning(releaseHolds);
  if (holdsWarn) warnings.push(holdsWarn);
  out.push("");

  const teamChatLines = renderTeamChatSection(teamChat, deskLastSuccess);
  if (teamChatLines.length > 0) out.push(...teamChatLines, "");

  out.push("## Stage slots");
  out.push(...renderStageSlotSection(stageSlots));
  out.push("");

  out.push("## Stage suite (main)");
  out.push(...renderStageSuiteSection(stageSuite));
  warnings.push(...stageSuiteWarnings(stageSuite));
  out.push("");

  out.push("## Active specs");
  const withSpec = activeSpecs.filter((x) => x.spec !== null);
  if (withSpec.length === 0) {
    out.push(
      "(no active spec — route the task via AGENTS.md section 3 and the project skill catalog)",
    );
  } else {
    for (const { issue, spec } of withSpec) {
      if (!spec) continue;
      const rel = spec.path
        .replace(REPO_ROOT + "\\", "")
        .replace(REPO_ROOT + "/", "");
      out.push(`- #${issue.number} → ${rel}`);
      out.push(`  - status: ${spec.status}`);
      out.push(`  - ADRs: ${spec.adrs.join(", ") || "(none cited)"}`);
      out.push(`  - glossary: ${spec.terms.join(", ") || "(none)"}`);
    }
  }
  out.push("");

  // Roadmap hygiene (#1729) — facts-only rows in the Warnings block.
  warnings.push(...(await roadmapHygieneRows()));

  if (warnings.length > 0) {
    out.push("## Warnings");
    for (const w of warnings) {
      out.push(`- ${w.source}: ${w.message}`);
    }
    out.push("");
  }

  // Exit explicitly once stdout has flushed. Every child this run spawned is
  // gone by then (the ssh probe is aborted on its bound), and the SessionStart
  // hook must never be held open by a process that outlives the output (#2233).
  process.stdout.write(out.join("\n"), () => process.exit(0));
}

// Run only as the entry point (`tsx tools/agent-bootstrap.ts`). Guarding this
// keeps the pure helpers (e.g. `recommend`) importable from a unit test without
// firing the side-effecting `main()` / its `gh` + `git` subprocess calls.
const INVOKED_PATH = process.argv[1] ? resolve(process.argv[1]) : "";
const IS_ENTRY = INVOKED_PATH === fileURLToPath(import.meta.url);

if (IS_ENTRY) {
  main().catch((e) => {
    // Last-resort guard: must never crash the SessionStart hook.
    process.stderr.write(`[agent-bootstrap] unexpected error: ${String(e)}\n`);
    process.exit(0);
  });
}
