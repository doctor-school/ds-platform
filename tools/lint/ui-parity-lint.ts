#!/usr/bin/env tsx
/** BLOCK guard for approved-source UI parity evidence (Issue #1627). */
import { isTrustedReviewer } from "../gh/mode-a-verdict.mjs";
import { normalizeReviewBody } from "../gh/review-body.mjs";
import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { STATES_BEGIN, STATES_END } from "../design/canvas-states.mjs";
import { ghViewJson, headFilePaths } from "./lib/gh";
import { normalizeTierFiles, resolveTier } from "./lib/change-tier";
import {
  classifyCanvasCoEdit,
  evidenceProfilesForPaths,
  isUiSourcePath,
  type UiEvidenceProfile,
} from "./lib/ui-surface";

const TAG = "[ui-parity]";
const MANIFEST_PATH = "tools/lint/ui-approved-sources.json";
const DEFAULT_REPO_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const REPO_ROOT = process.env.LINT_FIXTURE_ROOT
  ? resolve(process.env.LINT_FIXTURE_ROOT)
  : DEFAULT_REPO_ROOT;
const MODE_A_HEADER_RE = /^## Mode \(a\) Review\b/im;
const MODE_A_VERDICT_RE = /^VERDICT:\s*(?:APPROVE|REQUEST_CHANGES)\b/im;

export interface ApprovedSourceEntry {
  evidenceProfiles: UiEvidenceProfile[];
  surfacePaths: string[];
  states: string[];
  approvalProvenance: string[];
}
export interface ApprovedSourceManifest {
  version: 1;
  sources: Record<string, ApprovedSourceEntry>;
}
interface GhReview {
  body?: string;
  authorAssociation?: string;
  submittedAt?: string;
  commit?: { oid?: string } | null;
}
interface GhPR {
  number: number;
  body?: string;
  headRefOid?: string;
  files?: ({ path: string } & Record<string, unknown>)[];
  changedFiles?: number;
  reviews?: GhReview[];
}
type Verdict = { ok: boolean; missing: string[] };
/** An N/A claim is only adjudicated when the author actually made one. */
type NaVerdict = Verdict & { claimed: boolean };

function marker(body: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (
    body
      .match(new RegExp(`^[ \\t>*-]*${escaped}\\s*:\\s*(.+?)\\s*$`, "im"))?.[1]
      ?.trim() ?? null
  );
}
function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function isArtifactLink(value: string | null): boolean {
  return Boolean(value && /https?:\/\/\S+/i.test(value));
}
/**
 * The base ref every "what is already approved" read resolves against: the PR's
 * target branch in Actions (`GITHUB_BASE_REF`), `main` locally.
 */
function baseRefName(): string {
  return process.env.GITHUB_BASE_REF || "main";
}

export const CANVAS_NOT_ON_BASE =
  "canvas not vendored on main yet — land the vendoring PR first (a stale local checkout: `git fetch origin`)";

/**
 * The cited canvas is read from the BASE ref git object (`origin/<base>`), never
 * from the PR head and never from the local tree (#2389, after #2164). A PR can
 * never be its own reference: #2338 rewrote `design-source/auth.dc.html` in the
 * same PR as the UI it was compared against, so a head read made the guard
 * blind by construction. A canvas a PR introduces is therefore not a reference
 * until its design-source-only vendoring PR lands. The git-object read keeps the
 * #2164 property — `pr:land` from the main checkout and CI from the PR tree
 * agree. The base branch is refreshed by one best-effort `git fetch` BEFORE
 * the read, so a local `pr:preflight <N>` right after a vendoring PR landed
 * never judges against a stale `origin/<base>`; offline, the read falls back
 * to whatever `origin/<base>` the tree already has.
 */
/**
 * The canvas outside its tokens.css-generated ds-states block (#2221), or null
 * when the text has no single well-formed marker pair.
 */
function withoutStatesBlock(text: string): string | null {
  const b = text.indexOf(STATES_BEGIN);
  const e = text.indexOf(STATES_END);
  if (b === -1 || e < b || text.indexOf(STATES_BEGIN, b + 1) !== -1)
    return null;
  if (text.indexOf(STATES_END, e + 1) !== -1) return null;
  return text.slice(0, b) + text.slice(e);
}

