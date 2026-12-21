#!/usr/bin/env node
/**
 * tools/gh/dispatch-brief.mjs — low-friction dispatch-brief scaffold (#915).
 *
 * The CLI selects Codex via the same session identity as the agent hooks.
 * Both briefs use the same issue, worktree, scope and extraction evidence.
 *
 * Usage:
 *   pnpm dispatch:brief <issue-N>        # markdown brief to stdout
 *
 * Output: plain markdown to stdout, copy-pasteable into an `Agent` dispatch
 * with minimal edits (the `<N>`, issue title, and branch slug filled in).
 * Best-effort seeding degrades gracefully: if `gh` or the worktree is absent,
 * the corresponding section carries a `<fill …>` placeholder instead of failing.
 *
 * Exit codes: 0 = brief emitted (even with degraded seeding); 2 = usage error
 * (missing or non-numeric <N>).
 *
 * Pure node, no bash-isms — runs on Windows/PowerShell and POSIX alike. The
 * scaffolding logic is exported for unit tests; the `gh`/`git` calls go through
 * an injectable runner so tests never shell out.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

import {
  branchName,
  branchPrefixFromLabels,
  slugifyTitle,
  worktreeRelPath,
} from "../dev/task-worktree.mjs";
import { isCodex } from "../hooks/harness.mjs";

const MAX_BUFFER = 16 * 1024 * 1024;

/**
 * Slugify an Issue title into a branch slug (mirrors the repo's existing branch
 * names, e.g. `tooling(agents): low-friction …` → `tooling-agents-low-friction-…`).
 * Lowercase, non-alphanumeric runs → `-`, trimmed, capped to ~6 words so the
 * branch name stays short.
 * @param {string} title
 * @returns {string}
 */
export function slugify(title) {
  const words = String(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .filter(Boolean);
  return words.slice(0, 6).join("-") || "task";
}

/**
 * Derive the branch prefix from a conventional-commit-style title
 * (`tooling(agents): …` → `tooling`) or the Issue labels, defaulting to
 * `chore`. Only the canonical prefixes (repo-conventions.md) are honoured.
 * @param {string} title
 * @param {string[]} labels
 * @returns {string}
 */
export function deriveBranchPrefix(title, labels = []) {
  const canonical = new Set([
    "feat",
    "fix",
    "chore",
    "refactor",
    "docs",
    "tooling",
  ]);
  const m = String(title).match(/^([a-z]+)(?:\([^)]*\))?\s*:/i);
  if (m && canonical.has(m[1].toLowerCase())) return m[1].toLowerCase();
  // Label → prefix (label kinds map onto branch prefixes; `feature` → `feat`).
  const labelMap = {
    feature: "feat",
    bug: "fix",
    chore: "chore",
    refactor: "refactor",
    docs: "docs",
    tooling: "tooling",
  };
  for (const l of labels) {
    const p = labelMap[String(l).toLowerCase()];
    if (p) return p;
  }
  return "chore";
}

/**
 * Extract deduped repo-path-like tokens from text (same heuristic as
 * `dispatch-brief-check.extractPathTokens`): a candidate `(?:seg/)+seg` is kept
 * only if its final segment has a file extension OR it contains ≥2 `/`
 * separators — dropping prose like `and/or` and bare `tools/`.
 * @param {string} text
 * @returns {string[]}
 */
