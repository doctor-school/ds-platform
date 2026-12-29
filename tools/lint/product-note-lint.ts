#!/usr/bin/env tsx
/**
 * tools/lint/product-note-lint.ts — enforcement gate for the "Product note (RU)"
 * release-note pipeline (Issue #654).
 *
 * Why this exists: the product owner wants every merged product update to reach
 * the team as a short product-language note in a Mattermost channel, deterministic
 * with no agent in the delivery path (owner-approved design, 2026-07-08). The
 * single source of truth is a `Product note (RU)` section in the PR body; a merge
 * GitHub Action renders it to Mattermost. This guard makes that source of truth
 * visible: a user-facing PR (kind label `feature` / `bug`) that ships with no
 * real note — or the literal `none` — gets a warning, so the note is authored at
 * the decision point instead of evaporating in the owner chat.
 *
 * ── The rule (exact) ──────────────────────────────────────────────────────────
 * Read the PR's labels + body. A PR is "user-facing" when it carries a kind label
 * `feature` or `bug` (or a `feature:NNN-<slug>` area label). Extract the
 * `## Product note (RU)` section (HTML comments stripped).
 *   - user-facing + a real note (2+ sentences of product Russian) → PASS
 *   - user-facing + `none`/absent/placeholder                     → WARN, exit 0
 *   - internal-only (chore / refactor / docs / tooling / deps)    → PASS always
 *     (`none` is the sanctioned value there)
 *
 * Before that, on every PR: the `## Public note (RU)` section (#4679) is absent
 * (= `none`), `none`, `none — <reason>`, or the four-part shape with every named
 * shot in the PR — else FAIL (`checkPublicNote`). A PR that changes a file a
 * storefront user sees or receives (`isStorefrontVisiblePath`, #4802) owes the
 * full note or `none — <reason>`: absent, a bare `none` or an empty reason FAILs.
 *
 * Also on every PR: a record of the functional map that the PR adds or changes
 * cites only source files that exist — else FAIL (051 EARS-10,
 * `lib/capability-map.ts`; the diff base is `LINT_DIFF_BASE`, `origin/main`).
 *
 * `none` is allowed only on an internal-only PR — a `feature`/`bug` PR must carry
 * the note a reader would actually notice (mirrors the session report's
 * «Для пользователя» paragraph — skill `report-task-outcome`).
 *
 * Severity (ADR-0007 §2.6): the Public note check (#4802) and the functional-map
 * check are BLOCK, exit 1; the Product note finding is WARN, printed with exit 0.
 * It runs as a step of the `pr-body-guards` batch, so a body edit re-runs it.
 *
 * Non-PR runs → exit 0 with a skip note. PR-event-gated (needs `gh pr view`), so it
 * also runs under `pnpm pr:preflight <N>`. BLOCK findings: stderr, exit 1. WARN
 * findings (an annotation in Actions) and success: exit 0.
 *
 * Seam: `LINT_GH_FIXTURE_DIR` (lib/gh.ts) serves canned `gh pr view` JSON under the
 * guard-tests harness. Inert in production.
 *
 * Run: `pnpm lint:product-note` (PR_NUMBER from the Actions context).
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The ONE product-note extraction seam (Issue #2489): the section boundary, the
// `product-note:` single-line marker, HTML-comment + service-line stripping and the
// real-note test are the SAME functions the merge post and the release digest use.
import { extractNote, noteIsReal } from "../ci/post-product-note.mjs";
// The public-note structural check (#4679, design 2026-12-10 §5.1) lives in this
// guard rather than a sibling: it reads the same PR body through the same seam,
// so it needs no new CI step, guard-policy row or preflight entry.
import { parsePublicNote, shotPath } from "../ci/public-note.mjs";
import { lostSourceFiles } from "./lib/capability-map";
import { isRealReason, isStorefrontVisiblePath } from "./lib/change-tier";
import { ghViewJson } from "./lib/gh";

const TAG = "[product-note]";
const REPO_ROOT = process.env.LINT_FIXTURE_ROOT
  ? resolve(process.env.LINT_FIXTURE_ROOT)
  : resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

// Kind labels that mark a PR as user-facing. `feature` / `bug` are the bare kind
// labels (repo-conventions.md); a `feature:NNN-<slug>` area label is also, by
// definition, a user-facing feature PR.
const USER_FACING_LABEL_RE = /^(feature|bug)$/i;
const FEATURE_AREA_LABEL_RE = /^feature:/i;

interface GhLabel {
  name: string;
}
interface GhPR {
  number: number;
  body: string;
  labels?: GhLabel[];
}
interface GhPRFiles {
  files?: { path: string; previousPath?: string; changeType?: string }[];
}

function fail(msg: string): never {
  process.stderr.write(`${TAG} ${msg}\n`);
  process.exit(1);
}
/** A finding that never fails the job: an annotation in Actions, else stderr. */
function warn(msg: string): void {
  const line = msg.replace(/\s+/g, " ");
  if (process.env.GITHUB_ACTIONS === "true")
    process.stdout.write(`::warning title=product-note::${line}\n`);
  else process.stderr.write(`${TAG} WARN ${line}\n`);
}
function info(msg: string): void {
  process.stdout.write(`${TAG} ${msg}\n`);
}