/**
 * The PR's canvases that count as a canvas co-edit (#2389). A canvas whose only
 * delta vs the base blob lies inside the ds-states block is generated output of
 * a tokens.css change (`pnpm design:vendor --restamp`, #2221), not a reference
 * edit; without that carve-out a token change could never merge, since the
 * canvas-provenance block-drift check requires the restamp in the same PR. A
 * new or deleted canvas, or any byte changed outside the markers, stays a
 * co-edit.
 */
export function canvasCoEdits(
  canvases: string[],
  read: (path: string) => { base: string | null; head: string | null },
): string[] {
  return canvases.filter((path) => {
    const { base, head } = read(path);
    if (base === null || head === null || base === head) return true;
    const b = withoutStatesBlock(base);
    const h = withoutStatesBlock(head);
    return b === null || h === null || b !== h;
  });
}

/** One canvas at the PR head commit, read as a git object like the base read. */
function headCanvasBlob(
  source: string,
  headOid: string,
  repoRoot: string,
): string | null {
  if (!/^[0-9a-f]{40}$/.test(headOid)) return null;
  const show = () =>
    spawnSync("git", ["cat-file", "blob", `${headOid}:${source}`], {
      cwd: repoRoot,
      encoding: "utf8",
    });
  let result = show();
  if (result.status !== 0) {
    spawnSync("git", ["fetch", "--quiet", "origin", headOid], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    result = show();
  }
  return result.status === 0 ? result.stdout : null;
}

function canvasBlob(source: string, repoRoot: string): string | null {
  if (!/^design-source\/[A-Za-z0-9._/-]+\.dc\.html$/i.test(source)) return null;
  const inside = relative(
    resolve(repoRoot, "design-source"),
    resolve(repoRoot, source),
  );
  if (!inside || inside.startsWith("..")) return null;
  const base = baseRefName();
  const show = (): { status: number | null; stdout: string } =>
    // `cat-file blob` (not `-p`) fails closed when the path resolves to a tree.
    spawnSync("git", ["cat-file", "blob", `origin/${base}:${source}`], {
      cwd: repoRoot,
      encoding: "utf8",
    });
  spawnSync(
    "git",
    [
      "fetch",
      "--quiet",
      "origin",
      `+refs/heads/${base}:refs/remotes/origin/${base}`,
    ],
    { cwd: repoRoot, encoding: "utf8" },
  );
  const result = show();
  return result.status === 0 ? result.stdout : null;
}
function canvasDeclaresState(html: string, state: string): boolean {
  const pair = /^([A-Za-z_$][\w$-]*)=([A-Za-z0-9_$.-]+)$/.exec(state);
  if (!pair)
    return (
      state.length >= 8 &&
      !/^(?:inspected|checked|tbd|todo|n\/?a|none)$/i.test(state)
    );
  return new RegExp(
    `\\b${escapeRe(pair[1])}\\s*:\\s*['"]${escapeRe(pair[2])}['"]`,
  ).test(html);
}
function pathFitsScope(path: string, scope: string): boolean {
  return scope.endsWith("/") ? path.startsWith(scope) : path === scope;
}
function validEntry(
  entry: ApprovedSourceEntry | undefined,
): entry is ApprovedSourceEntry {
  const profiles = entry?.evidenceProfiles ?? [];
  return Boolean(
    entry &&
    profiles.length &&
    new Set(profiles).size === profiles.length &&
    profiles.every(
      (profile) => profile === "native-mobile" || profile === "responsive-web",
    ) &&
    entry.surfacePaths.length &&
    entry.states.length &&
    entry.approvalProvenance.length &&
    entry.approvalProvenance.every((url) =>
      /^https:\/\/github\.com\/doctor-school\/ds-platform\/issues\/\d+#issuecomment-\d+$/.test(
        url,
      ),
    ),
  );
}

export function readBaseApprovedSources(
  repoRoot = REPO_ROOT,
): ApprovedSourceManifest {
  const fixture = process.env.UI_APPROVED_SOURCES_BASE_FILE;
  if (fixture)
    return JSON.parse(
      readFileSync(resolve(fixture), "utf8"),
    ) as ApprovedSourceManifest;
  const result = spawnSync(
    "git",
    ["show", `origin/${baseRefName()}:${MANIFEST_PATH}`],
    {
      cwd: repoRoot,
      encoding: "utf8",
    },
  );
  if (result.status !== 0) return { version: 1, sources: {} };
  return JSON.parse(result.stdout) as ApprovedSourceManifest;
}

