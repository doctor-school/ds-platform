// tools/gh/mode-a-verdict.mjs — the Mode (a) verdict rules shared by the merge
// gate (`merge-gate.mjs`), the Stage-B lint and the release composer
// (`tools/public-notes/release-post.mjs`, #4680): the latest-review selection,
// the public-note PASS-line rule (design 2026-12-10 §5.2) and the pure-rebase
// carry (#1865 range-diff probe). Node built-ins only, so a workflow can run the
// composer without `pnpm install`; `merge-gate.mjs` re-exports every name.

import { spawnSync } from "node:child_process";

import { publicNotePassDigests } from "../ci/public-note.mjs";
import { normalizeReviewBody } from "./review-body.mjs";

export const GH_MAX_BUFFER = 64 * 1024 * 1024; // large boards overflow the 1 MiB default (#315).

/**
 * Parse an ISO timestamp to epoch-ms; a missing/blank/invalid value sorts
 * OLDEST (`-Infinity`) so a run with no timestamp never wins its name group.
 * @param {string|null|undefined} v
 * @returns {number}
 */
export function runTimeMs(v) {
  if (!v) return -Infinity;
  const t = Date.parse(v);
  return Number.isNaN(t) ? -Infinity : t;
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

/** The author associations whose review is a team verdict (#4680). */
export const TRUSTED_REVIEW_ASSOCIATIONS = Object.freeze([
  "OWNER",
  "MEMBER",
  "COLLABORATOR",
]);

/**
 * True when a review (or comment) was written by the repository's owner, an
 * organisation member or a collaborator — REST `author_association` or GraphQL
 * `authorAssociation`. The repository is public: any account can submit a
 * review headed `## Mode (a) Review`, so an outside account's verdict or
 * `public-note: PASS` line must never count. A missing field fails closed.
 */
export function isTrustedReviewer(item) {
  const association = item?.author_association ?? item?.authorAssociation;
  return (
    typeof association === "string" &&
    TRUSTED_REVIEW_ASSOCIATIONS.includes(association.toUpperCase())
  );
}

/**
 * The latest Mode-a review (selection rule of `classifyModeAVerdict`), with its
 * normalised body, or null when no review has the Mode-a artifact shape. Only a
 * trusted reviewer's review counts (`isTrustedReviewer`).
 */
export function latestModeAReview(reviews) {
  const modeA = (Array.isArray(reviews) ? reviews : []).flatMap((r) => {
    if (!isTrustedReviewer(r)) return [];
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

/** Fail closed on malformed/truncated pagination payloads. */
export function flattenApiPages(pages, field) {
  if (!Array.isArray(pages)) throw new Error("Expected paginated GitHub array");
  return pages.flatMap((page) => {
    const items = field ? page?.[field] : page;
    if (!Array.isArray(items)) throw new Error("Malformed GitHub page");
    return items;
  });
}

/** Spawn git in `cwd` (the merge gate's cwd guard pins it to the main tree; the
 * release composer runs in the workflow checkout); returns {status, stdout,
 * stderr, error} — callers decide on failure. */
export function git(args, cwd = process.cwd()) {
  return spawnSync("git", args, {
    encoding: "utf8",
    maxBuffer: GH_MAX_BUFFER,
    cwd,
  });
}

/** Both commits present locally (one fetch each if not), or why not. */
export function missingCommit(shas, cwd = process.cwd()) {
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