function resolvePrNumber(): string {
  let prNumber = process.env.PR_NUMBER ?? process.env.GITHUB_PR_NUMBER ?? "";
  if (!prNumber && process.env.GITHUB_REF) {
    const m = process.env.GITHUB_REF.match(/refs\/pull\/(\d+)\//);
    if (m) prNumber = m[1];
  }
  return prNumber;
}

function isUserFacing(labels: GhLabel[]): boolean {
  return labels.some(
    (l) =>
      USER_FACING_LABEL_RE.test(l.name) || FEATURE_AREA_LABEL_RE.test(l.name),
  );
}

/**
 * `## Public note (RU)` (§5.1): absent passes as `none` (PRs opened before the
 * template carried the section); present, it is `none`, `none — <reason>` or the
 * four-part shape (`Сайт:`, `Заголовок:`, the text, `public-shot:`),
 * and every named shot is added or modified by this PR under
 * `.github/ui-evidence/<PR>/` — that directory is written only by its own PR,
 * so the PR's file list at its head is where the shot exists. Without a note, a
 * storefront change needs the reason (#4802); a removed or moved file counts.
 */
async function checkPublicNote(pr: GhPR): Promise<void> {
  const parsed = parsePublicNote(pr.body ?? "");
  const noNote = parsed.kind === "absent" || parsed.kind === "none";
  if (noNote && isRealReason(parsed.reason)) {
    info(`PR #${pr.number}: Public note \`none\` — ${parsed.reason}`);
    return;
  }
  if (parsed.kind === "invalid")
    fail(`PR #${pr.number}: \`## Public note (RU)\` — ${parsed.reason}`);
  const res = await ghViewJson<GhPRFiles>("pr", pr.number, "files");
  if (!res.ok)
    fail(
      `could not list PR #${pr.number} files for the public-note check: ${res.error}`,
    );
  if (noNote) {
    const visible = [
      ...new Set(
        (res.data.files ?? [])
          .flatMap((f) => [f.path, f.previousPath ?? ""])
          .filter(isStorefrontVisiblePath),
      ),
    ];
    if (visible.length)
      fail(
        `PR #${pr.number} changes what storefront users see or receive (${visible.slice(0, 3).join(", ")}${visible.length > 3 ? ` and ${visible.length - 3} more` : ""}): ` +
          "in `## Public note (RU)` write the full note for them (`Сайт:`, `Заголовок:`, 1–3 sentences, `public-shot:`) or " +
          "`none — <why users will not notice this or need not be told>`.",
      );
    info(
      `PR #${pr.number}: Public note ${parsed.kind === "none" ? "`none`" : "absent (= none)"}`,
    );
    return;
  }
  const present = new Set(
    (res.data.files ?? [])
      .filter((f) => f.changeType !== "DELETED")
      .map((f) => f.path),
  );
  const missing = parsed.shots
    .map((name: string) => shotPath(pr.number, name))
    .filter((path: string) => !present.has(path));
  if (missing.length)
    fail(
      `PR #${pr.number}: \`## Public note (RU)\` names shot(s) missing at the head: ${missing.join(", ")}`,
    );
  info(
    `PR #${pr.number}: Public note OK (Сайт: ${parsed.site}; shots ${parsed.shots.join(", ")})`,
  );
}

/** 051 EARS-10: a changed record of the functional map cites files that exist. */
async function checkCapabilitySources(prNumber: number): Promise<void> {
  const lost = await lostSourceFiles(REPO_ROOT);
  if (lost.length)
    fail(
      `PR #${prNumber}: records of the functional map (packages/capabilities/content) ` +
        `cite source files that are not in the repository: ${lost.join("; ")}`,
    );
}

async function main(): Promise<void> {
  if (process.env.GITHUB_EVENT_NAME !== "pull_request") {
    info(
      `not a pull_request event (GITHUB_EVENT_NAME=${process.env.GITHUB_EVENT_NAME ?? "unset"}), skipping`,
    );
    process.exit(0);
  }
  const prNumber = resolvePrNumber();
  if (!prNumber) {
    info("cannot determine PR number from environment, skipping");
    process.exit(0);
  }

  const res = await ghViewJson<GhPR>("pr", prNumber, "number,body,labels");
  if (!res.ok) fail(`could not fetch PR #${prNumber} metadata: ${res.error}`);
  const pr = res.data;

  await checkPublicNote(pr);
  await checkCapabilitySources(pr.number);

  const labels = pr.labels ?? [];
  const note = extractNote(pr.body ?? "");
  const real = noteIsReal(note);

  if (!isUserFacing(labels)) {
    info(
      `PR #${pr.number} is internal-only (no feature/bug kind label) — a Product note is optional ` +
        (real ? "(a real note is present anyway, fine)" : "(`none`/absent OK)"),
    );
    process.exit(0);
  }

  info(
    `PR #${pr.number} is user-facing (labels: ${labels.map((l) => l.name).join(", ")}) — a real Product note is required`,
  );

  if (!real) {
    warn(
      `PR #${pr.number} is user-facing but carries no real \`Product note (RU)\`` +
        (note
          ? ` (found: "${note.slice(0, 40)}")`
          : " (section missing or empty)") +
        `. Add 2–4 sentences of the user-visible change in plain product Russian to the ` +
        `\`## Product note (RU)\` section — mirror the session report's «Для пользователя» ` +
        `paragraph. \`none\` is allowed only on internal-only PRs (chore/CI/refactor/deps).`,
    );
    process.exit(0);
  }

  info(`Product note OK: "${note.split(/\r?\n/)[0].slice(0, 100)}"`);
  process.exit(0);
}

main().catch((e) => {
  process.stderr.write(
    `${TAG} unexpected error: ${(e as Error).stack ?? String(e)}\n`,
  );
  process.exit(1);
});