const PROFILE_MARKERS: Record<UiEvidenceProfile, string[]> = {
  "responsive-web": [
    "desktop-light",
    "desktop-dark",
    "mobile-light",
    "mobile-dark",
  ],
  "native-mobile": ["phone-light", "phone-dark", "tablet-light", "tablet-dark"],
};

function declaredProfiles(body: string): UiEvidenceProfile[] {
  const value = marker(body, "ui-evidence-profile") ?? "";
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(
      (part): part is UiEvidenceProfile =>
        part === "responsive-web" || part === "native-mobile",
    )
    .sort();
}

export function bodyEvidenceVerdict(
  body: string,
  repoRoot = REPO_ROOT,
  changedPaths: string[] = [],
  baseManifest?: ApprovedSourceManifest,
): Verdict {
  const missing: string[] = [];
  const uiPaths = changedPaths.filter(isUiSourcePath);
  const requiredProfiles = evidenceProfilesForPaths(uiPaths);
  const submittedProfiles = declaredProfiles(body);
  if (requiredProfiles.join(",") !== submittedProfiles.join(","))
    missing.push(`ui-evidence-profile exactly ${requiredProfiles.join(", ")}`);

  const kind = marker(body, "ui-source-kind");
  const source = marker(body, "ui-source");
  const state = marker(body, "ui-source-state");
  if (kind === "canvas") {
    const html = source ? canvasBlob(source, repoRoot) : null;
    if (html === null)
      missing.push(
        `existing exact ui-source: design-source/*.dc.html on origin/${baseRefName()} (${CANVAS_NOT_ON_BASE})`,
      );
    else if (!state || !canvasDeclaresState(html, state))
      missing.push(
        "ui-source-state declared by the canvas when expressed as key=value",
      );
  } else if (kind === "approved-non-canvas") {
    const manifest = baseManifest ?? readBaseApprovedSources(repoRoot);
    const entry = source ? manifest.sources[source] : undefined;
    if (!validEntry(entry))
      missing.push("ui-source id approved in the base manifest");
    else {
      if (!state || !entry.states.includes(state))
        missing.push("ui-source-state declared by the approved manifest entry");
      if (
        uiPaths.some(
          (path) =>
            !entry.surfacePaths.some((scope) => pathFitsScope(path, scope)),
        )
      )
        missing.push(
          "every touched UI path inside the approved manifest surface scope",
        );
      const approvedProfiles = [...entry.evidenceProfiles].sort();
      if (requiredProfiles.join(",") !== approvedProfiles.join(","))
        missing.push(
          "evidence profiles exactly matching the approved manifest entry",
        );
    }
  } else missing.push("ui-source-kind: canvas or approved-non-canvas");

  const renderNames = requiredProfiles.flatMap(
    (profile) => PROFILE_MARKERS[profile],
  );
  const links: string[] = [];
  for (const suffix of renderNames) {
    const value = marker(body, `ui-render-${suffix}`);
    if (!isArtifactLink(value))
      missing.push(`ui-render-${suffix} evidence link`);
    else links.push(value!.match(/https?:\/\/\S+/i)![0]);
  }
  if (new Set(links).size !== links.length)
    missing.push("distinct profile-specific render evidence links");
  const interactions = marker(body, "ui-interactions");
  const reasonedNa = Boolean(
    interactions &&
    /^n\/?a\b/i.test(interactions) &&
    /no interactive (?:elements|controls|states)/i.test(interactions),
  );
  if (!isArtifactLink(interactions) && !reasonedNa)
    missing.push(
      "driven interaction-state evidence link or reasoned non-interactive N/A",
    );
  return { ok: missing.length === 0, missing };
}

/**
 * The LATEST structured `## Mode (a) Review` by submission time — the same
 * selection both the comparison verdict and the reviewer-certified N/A path
 * pin on. Unstructured drive-by reviews (no header, no `VERDICT:`) are ignored,
 * and so is a review by an account outside the repository — the merge gate's
 * `isTrustedReviewer` rule (owner / member / collaborator; a missing
 * association fails closed), since anyone can review on a public repo (#4680).
 */
export function latestModeAReview(
  reviews: GhReview[] | null | undefined,
): GhReview | null {
  return (
    (reviews ?? [])
      .filter((review) => isTrustedReviewer(review))
      .map((review) => ({ ...review, body: normalizeReviewBody(review.body) }))
      .filter(
        (review) =>
          MODE_A_HEADER_RE.test(review.body ?? "") &&
          MODE_A_VERDICT_RE.test(review.body ?? ""),
      )
      .sort(
        (a, b) =>
          Date.parse(b.submittedAt ?? "1970-01-01") -
          Date.parse(a.submittedAt ?? "1970-01-01"),
      )[0] ?? null
  );
}