export function extractPathTokens(text) {
  const out = [];
  const seen = new Set();
  const candidateRe = /(?:[A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]+/g;
  for (const m of String(text).matchAll(candidateRe)) {
    let tok = m[0].replace(/^[`('"<[]+/, "").replace(/[`)'">\].,;:]+$/, "");
    if (!tok) continue;
    const slashes = (tok.match(/\//g) ?? []).length;
    const hasExt = /\.[A-Za-z0-9]+$/.test(tok.split("/").pop() ?? "");
    if (!hasExt && slashes < 2) continue;
    if (seen.has(tok)) continue;
    seen.add(tok);
    out.push(tok);
  }
  return out;
}

/** Default runner — real `gh`/`git` via spawnSync (Windows-safe: both are exes on PATH). */
export function defaultRunner() {
  const run = (cmd, args) => {
    const res = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: MAX_BUFFER });
    if (res.error) return { status: 1, stdout: "", stderr: res.error.message };
    return {
      status: res.status ?? 1,
      stdout: res.stdout ?? "",
      stderr: res.stderr ?? "",
    };
  };
  return {
    gh: (args) => run("gh", args),
    git: (args) => run("git", args),
  };
}

/**
 * Best-effort gather of the Issue + git state used to seed the brief. Never
 * throws: a `gh`/`git` failure yields `null`/`[]` fields the renderer degrades on.
 * @param {{issueNumber: string|number, runner: {gh: Function, git: Function}, worktreeExists?: boolean, codex?: boolean}} args
 * @returns {{title: string|null, body: string, labels: string[], seededFiles: string[], worktreeChanged: string[], repoRoot: string|null, assignedBranch: string|null}}
 */
export function gatherState({ issueNumber, runner, worktreeExists, codex = false }) {
  let title = null;
  let body = "";
  let labels = [];
  const res = runner.gh([
    "issue",
    "view",
    String(issueNumber),
    "--json",
    "title,body,labels",
  ]);
  if (res.status === 0) {
    try {
      const j = JSON.parse(res.stdout);
      title = j.title ?? null;
      body = String(j.body ?? "");
      labels = Array.isArray(j.labels)
        ? j.labels.map((l) => l.name ?? l).filter(Boolean)
        : [];
    } catch {
      /* degrade: leave defaults */
    }
  }

  const seededFiles = extractPathTokens(body);

  // Derive the real repo root so the renderer never bakes a machine-specific
  // absolute path. `git rev-parse` prints forward-slash `C:/Users/...` on
  // Windows too; on failure degrade to null and the renderer emits a placeholder.
  let repoRoot = null;
  const rootRes = runner.git(["rev-parse", "--show-toplevel"]);
  if (rootRes.status === 0) repoRoot = rootRes.stdout.trim() || null;

  if (codex && repoRoot) {
    repoRoot = repoRoot.replace(/\/\.claude\/worktrees\/[^/]+$/, "");
  }

  // Seed changed files from the worktree diff against origin/main, if present.
  let worktreeChanged = [];
  const relative = worktreeRelPath(issueNumber);
  const wt = codex && repoRoot ? `${repoRoot}/${relative}` : relative;
  const present = worktreeExists ?? existsSync(wt);
  let assignedBranch = null;
  if (codex && present) {
    // An explicit slug or a renamed issue can differ from today's derived name.
    const current = runner.git(["-C", wt, "branch", "--show-current"]);
    const name = current.stdout.trim();
    if (current.status === 0 && name.split("/")[1]?.startsWith(`${issueNumber}-`))
      assignedBranch = name;
  }
  if (present && (!codex || assignedBranch)) {
    const d = runner.git([
      "-C",
      wt,
      "diff",
      "--name-only",
      "origin/main...HEAD",
    ]);
    if (d.status === 0) {
      worktreeChanged = d.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }

  return { title, body, labels, seededFiles, worktreeChanged, repoRoot, assignedBranch };
}

/** Render a markdown bullet list, or a single `<fill …>` placeholder when empty. */
function bulletsOrPlaceholder(items, placeholder) {
  if (!items || items.length === 0) return `- <fill: ${placeholder}>`;
  return items.map((i) => `- \`${i}\``).join("\n");
}

/**
 * Render the ready-to-edit dispatch brief. Pure — all state is passed in, so the
 * unit test drives it with fixtures.
 * @param {{issueNumber: string|number, title: string|null, labels?: string[], seededFiles?: string[], worktreeChanged?: string[], repoRoot?: string|null, codex?: boolean, body?: string, assignedBranch?: string|null}} args
 * @returns {string}
 */
export function renderBrief({
  issueNumber,
  title,
  labels = [],
  seededFiles = [],
  worktreeChanged = [],
  repoRoot = null,
  codex = false,
  body = "",
  assignedBranch = null,
}) {
  const n = String(issueNumber);
  const displayTitle = title || `<fill: Issue #${n} title>`;
  const prefix = codex ? branchPrefixFromLabels(labels) : deriveBranchPrefix(title || "", labels);
  const slug = codex ? slugifyTitle(title) : title && slugify(title);
  const branch = assignedBranch ?? branchName(prefix, n, slug || "<fill-slug>");
  const wt = worktreeRelPath(n);
  // Real repo root when known; else a `<fill …>`-style placeholder — never a
  // machine-specific literal (AGENTS.md §6 / dev-stand.md forbid hardcoded paths).
  const root = repoRoot || "<repo-root>";
  const wtAbs = `${root}/${wt}`;

  // Prefer the worktree diff (concrete changed files); fall back to Issue path-tokens.
  const scopeSource =
    worktreeChanged.length > 0 ? worktreeChanged : seededFiles;
  const scopeLabel =
    worktreeChanged.length > 0
      ? "seeded from the worktree diff (origin/main...HEAD)"
      : "seeded from the Issue body path-tokens";

  const header = `# IMPL brief — Issue #${n} (${displayTitle})

kind: <fill: feature-iteration | hotfix-pr | adr-revision | engineering-task | …>. Governing skill: <fill \`apps/docs/content/skills/<name>/SKILL.md\`, or declare \`kind: engineering-task\` (AGENTS.md §3.8) if none>.`;
  const scope = `## Deliverable / scope (${scopeLabel})
${bulletsOrPlaceholder(scopeSource, "the files/surfaces this slice touches — each is in-slice or a named, tracked exclusion")}
- <fill: the concrete deliverable — what to build/change, and its acceptance.>
- ≤2 layers per dispatch (db+api+e2e · UI+Playwright · live-verify+PR-polish); a wider brief is split by the lead before dispatch.`;
  const extraction = `## Extraction contract (only for an \`extract-from\` brief — delete this block otherwise)
- **Both halves, with \`file:line\`.** <fill: the storage/helper half (where the value is written/read) AND every call-site decision rule (the branch that decides what happens next). A brief that names only the storage half reproduces the slot and re-invents the routing — #1996 copied the held-password slot and lost the post-confirm sign-in.>
- **Every behaviour branch the package must reproduce:** missing / success / failure — <fill: what the Academy unit does in each, cited by \`file:line\`>. A branch not listed here is a branch that will be dropped.
- **No host-local substitute.** If the Academy rule does not fit this host, **STOP and return the question** — never invent a host-local variant, a "simplified" branch, or a comment saying this host does not do X. That comment is a Mode (a) \`[BLOCKER]\` (see \`request-mode-a-review\` Pass 2 «Deferred Academy behaviour»).
- **Host divergence is host-config only:** <fill: the config fields — copy, route, brand, authz envelope — that legitimately differ>. Anything else identical.
- **Return line (mandatory):** \`package mounted by: <host route file>; host-config fields: …\`.`;

  if (codex) {
    const kind = prefix === "feat" ? "feature" : prefix === "fix" ? "bug" : prefix;
    return `${header}

## Worktree
Use \`${wtAbs}\` as the command workdir and absolute path base. Check \`git rev-parse --show-toplevel\` and branch \`${branch}\` before editing. Run \`pnpm install\` there before testing or committing. Preserve other sessions' changes and stage explicit paths only.

## Recon facts
- <fill: relevant sources and established evidence to reuse.>
- Follow the Codex context and checkpoint rules in \`apps/docs/content/agent-discipline.md\`.

${scope}${/\bextract-from\s*:/i.test(body) ? "\n\n" + extraction : ""}

## Checks and PR
- <fill: affected tests, required evidence and when to stop.>
- Before push run \`pnpm lint\` and \`pnpm pr:preflight --static\`. Keep canvas vendoring separate.
- Open one PR with \`gh pr create --body-file\` using the project template, \`Closes #${n}\`, \`author:codex\`, label \`${kind}\`, assignee and milestone. Run \`pnpm pr:preflight <PR#>\`.
- Return PR, branch, changed files, check results and deviations. Leave review and merge to the lead.

Before dispatch run \`pnpm dispatch:brief-check ${n} <this-file>\`.
`;
  }

  return `${header}

## Worktree isolation (MANDATORY — read first)
You CANNOT \`EnterWorktree\` (cwd is pinned to the repo root; the tool refuses to switch). Operate EXCLUSIVELY via absolute paths under \`${wtAbs}\`.
- FIRST action: \`cd ${wtAbs}\`, run \`git rev-parse --show-toplevel\`, confirm it is the worktree root BEFORE any edit. \`pnpm install\` in the worktree before any test.
- Every edited path is absolute under \`${wt}\`. Never touch the shared main tree.
- Branch: \`${branch}\`.
- Stage by EXPLICIT path and read \`git status\` + \`git diff --stat\` before every commit. \`git add -A\` in a worktree is how the #1261 trap fired twice in one day: \`pnpm install\` materialises \`.agents/skills\` as a Windows junction onto \`apps/docs/content/skills/\`, git used to descend into it, and any unwind of that add (\`git reset --hard\`, \`git stash\`, \`git checkout -- .\`) deleted the REAL skill catalog through the link. The \`/.agents/skills/**\` ignore rule now blocks the mechanism and a \`catalog-deletion\` pre-commit guard fails the commit if a catalog deletion ever reaches the index — neither replaces reading your own diff.

## Research budget
EDIT-FIRST: ≤15 tool calls before your first file edit. Recon facts below are DONE — do not re-verify handed facts. Hitting the cap without editing = STOP + return a partial verdict + what blocked you.
CONTEXT BUDGET: hook rotates you at 250K (write the checkpoint, return \`ROTATE: <path>\` line 1) and denies non-git tools at 350K — plan the slice to finish under 250K.
SPEC ANCHORS: read only the line ranges / anchors named in Recon facts — never a whole NNN-design.md.
CODE COMMENTS: a claim read from a code comment (not a handed Recon fact) is a hypothesis — verify it against the spec, a test or live behaviour before relying on it (#2457).

## Recon facts (authoritative — do not re-verify)
- <fill: the DONE facts the subagent needs — sibling scripts to mirror, exact file locations, wiring points. Hand these as facts; never write "re-read the cited files yourself".>

${scope}

${extraction}

## Gates (all GREEN before push, from the worktree)
- \`pnpm pr:preflight --static\` GREEN before push (runs the STATIC_GUARDS tree-scan family: \`ears-naming\`, \`no-stub\`, …).
- Any red guard touching your NEW files is yours to root-cause — "pre-existing" requires proving it reproduces on \`origin/main\` untouched.
- <fill: task-specific gates — smoke-run, \`pnpm lint:instruction-budget\` if editing an always-on doc, targeted \`pnpm --filter <pkg> test\`, etc.>

## PR
- Commit (\`${prefix}:\`). \`--no-verify\` ⇒ a one-line \`Pre-commit note:\` with the reason in the PR body at create.
- ONE \`gh pr create --body-file\` call, FULL body: \`Closes #${n}\`, kind label \`${prefix === "feat" ? "feature" : prefix}\`, \`author:claude\` in the body, one-line summary. <fill: for a UI-touch PR add the real \`registry-research:\` verdict + a \`## Product note (RU)\`.>
- Immediately after \`gh pr create\`, run \`pnpm pr:preflight <PR#>\` (live PR — fires the 4 PR-event-gated guards \`--static\` skips); report the verdict.
- Do NOT post a Mode (a) verdict and do NOT merge; DO run the pre-PR self-check (ds-implementer standing rule).
- Do NOT touch \`design-source/**\` — canvas edits are a vendoring PR (the Design board https://claude.ai/artifact/ES95BBrwtBLCDtEZAB3YES → the lead's Artifact \`read_file\` → \`pnpm design:vendor\`), never part of an implementation PR (#2389).

## Return contract (≤30 lines)
Line 1: PR # + branch. Then: files changed, gate verdicts (\`pr:preflight --static\`, live \`pr:preflight <N>\`, any task-specific gate), deviations. Heavy detail (full reports, transcripts, DOM dumps) → the PR body or a file, never the reply.

---
Before dispatch, run this brief through the assembly CHECKLIST in memory \`feedback_orchestration_brief_full_lint_before_pr\` (## Dispatch-brief assembly CHECKLIST) and \`pnpm dispatch:brief-check ${n} <this-file>\` (asserts named surfaces ⊇ the Issue's Acceptance-criteria path-tokens + a governing-skill/engineering-task declaration).
`;
}

function usage() {
  process.stderr.write("Usage: pnpm dispatch:brief <issue-N>\n");
  process.exit(2);
}

function main() {
  const issueArg = process.argv[2];
  if (!issueArg || !/^\d+$/.test(issueArg)) usage();

  const runner = defaultRunner();
  const codex = isCodex();
  const state = gatherState({ issueNumber: issueArg, runner, codex });

  if (!state.title) {
    process.stderr.write(
      `[dispatch:brief] warning: could not read Issue #${issueArg} via gh — emitting a skeleton with <fill …> placeholders.\n`,
    );
  }

  process.stdout.write(
    renderBrief({
      issueNumber: issueArg,
      codex,
      ...state,
    }),
  );
  process.exit(0);
}

// Run main only when invoked directly, so the pure helpers can be imported in
// tests. `pathToFileURL` yields canonical `file:///C:/…` on Windows too.
const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  main();
}