/**
 * Reviewer-certified N/A routes (Issues #1708, #2581).
 *
 * A diff can touch an `isUiSourcePath` file without a canvas-parity question:
 * a behavioral-only edit inside a render-capable file (no render delta), or a
 * change to user-visible strings / their formatting inputs only (copy-only —
 * the owner decides wording in chat, no stand). Demanding the full
 * canvas/manifest evidence set there forces fabricated evidence, so the guard
 * accepts the body marker
 *
 *     ui-parity: N/A (no render delta) — <reason>
 *     ui-parity: N/A (copy-only) — <reason>
 *
 * ONLY when the latest structured Mode (a) review, pinned to the CURRENT head
 * SHA (same invalidate-on-rework rule as the merge gate), itself carries the
 * matching certification line — `render-delta: none` or
 * `render-delta: copy-only`. An author-asserted N/A with no such reviewer line,
 * or with a line certifying the other route, stays FAIL — the author cannot
 * self-certify.
 */
const NA_ROUTES = {
  "no render delta": "none",
  "copy-only": "copy-only",
} as const;
export type NaRoute = keyof typeof NA_ROUTES;

export function certifiedNaVerdict(
  prBody: string,
  reviews: GhReview[] | null | undefined,
  headSha: string | null | undefined,
): NaVerdict & { route: NaRoute | null } {
  const claim = marker(prBody, "ui-parity");
  if (!claim || !/^n\/?a\b/i.test(claim))
    return { claimed: false, ok: false, missing: [], route: null };
  const missing: string[] = [];
  const parsed = /^n\/a\s*\((no render delta|copy-only)\)\s*[—-]\s*(.+)$/i.exec(
    claim.replace(/^n\/?a/i, "N/A"),
  );
  const route = (parsed?.[1]?.toLowerCase() as NaRoute | undefined) ?? null;
  const reason = parsed?.[2];
  if (!route || !reason || reason.trim().length < 12)
    missing.push(
      "marker exactly `ui-parity: N/A (no render delta) — <reason>` or `ui-parity: N/A (copy-only) — <reason>` with a stated reason",
    );
  const latest = latestModeAReview(reviews);
  if (!latest) missing.push("latest structured Mode (a) review");
  else {
    const oid = latest.commit?.oid ?? "";
    if (!headSha || oid !== headSha)
      missing.push(
        `Mode (a) review pinned to the current head ${headSha || "(unresolved)"}`,
      );
    const certified = NA_ROUTES[route ?? "no render delta"];
    if (marker(latest.body ?? "", "render-delta")?.toLowerCase() !== certified)
      missing.push(
        `reviewer \`render-delta: ${certified}\` certification line`,
      );
  }
  return { claimed: true, ok: missing.length === 0, missing, route };
}

export function latestModeAComparisonVerdict(
  reviews: GhReview[] | null | undefined,
  prBody: string,
): Verdict {
  const latest = latestModeAReview(reviews)?.body ?? "";
  if (!latest)
    return { ok: false, missing: ["latest structured Mode (a) review"] };
  const missing: string[] = [];
  for (const name of [
    "ui-source-kind",
    "ui-source",
    "ui-source-state",
    "ui-evidence-profile",
  ]) {
    const submitted = marker(prBody, name);
    if (!submitted || marker(latest, name) !== submitted)
      missing.push(`comparison against submitted ${name}`);
  }
  const artifacts =
    marker(latest, "ui-artifacts-compared")?.toLowerCase() ?? "";
  for (const profile of declaredProfiles(prBody))
    for (const name of PROFILE_MARKERS[profile])
      if (!artifacts.includes(name))
        missing.push(`${name} artifact comparison`);
  if (!artifacts.includes("interaction"))
    missing.push("interaction artifact comparison");
  const applicability = marker(latest, "ui-source-applicability") ?? "";
  if (
    applicability.length < 24 ||
    !/(?:appl(?:y|ies|icable)|approved|purpose)/i.test(applicability) ||
    !/(?:surface|screen|composition|app|render)/i.test(applicability) ||
    !/(?:purpose|audience|workflow|operator|patient|doctor|catalog|documentation)/i.test(
      applicability,
    )
  )
    missing.push("source applicability/purpose-fit for the touched surface");
  const result = marker(latest, "ui-comparison-result") ?? "";
  if (
    !/\b(?:match|mismatch|diverg)/i.test(result) ||
    !/(?:element-by-element|geometry|presentation|values|states)/i.test(result)
  )
    missing.push("explicit element-level comparison result");
  return { ok: missing.length === 0, missing };
}

function info(message: string): void {
  process.stdout.write(`${TAG} ${message}\n`);
}
function fail(message: string): never {
  process.stderr.write(`${TAG} ${message}\n`);
  process.exit(1);
}

export async function runUiParityGuard(): Promise<void> {
  if (process.env.GITHUB_EVENT_NAME !== "pull_request")
    return info("not a pull_request event, skipping");
  const prNumber = process.env.PR_NUMBER ?? process.env.GITHUB_PR_NUMBER ?? "";
  if (!prNumber) return info("cannot determine PR number, skipping");
  const response = await ghViewJson<GhPR>(
    "pr",
    prNumber,
    "number,body,headRefOid,files,changedFiles,reviews",
    REPO_ROOT,
  );
  if (!response.ok) fail(`could not fetch PR #${prNumber}: ${response.error}`);
  const pr = response.data;
  // #4674: UI is judged on the head's files — a removed file renders nothing.
  const paths = headFilePaths(pr.files);
  // #2389 D1: a vendored canvas and the UI built against it never share a PR —
  // whatever the body declares, and before any N/A path can apply. Any canvas
  // change counts, a removal included.
  const coEdit = classifyCanvasCoEdit(
    (pr.files ?? []).map((file) => file.path),
  );
  const coEditCanvases = paths.some(isUiSourcePath)
    ? canvasCoEdits(coEdit.canvases, (path) => ({
        base: canvasBlob(path, REPO_ROOT),
        head: headCanvasBlob(path, pr.headRefOid ?? "", REPO_ROOT),
      }))
    : [];
  if (coEditCanvases.length)
    fail(
      coEditCanvases
        .map(
          (file) =>
            `canvas co-edit: ${file} is a vendored canvas; canvas changes happen on the Design board → an Artifact read → a design-source-only vendoring PR (AGENTS.md §6, #2389). Split this PR.`,
        )
        .join("\n"),
    );
  // #2584: a verified ship-tier change carries no parity evidence; the
  // change-tier guard refuses a ship declaration its file set does not allow.
  const tier = resolveTier(
    pr.body ?? "",
    normalizeTierFiles(pr.files ?? []),
    typeof pr.changedFiles === "number" ? pr.changedFiles : undefined,
  );
  if (tier.effective === "ship")
    return info(`PR #${pr.number} rule does not apply (Change-tier ship)`);
  if (!paths.some(isUiSourcePath))
    return info(
      `PR #${pr.number} touches no render-capable UI source; rule does not apply`,
    );
  const na = certifiedNaVerdict(pr.body ?? "", pr.reviews, pr.headRefOid);
  if (na.claimed) {
    if (!na.ok)
      fail(
        `PR #${pr.number} asserts ui-parity N/A without reviewer certification: ${na.missing.join("; ")}`,
      );
    return info(
      `PR #${pr.number} ui-parity N/A certified by the latest head-pinned Mode (a) review (${na.route})`,
    );
  }
  const bodyVerdict = bodyEvidenceVerdict(pr.body ?? "", REPO_ROOT, paths);
  if (!bodyVerdict.ok)
    fail(
      `PR #${pr.number} lacks approved-source parity evidence: ${bodyVerdict.missing.join("; ")}`,
    );
  if (process.env.UI_PARITY_REQUIRE_REVIEW === "1") {
    const reviewVerdict = latestModeAComparisonVerdict(
      pr.reviews,
      pr.body ?? "",
    );
    if (!reviewVerdict.ok)
      fail(
        `latest Mode (a) review lacks current source comparison: ${reviewVerdict.missing.join("; ")}`,
      );
    return info(
      `PR #${pr.number} latest Mode (a) source comparison evidence OK`,
    );
  }
  info(`PR #${pr.number} approved-source parity body evidence OK`);
}

const INVOKED = process.argv[1] ? resolve(process.argv[1]) : "";
const SELF = resolve(fileURLToPath(import.meta.url));
if (INVOKED === SELF)
  runUiParityGuard().catch((error) =>
    fail((error as Error).stack ?? String(error)),
  );
