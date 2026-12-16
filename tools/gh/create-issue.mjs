#!/usr/bin/env node
/**
 * tools/gh/create-issue.mjs — file a GitHub Issue AND put it on the Projects v2
 * board in one deterministic step.
 *
 * Why: the board's "Item closed → Done" automation fires reliably, but the
 * "Item added → Todo" auto-add is delayed/unreliable **within a session** — an
 * Issue created via `gh issue create` mid-session may not appear on the board
 * before it is closed (observed 2026-07-05: #500 / #502 both missed the board
 * and needed a manual `item-add` + Status reconcile). This helper closes that
 * board-honesty gap: create → add-to-board → set Status=Todo → confirm the item
 * is really present via a direct GraphQL `node(id)` read (NOT `item-list`, which
 * has a read-lag on a just-added item).
 *
 * Canon: AGENTS.md §2 + §6 (Issue conventions / board honesty),
 * .claude/rules/repo-conventions.md (Issue conventions); the in-session board
 * auto-add is unreliable, hence this helper. Board ids: `KNOWN` below.
 * Sibling helpers: set-board-status.mjs, wait-ci-green.mjs.
 *
 * Usage (thin passthrough — everything after the control flags is forwarded to
 * `gh issue create` verbatim; do not reimplement its flags). Fail-closed field
 * gates run BEFORE any gh call (#1009 + #1137 + #1583): exactly ONE `source:*`
 * provenance label (see SOURCE_LABELS), exactly ONE kind label (see
 * KIND_LABELS), exactly ONE `track:*` product-axis label (see TRACK_LABELS),
 * and a milestone. The org Issue Type is auto-derived from the
 * kind label (bug→Bug, feature→Feature, else Task) and the assignee defaults to
 * `@me` — both overridable via explicit `--type` / `--assignee`. The `roadmap`
 * label (#1806) is written here too: it is the single tooling-owned attribute
 * the board's Roadmap view filters on, added on a feature Issue / release gate
 * and rejected on every other taxonomy level — never hand-set:
 *   node tools/gh/create-issue.mjs --title "<t>" --body-file <f> --label source:agent --label tooling --label track:platform --milestone "Platform ops & hardening" [--label <l> …] [gh flags…]
 *   node tools/gh/create-issue.mjs --no-todo  --title "<t>" --body-file <f> …    # add to board, leave Status unset
 *   pnpm issue:create --title "<t>" --body-file <f> --label source:agent --label tooling --label track:platform -m "Platform ops & hardening"   # alias
 *
 * Control flags (consumed here, NOT forwarded to gh) — put them BEFORE the gh
 * passthrough; a passthrough VALUE equal to a control flag would be consumed too:
 *   --no-todo     add the Issue to the board but do not set Status=Todo.
 *   --parent <N>  file the Issue as a sub-issue of Issue #N (#1729): the parent's
 *                 milestone is INHERITED when the caller passes no --milestone,
 *                 a passed milestone that differs from the parent's is rejected,
 *                 and the sub-issue link is made after creation via the REST
 *                 `sub_issues` endpoint (no manual follow-up step).
 *
 * Roadmap taxonomy gates (#1729, spec §7.1 of
 * `2026-05-21-dsp-198-github-projects-v2-board-design.md`), all fail-closed
 * BEFORE any gh call:
 *   • a `kind:ears-handler` Issue REQUIRES --parent — an EARS task inherits its
 *     feature's release milestone and is meaningless without that parent;
 *   • an `epic: …` title needs NO milestone and REJECTS one — an epic container
 *     spans releases, so homing it on a single milestone is a taxonomy error;
 *   • every other Issue keeps the standing milestone requirement (#1137).
 *
 * Repo is hard-pinned to the board's repo (the Projects v2 board is repo-specific):
 * a `--repo`/`-R` in the passthrough is REJECTED rather than silently honored, so
 * the created Issue can never land in a foreign repo while item-add still targets
 * the doctor-school board.
 *
 * Safety: every `gh` call uses an explicit argv array (no shell string) — no
 * command injection. Project/field/option ids below are cross-checked against
 * the live API where a lookup exists; item-add returns the authoritative item id.
 *
 * Exit codes: 0 = Issue created, added to the board, and confirmed present;
 * 1 = usage / gh / confirmation error.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  EARS_KIND_LABEL,
  FALLBACK_MILESTONE,
  FALLBACK_TRACKS,
  ROADMAP_LABEL,
  TRACK_LABELS,
  TRACK_MILESTONE_PREFIXES,
  classifyIssueTaxonomy,
  isEpicTitle,
  milestoneTrack,
  ownsRoadmapLabel,
  releaseLetterLookalike,
} from "./lib/roadmap-taxonomy.mjs";
import {
  FEATURES_REL,
  featureNumberFromLabels,
  parseIssueStorefronts,
  requiresStorefrontsLine,
  specStorefronts,
  storefrontsConsistencyError,
} from "./lib/storefronts.mjs";

const DEFAULT_FEATURES_DIR = fileURLToPath(
  new URL(`../../${FEATURES_REL}`, import.meta.url),
);

// Large payloads (board lists, GraphQL) overflow spawnSync's default 1 MiB
// stdout buffer → ENOBUFS, which would crash silently (#315).
const GH_MAX_BUFFER = 64 * 1024 * 1024;

const OWNER = "doctor-school";
const PROJECT_NUMBER = "1";
const REPO = "doctor-school/ds-platform";

// Known board ids (doctor-school Projects v2 board #1) — the item-add step returns the
// authoritative item id; these drive the Status mutation + the confirmation.
const KNOWN = {
  projectId: "PVT_kwDOEQZdbM4BYYrZ",
  statusFieldId: "PVTSSF_lADOEQZdbM4BYYrZzhTe6SA",
  todoOptionId: "f75ad846",
};

function die(msg) {
  process.stderr.write(`[create-issue] ${msg}\n`);
  process.exit(1);
}

/** Run `gh <args>`; return parsed JSON (or raw string when json:false). Dies on non-zero. */
function gh(args, { json = true } = {}) {
  const res = spawnSync("gh", args, {
    encoding: "utf8",
    maxBuffer: GH_MAX_BUFFER,
  });
  if (res.error)
    die(
      `failed to spawn gh: ${res.error.message} (is the gh CLI installed + on PATH?)`,
    );
  if (res.status !== 0)
    die(`gh ${args.join(" ")} exited ${res.status}: ${(res.stderr ?? "").trim()}`);
  if (!json) return res.stdout;
  try {
    return JSON.parse(res.stdout);
  } catch {
    die(`could not parse gh JSON output for: gh ${args.join(" ")}`);
  }
}

// ── Pure helpers (side-effect-free → import-safe for a unit check, mirroring
//    wait-ci-green.mjs's exported `classify`). ────────────────────────────────

/**
 * Split argv into our own control flags and the passthrough forwarded to
 * `gh issue create` verbatim (thin wrapper — we never reimplement gh's flags).
 * `--parent <N>` / `--parent=<N>` is consumed here and NEVER forwarded (gh
 * issue create has no such flag); `parentError` carries a malformed value so the
 * caller can fail closed before any gh call.
 * @param {string[]} argv
 * @returns {{ setTodo: boolean, parent: number|null, parentError: string|null, passthrough: string[] }}
 */
export function partitionArgs(argv) {
  const passthrough = [];
  let setTodo = true;
  let parentRaw = null;
  const list = argv ?? [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a === "--no-todo") {
      setTodo = false;
      continue;
    }
    if (a === "--parent") {
      parentRaw = list[i + 1] ?? "";
      i++;
      continue;
    }
    if (a.startsWith("--parent=")) {
      parentRaw = a.slice("--parent=".length);
      continue;
    }
    passthrough.push(a);
  }
  if (parentRaw === null) return { setTodo, parent: null, parentError: null, passthrough };
  const parent = Number(String(parentRaw).replace(/^#/, ""));
  if (!Number.isInteger(parent) || parent <= 0)
    return {
      setTodo,
      parent: null,
      parentError: `--parent expects a positive Issue number, got "${parentRaw}".`,
      passthrough,
    };
  return { setTodo, parent, parentError: null, passthrough };
}

/**
 * The `--title` / `-t` value in the gh passthrough (the roadmap taxonomy is
 * title-shaped: `epic: …`, `gate: …`, `[Академия][NNN] …`). Empty string when
 * absent — gh itself gates a genuinely missing title.
 * @param {string[]} args
 * @returns {string}
 */
export function titleValue(args) {
  const list = args ?? [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a === "--title" || a === "-t") return list[i + 1] ?? "";
    if (a.startsWith("--title=")) return a.slice("--title=".length);
  }
  return "";
}

/**
 * The `--milestone` / `-m` value in the gh passthrough, or null when absent —
 * needed to diff a caller-passed milestone against the parent's (#1729).
 * @param {string[]} args
 * @returns {string|null}
 */
export function milestoneValue(args) {
  const list = args ?? [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a === "--milestone" || a === "-m") return list[i + 1] ?? "";
    if (a.startsWith("--milestone=")) return a.slice("--milestone=".length);
    if (a.startsWith("-m") && a.length > 2) return a.slice(2);
  }
  return null;
}

/**
 * Detect a `--repo` / `-R` override in the gh passthrough. This helper is
 * hard-pinned to the board's repo, so an override is rejected (not silently
 * honored) — gh would otherwise let a passthrough `--repo` win over our pin.
 * @param {string[]} args
 * @returns {boolean}
 */
export function hasRepoOverride(args) {
  return (args ?? []).some(
    (a) => a === "--repo" || a.startsWith("--repo=") || a === "-R" || a.startsWith("-R"),
  );
}

/** The provenance-label taxonomy (#1009) — every new Issue carries exactly one. */
export const SOURCE_LABELS = [
  "source:owner",
  "source:spec",
  "source:retro",
  "source:agent",
];

/** The kind-label taxonomy (#1137) — every new Issue carries exactly one. */
export const KIND_LABELS = [
  "bug",
  "feature",
  "chore",
  "refactor",
  "docs",
  "tooling",
];

// The track-label taxonomy (#1583) lives in `lib/roadmap-taxonomy.mjs`.
export { TRACK_LABELS };

/**
 * Collect every `--label` value out of the gh passthrough, across the forms gh
 * accepts: `--label v`, `--label=v`, `-l v`, and comma-separated lists
 * (`--label a,b`). Shared by the source-, kind- and track-label gates (#1583) —
 * one parser, never duplicated.
 * @param {string[]} args
 * @returns {string[]}
 */
export function collectLabels(args) {
  const values = [];
  const list = args ?? [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    let raw;
    if (a === "--label" || a === "-l") raw = list[i + 1];
    else if (a.startsWith("--label=")) raw = a.slice("--label=".length);
    else continue;
    if (!raw) continue;
    for (const v of raw.split(",")) {
      const label = v.trim();
      if (label) values.push(label);
    }
  }
  return values;
}

/**
 * Collect every `source:*` label value out of the gh passthrough (#1009).
 * @param {string[]} args
 * @returns {string[]}
 */
export function collectSourceLabels(args) {
  return collectLabels(args).filter((l) => l.startsWith("source:"));
}

/**
 * Collect every kind label out of the gh passthrough (#1137) — the values in
 * KIND_LABELS. Non-kind labels (`source:*`, `feature:NNN-*`, `agent-ready`, …)
 * are ignored, so an Issue may carry any number of them alongside exactly one kind.
 * @param {string[]} args
 * @returns {string[]}
 */
export function collectKindLabels(args) {
  return collectLabels(args).filter((l) => KIND_LABELS.includes(l));
}

/**
 * Collect every `track:*` label value out of the gh passthrough (#1583).
 * @param {string[]} args
 * @returns {string[]}
 */
export function collectTrackLabels(args) {
  return collectLabels(args).filter((l) => l.startsWith("track:"));
}

/**
 * Validate the provenance-label requirement (#1009): exactly ONE `source:*`
 * label, drawn from the known taxonomy. Returns null when valid, else the
 * error message to die with.
 * @param {string[]} args  the gh passthrough
 * @returns {string|null}
 */
export function sourceLabelError(args) {
  const taxonomy = SOURCE_LABELS.join(" | ");
  const found = collectSourceLabels(args);
  if (found.length === 0)
    return (
      `every new Issue needs exactly ONE provenance label — pass ` +
      `--label <source>, one of: ${taxonomy}.`
    );
  if (found.length > 1)
    return `exactly ONE source:* label is allowed, got: ${found.join(", ")} (taxonomy: ${taxonomy}).`;
  if (!SOURCE_LABELS.includes(found[0]))
    return `unknown source label "${found[0]}" — must be one of: ${taxonomy}.`;
  return null;
}

/**
 * Validate the kind-label requirement (#1137): exactly ONE kind label, drawn
 * from KIND_LABELS. Extra non-kind labels are fine. Returns null when valid,
 * else the error message to die with.
 * @param {string[]} args  the gh passthrough
 * @returns {string|null}
 */
export function kindLabelError(args) {
  const taxonomy = KIND_LABELS.join(" | ");
  const found = collectKindLabels(args);
  if (found.length === 0)
    return (
      `every new Issue needs exactly ONE kind label — pass ` +
      `--label <kind>, one of: ${taxonomy}.`
    );
  if (found.length > 1)
    return `exactly ONE kind label is allowed, got: ${found.join(", ")} (taxonomy: ${taxonomy}).`;
  return null;
}

/**
 * Validate the track-label requirement (#1583): exactly ONE `track:*` label,
 * drawn from TRACK_LABELS. The track is the product axis (academy ↔ doctor
 * showcase ↔ shared platform ↔ the old platform's migration (closes with the
 * move) ↔ accepted requests); the milestone is the track release and
 * the epic Issue is a closable container — a track never gets an evergreen
 * epic. Returns null when valid, else the error message to die with.
 * @param {string[]} args  the gh passthrough
 * @returns {string|null}
 */
export function trackLabelError(args) {
  const taxonomy = TRACK_LABELS.join(" | ");
  const found = collectTrackLabels(args);
  if (found.length === 0)
    return (
      `every new Issue needs exactly ONE track label — pass ` +
      `--label <track>, one of: ${taxonomy}.`
    );
  if (found.length > 1)
    return `exactly ONE track:* label is allowed, got: ${found.join(", ")} (taxonomy: ${taxonomy}).`;
  if (!TRACK_LABELS.includes(found[0]))
    return `unknown track label "${found[0]}" — must be one of: ${taxonomy}.`;
  return null;
}

/**
 * The `Reuse:` field of the Issue body (`.github/ISSUE_TEMPLATE/*.md`), in the
 * three sanctioned forms. Tolerant of a leading list marker/blockquote and of
 * bold (`**Reuse:**`), because that is how the templates render it.
 */
const REUSE_FIELD_RE =
  /^[ \t>*-]*(?:\*\*)?reuse(?:\*\*)?\s*:\s*(?:\*\*)?\s*(canon|extract-from|new)\s*:\s*\S/im;

/**
 * The Issue body text as passed to `gh` — `--body <t>` / `--body=<t>` inline, or
 * the contents of `--body-file <f>` / `-F <f>`. Returns "" when neither is
 * present (gh itself would then open an editor; the caller's gate reports the
 * missing field either way).
 * @param {string[]} args  the gh passthrough
 * @returns {string}
 */
export function bodyText(args) {
  const list = args ?? [];
  let file = null;
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a === "--body" || a === "-b") return list[i + 1] ?? "";
    if (a.startsWith("--body=")) return a.slice("--body=".length);
    if (a === "--body-file" || a === "-F") file = list[i + 1] ?? null;
    else if (a.startsWith("--body-file=")) file = a.slice("--body-file=".length);
  }
  if (!file) return "";
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/**
 * Validate the cross-front reuse requirement (#1821, ADR-0013 §A1): an Issue on
 * ANY track must answer «what already exists for this»
 * BEFORE it is opened, in the body's `Reuse:` field — `canon: <path>` when a
 * canonical unit is consumed, `extract-from: <path> (#N)` when it must first be
 * extracted, `new: <reason>` when nothing fits. The answer key is the registry
 * at `apps/docs/content/specs/product/two-site-ia/capability-ownership.md`.
 *
 * Why fail-closed here and not at review time: the recurring failure was an
 * Issue that DESCRIBED as new work a capability Academy already ships, which
 * the owner reads as «rebuilding what already works». By the time a PR exists
 * the wrong work is already written.
 *
 * `track:platform` answers it too — one capability lives in one package, so
 * shared work names that package (`canon:`) and infra/process work says why no
 * shared capability applies (`new: <reason>`). Only an `epic: …` container is
 * exempt (it decomposes into children that each carry the field).
 * @param {string[]} args  the gh passthrough
 * @param {string} body    the resolved Issue body
 * @returns {string|null}
 */
export function reuseFieldError(args, body) {
  const found = collectTrackLabels(args);
  // No track label is trackLabelError's refusal; this gate answers only for a tracked Issue.
  if (!found.some((l) => TRACK_LABELS.includes(l))) return null;
  if (isEpicTitle(titleValue(args))) return null;
  if (REUSE_FIELD_RE.test(body ?? "")) return null;
  return (
    `every Issue (${found.join(" / ")}) must answer the cross-front reuse question in ` +
    `its body before it is opened (AGENTS.md §6, #1821). Add ONE line, one of:\n` +
    `    Reuse: canon: packages/design-system/src/blocks/<unit>.tsx\n` +
    `    Reuse: extract-from: apps/portal/components/<unit>.tsx (#<extraction-issue>)\n` +
    `    Reuse: new: <why nothing shared fits>\n` +
    `  When an existing block (a composition with its own states, copy, retry) already renders the ` +
    `same read, canon: names that block, not only its units (#3616).\n` +
    `  Check the registry first: apps/docs/content/specs/product/two-site-ia/capability-ownership.md ` +
    `(and grep apps/portal, apps/doctor, packages/).`
  );
}

/**
 * Validate the storefronts scope answer (#3604): the two storefronts — the
 * Academy (`apps/portal`) and the doctor storefront (`apps/doctor`) — run on one
 * schema and one database, and work kept diverging because an Issue was
 * written for ONE host without saying what the other does. `Reuse:` answers
 * «which code»; this answers «which storefronts». The Issue follows its spec's
 * frontmatter `storefronts:` (enforced on specs by `pnpm lint:storefronts`);
 * a single-host child under a `both` spec names its sibling Issue (`#N`) for
 * the other storefront. Scope: `requiresStorefrontsLine` (shared with
 * `pnpm backlog:triage`) — a tracked, non-epic Issue.
 * @param {string[]} args  the gh passthrough
 * @param {string} body    the resolved Issue body
 * @returns {string|null}
 */
export function storefrontsFieldError(args, body) {
  const found = collectTrackLabels(args);
  if (
    !requiresStorefrontsLine({
      labels: collectLabels(args),
      title: titleValue(args),
    })
  )
    return null;
  if (parseIssueStorefronts(body)) return null;
  return (
    `every Issue (${found.join(" / ")}) must say which storefronts it covers in its body ` +
    `before it is opened (AGENTS.md §6, #3604). Add ONE line, one of:\n` +
    `    Storefronts: both\n` +
    `    Storefronts: academy-only: <why the doctor storefront is out; under a \`both\` spec, its sibling Issue #N>\n` +
    `    Storefronts: doctor-only: <why the Academy is out; under a \`both\` spec, its sibling Issue #N>\n` +
    `    Storefronts: none: <why no storefront page — admin / staff / sign-in host / tooling>\n` +
    `  A spec-bound Issue follows its spec's \`storefronts:\` frontmatter ` +
    `(apps/docs/content/specs/features/NNN-<slug>/NNN-requirements*.md, else NNN-product.md).`
  );
}

/**
 * The Issue <-> spec consistency answer (#3610): a spec-bound Issue (a
 * `feature:NNN-*` label) never names the storefront its single-host spec
 * leaves out nor a storefront under a `none` spec, and a single-host Issue
 * under a `both` spec names its sibling.
 * The rule itself lives in `lib/storefronts.mjs` (shared with
 * `pnpm backlog:triage`); a missing or unparseable spec adds no refusal here —
 * `pnpm lint:storefronts` owns spec validity.
 * @param {string[]} args  the gh passthrough
 * @param {string} body    the resolved Issue body
 * @param {{featuresDir?: string}} [opts]  spec tree root (test seam)
 * @returns {string|null}
 */
export function storefrontsSpecError(
  args,
  body,
  { featuresDir = DEFAULT_FEATURES_DIR } = {},
) {
  if (isEpicTitle(titleValue(args))) return null;
  const issue = parseIssueStorefronts(body);
  if (!issue) return null;
  const num = featureNumberFromLabels(collectLabels(args));
  if (!num) return null;
  const spec = specStorefronts(featuresDir, num);
  if (!spec) return null;
  const err = storefrontsConsistencyError(spec, issue);
  return err ? `${err} (#3610)` : null;
}

/**
 * Detect a milestone flag (`--milestone` / `--milestone=` / `-m`) in the gh
 * passthrough (#1137). Every new Issue is homed under its track release
 * milestone; «Platform ops & hardening» is the standing fallback.
 * @param {string[]} args
 * @returns {boolean}
 */
export function hasMilestone(args) {
  return (args ?? []).some(
    (a) =>
      a === "--milestone" || a.startsWith("--milestone=") || a.startsWith("-m"),
  );
}

// The standing fallback milestone (#1137) — the FALLBACK_TRACKS only (#3375).
export { FALLBACK_MILESTONE };

/**
 * The milestone-requirement error (#1137 + #1729). Returns null when a
 * milestone flag is present, else the message to die with (names the standing
 * fallback). Two taxonomy exemptions (spec §7.1): an `epic: …` container spans
 * releases and carries NO milestone, and a `--parent`ed sub-issue INHERITS the
 * parent's milestone.
 * @param {string[]} args  the gh passthrough
 * @param {{ parent?: number|null }} [opts]
 * @returns {string|null}
 */
export function milestoneError(args, { parent = null } = {}) {
  if (hasMilestone(args)) return null;
  if (isEpicTitle(titleValue(args))) return null;
  if (parent != null) return null;
  return (
    `every new Issue needs a milestone — pass --milestone <name>, the ` +
    `track release milestone the Issue ships in; a ${FALLBACK_TRACKS.map((t) => `\`${t}\``).join(" / ")} Issue uses ` +
    `«${FALLBACK_MILESTONE}» as the standing fallback.`
  );
}

/**
 * A product-track Issue homes on a milestone of its OWN track (#3375, spec
 * §7.1): a `track:doctor` / `track:academy` / `track:migration` Issue takes a release or the
 * «· Позже» backlog of that track, never «Platform ops & hardening» or another
 * track's milestone — misrouted product work disappears from its track's
 * release rotation. The FALLBACK_TRACKS keep the fallback. Any track refuses a
 * milestone typed with a Latin look-alike release letter («Витрина B3»), which
 * would otherwise drop out of the forecast unnoticed. Returns null when
 * valid (or when there is no effective milestone — an epic, or a gate already
 * refused by `milestoneError`).
 * @param {string[]} args  the gh passthrough
 * @param {string|null} milestone  the effective milestone (passed or inherited)
 * @param {() => string[]} listOpenMilestones  titles of the repo's open
 *   milestones; called only to word a refusal
 * @returns {string|null}
 */
export function productTrackMilestoneError(args, milestone, listOpenMilestones) {
  const name = typeof milestone === "string" ? milestone.trim() : "";
  const cyrillic = releaseLetterLookalike(name);
  if (cyrillic)
    return (
      `«${name}» carries a Latin look-alike of the release letter «${cyrillic}» — ` +
      `rename the milestone to the Cyrillic letter first, or roadmap:forecast ` +
      `drops that release (spec §7.1, #3375).`
    );
  const track = collectTrackLabels(args)[0];
  if (!track || !(track in TRACK_MILESTONE_PREFIXES)) return null;
  if (!name) return null;
  if (milestoneTrack(name) === track) return null;
  const own = (listOpenMilestones() ?? []).filter((t) => milestoneTrack(t) === track);
  return (
    `a \`${track}\` Issue must home on a milestone of its own track — one ` +
    `whose name starts with «${TRACK_MILESTONE_PREFIXES[track]}» (a release or the track's backlog); ` +
    `«${name}» is not one (spec §7.1, #3375). Open milestones of this track: ` +
    (own.length ? own.map((t) => `«${t}»`).join(", ") : "(none open)") +
    "."
  );
}

/**
 * An `epic: …` container Issue REJECTS a milestone (#1729, spec §7.1): an epic
 * spans releases, so homing it on one is a taxonomy error the board's Roadmap
 * view would then plot wrongly. Returns null when valid.
 * @param {string[]} args  the gh passthrough
 * @returns {string|null}
 */
export function epicMilestoneError(args) {
  const title = titleValue(args);
  if (!isEpicTitle(title)) return null;
  if (!hasMilestone(args)) return null;
  return (
    `an epic container ("${title}") must NOT carry a milestone — an epic spans ` +
    `releases (spec §7.1). Drop --milestone; its child features carry the ` +
    `track release milestones.`
  );
}

/**
 * A `kind:ears-handler` Issue REQUIRES `--parent <N>` (#1729, spec §7.1): an
 * EARS task inherits its feature Issue's release milestone, so it cannot be
 * filed standalone. Returns null when valid.
 * @param {string[]} args  the gh passthrough
 * @param {number|null} parent
 * @returns {string|null}
 */
export function earsParentError(args, parent) {
  if (!collectLabels(args).includes(EARS_KIND_LABEL)) return null;
  if (parent != null) return null;
  return (
    `a \`${EARS_KIND_LABEL}\` Issue needs --parent <N> — an EARS task inherits ` +
    `its feature Issue's release milestone (spec §7.1). File the feature Issue ` +
    `first, then pass --parent <feature Issue number>.`
  );
}

/**
 * The `roadmap` label is TOOLING-OWNED (#1806, spec §3.4): it selects the
 * board's Roadmap view and belongs on exactly the two roadmap levels — a
 * feature Issue and a release gate. Passing it by hand on anything else (an
 * epic, an EARS task, a platform task) would plot a row the view is not meant
 * to show, so the creation path rejects it BEFORE any gh call; on a level that
 * owns it the label is appended for you, so passing it is never necessary.
 * Returns null when valid.
 * @param {string[]} args  the gh passthrough
 * @returns {string|null}
 */
export function roadmapLabelError(args) {
  const labels = collectLabels(args);
  if (!labels.includes(ROADMAP_LABEL)) return null;
  const kind = classifyIssueTaxonomy({ title: titleValue(args), labels });
  if (ownsRoadmapLabel(kind)) return null;
  return (
    `the \`${ROADMAP_LABEL}\` label is tooling-owned and belongs only on a ` +
    `feature Issue or a release gate — this one classifies as \`${kind}\` ` +
    `(spec §7.1). Drop --label ${ROADMAP_LABEL}; \`pnpm issue:create\` adds it ` +
    `itself whenever the taxonomy owns it.`
  );
}

/** Is the `roadmap` label already present in the passthrough? */
export function hasRoadmapLabel(args) {
  return collectLabels(args).includes(ROADMAP_LABEL);
}

/**
 * Append `--label roadmap` when the taxonomy owns it and the caller did not
 * pass it (#1806). The Roadmap view filters on this ONE attribute, so writing
 * it at creation is what keeps the view honest without anyone touching a
 * filter. Returns a new argv array.
 * @param {string[]} args
 * @returns {string[]}
 */
export function ensureRoadmapLabel(args) {
  const list = [...(args ?? [])];
  if (hasRoadmapLabel(list)) return list;
  const kind = classifyIssueTaxonomy({
    title: titleValue(list),
    labels: collectLabels(list),
  });
  if (!ownsRoadmapLabel(kind)) return list;
  return [...list, "--label", ROADMAP_LABEL];
}

/**
 * The parent/child milestone conflict (#1729): when the caller passed a
 * milestone AND a `--parent`, the two must name the same milestone — a child
 * shipping in a different release than its parent is a taxonomy error, not a
 * silent override. Returns null when valid.
 * @param {string|null} passed        the caller's --milestone value
 * @param {string|null} parentMilestone
 * @param {number} parentNumber
 * @returns {string|null}
 */
export function milestoneConflictError(passed, parentMilestone, parentNumber) {
  if (passed == null) return null;
  if (!parentMilestone) return null;
  if (passed === parentMilestone) return null;
  return (
    `--milestone «${passed}» conflicts with parent #${parentNumber}'s milestone ` +
    `«${parentMilestone}» — a sub-issue inherits its parent's release (spec §7.1). ` +
    `Drop --milestone to inherit, or re-home the parent first.`
  );
}

/**
 * The `gh api` argv that links a created Issue as a sub-issue of its parent
 * (#1729) — the REST `sub_issues` endpoint takes the child's DB **id**, not its
 * number. Pure builder so the argv shape is unit-tested without a spawn.
 * @param {number} parentNumber
 * @param {number} childId  the child Issue's REST `id`
 * @returns {string[]}
 */
export function buildSubIssueLinkArgs(parentNumber, childId) {
  return [
    "api",
    "--method",
    "POST",
    `repos/${REPO}/issues/${parentNumber}/sub_issues`,
    "-F",
    `sub_issue_id=${childId}`,
  ];
}

/**
 * Derive the org Issue Type from the single kind label (#1137): `bug`→Bug,
 * `feature`→Feature, everything else→Task.
 * @param {string} kindLabel
 * @returns {"Bug"|"Feature"|"Task"}
 */
export function deriveType(kindLabel) {
  if (kindLabel === "bug") return "Bug";
  if (kindLabel === "feature") return "Feature";
  return "Task";
}

/** Is a `--type` flag already present in the passthrough? */
export function hasTypeFlag(args) {
  return (args ?? []).some((a) => a === "--type" || a.startsWith("--type="));
}

/**
 * Append `--type <derived>` (from the single kind label) when the caller passed
 * no explicit `--type`. An explicit `--type` is never overridden. Returns a new
 * argv array (#1137).
 * @param {string[]} args
 * @returns {string[]}
 */
export function ensureTypeFlag(args) {
  const list = [...(args ?? [])];
  if (hasTypeFlag(list)) return list;
  const kind = collectKindLabels(list)[0];
  if (!kind) return list; // kindLabelError already gates a missing kind upstream
  return [...list, "--type", deriveType(kind)];
}

/** Is an assignee flag (`--assignee` / `--assignee=` / `-a`) already present? */
export function hasAssignee(args) {
  return (args ?? []).some(
    (a) =>
      a === "--assignee" || a.startsWith("--assignee=") || a.startsWith("-a"),
  );
}

/**
 * Append `--assignee @me` when the caller passed no explicit assignee. Returns a
 * new argv array (#1137).
 * @param {string[]} args
 * @returns {string[]}
 */
export function ensureAssigneeFlag(args) {
  const list = [...(args ?? [])];
  if (hasAssignee(list)) return list;
  return [...list, "--assignee", "@me"];
}

/**
 * Extract the created Issue's URL from `gh issue create` stdout — gh prints the
 * canonical `https://github.com/<owner>/<repo>/issues/<N>` URL on its own line.
 * @param {string} stdout
 * @returns {string|null}
 */
export function extractIssueUrl(stdout) {
  const m = (stdout ?? "").match(
    /https?:\/\/[^\s]*\/issues\/(\d+)\b/,
  );
  return m ? m[0] : null;
}

/**
 * Parse the trailing Issue number out of an issue URL.
 * @param {string} url
 * @returns {number|null}
 */
export function issueNumberFromUrl(url) {
  const m = (url ?? "").match(/\/issues\/(\d+)\b/);
  return m ? Number(m[1]) : null;
}

/**
 * Build the GraphQL query that reads a ProjectV2Item back by node id — the
 * read-lag-free confirmation (`item-list` can still 404 a just-added item).
 * @param {string} itemId
 * @returns {string}
 */
export function buildNodeQuery(itemId) {
  return (
    `{ node(id:"${itemId}"){ ... on ProjectV2Item { ` +
    `content { ... on Issue { number state url } } ` +
    `fieldValueByName(name:"Status"){ ... on ProjectV2ItemFieldSingleSelectValue { name } } } } }`
  );
}

/**
 * Validate the GraphQL node read-back against the Issue we just created.
 * @param {any} apiJson  parsed `gh api graphql` response
 * @param {number} expectedNumber
 * @param {{ expectTodo?: boolean }} [opts]  when expectTodo, Status must read back "Todo"
 * @returns {{ ok: boolean, reason?: string, status?: string|null, number?: number }}
 */
export function parseNodeReadback(apiJson, expectedNumber, { expectTodo = false } = {}) {
  const node = apiJson?.data?.node;
  if (!node) return { ok: false, reason: "node not found on the board (GraphQL returned null)" };
  const number = node.content?.number;
  if (number == null)
    return { ok: false, reason: "board item has no Issue content" };
  if (number !== expectedNumber)
    return {
      ok: false,
      reason: `board item resolves to Issue #${number}, expected #${expectedNumber}`,
    };
  const status = node.fieldValueByName?.name ?? null;
  if (expectTodo && status !== "Todo")
    return {
      ok: false,
      reason: `board Status reads "${status ?? "(unset)"}", expected "Todo"`,
      status,
      number,
    };
  return { ok: true, status, number };
}

// ── Main ─────────────────────────────────────────────────────────────────────

function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    process.stderr.write(
      "Usage: node tools/gh/create-issue.mjs [--no-todo] [--parent <N>] --title \"<t>\" --body-file <f> --label <source:*> --label <kind> --label <track:*> --milestone <name> [--label <l> …]\n" +
        "  Thin wrapper over `gh issue create` (flags forwarded verbatim) that also adds the\n" +
        "  new Issue to Projects v2 board #1 (doctor-school), sets Status=Todo, and confirms\n" +
        "  the item via a GraphQL node read. --no-todo adds to the board without setting Status.\n" +
        "  --parent <N> files the Issue as a sub-issue of #N: the parent's milestone is inherited\n" +
        "  when no --milestone is passed, a differing --milestone is rejected, and the sub-issue\n" +
        "  link is made for you (no manual REST follow-up).\n" +
        `  Roadmap taxonomy (#1729, spec §7.1): a \`${EARS_KIND_LABEL}\` Issue REQUIRES --parent;\n` +
        "  an `epic: …` title needs NO milestone and rejects one (an epic spans releases).\n" +
        `  Required (fail-closed, BEFORE any gh call): exactly ONE source label (#1009) — ${SOURCE_LABELS.join(" | ")};\n` +
        `  exactly ONE kind label (#1137) — ${KIND_LABELS.join(" | ")}; exactly ONE track label (#1583) — ${TRACK_LABELS.join(" | ")};\n` +
        `  and a --milestone: a product track (${Object.keys(TRACK_MILESTONE_PREFIXES).join(" / ")}) takes a milestone of its OWN\n` +
        `  track (a release or «· Позже»); only ${FALLBACK_TRACKS.join(" / ")} may use the fallback «${FALLBACK_MILESTONE}».\n` +
        "  Every tracked Issue (#1821, ADR-0013 §A1) additionally needs a body `Reuse:` line —\n" +
        "  `canon: <path>` | `extract-from: <path> (#N)` | `new: <reason>`; check the capability-ownership registry first.\n" +
        "  It also needs a body `Storefronts:` line (#3604) — `both` | `academy-only: <reason>` |\n" +
        "  `doctor-only: <reason>` | `none: <reason>`; a spec-bound Issue follows its spec's `storefronts:` frontmatter.\n" +
        "  Issue Type is auto-derived from the kind label; assignee defaults to @me (both overridable via --type/--assignee).\n" +
        `  The \`${ROADMAP_LABEL}\` label (#1806, spec §3.4) — the ONE attribute the board's Roadmap view filters on —\n` +
        "  is added automatically to a feature Issue or a release gate and REJECTED on any other level; never pass it by hand.\n",
    );
    process.exit(1);
  }

  const { setTodo, parent, parentError, passthrough } = partitionArgs(argv);
  if (parentError) die(parentError);

  // The board is repo-specific, so the repo pin must win. gh honors the LAST
  // --repo, so a passthrough override would silently defeat a leading pin —
  // reject it outright rather than land the Issue in a foreign repo.
  if (hasRepoOverride(passthrough))
    die(
      `--repo/-R is not allowed: this helper is hard-pinned to ${REPO} because the ` +
        `Projects v2 board is repo-specific. Remove it from the arguments.`,
    );

  // Field gates — all run BEFORE any gh call, so no Issue is created on a
  // violation (fail-closed, the #1009 provenance-gate precedent):
  //   • exactly one source:* provenance label (#1009);
  //   • exactly one kind label + a milestone (#1137);
  //   • exactly one track:* product-axis label (#1583).
  const sourceError = sourceLabelError(passthrough);
  if (sourceError) die(sourceError);
  const kindError = kindLabelError(passthrough);
  if (kindError) die(kindError);
  const trackError = trackLabelError(passthrough);
  if (trackError) die(trackError);
  //   • the cross-front reuse answer (#1821): every tracked (non-epic) Issue
  //     names what it reuses in the body's `Reuse:` field before it is opened.
  const reuseError = reuseFieldError(passthrough, bodyText(passthrough));
  if (reuseError) die(reuseError);
  //   • the storefronts scope answer (#3604): every tracked (non-epic) Issue
  //     says which storefronts it covers in the body's `Storefronts:` field.
  const storefrontsError = storefrontsFieldError(
    passthrough,
    bodyText(passthrough),
  );
  if (storefrontsError) die(storefrontsError);
  const storefrontsSpec = storefrontsSpecError(
    passthrough,
    bodyText(passthrough),
  );
  if (storefrontsSpec) die(storefrontsSpec);
  //   • roadmap taxonomy (#1729, spec §7.1): EARS tasks need a parent, epics
  //     reject a milestone, everything else still needs one (a --parent'ed
  //     sub-issue inherits it, resolved below).
  const earsErr = earsParentError(passthrough, parent);
  if (earsErr) die(earsErr);
  const epicErr = epicMilestoneError(passthrough);
  if (epicErr) die(epicErr);
  //   • the `roadmap` view selector (#1806, spec §3.4) is tooling-owned: a
  //     hand-passed label on a non-roadmap level is rejected here; on a level
  //     that owns it the label is appended below.
  const roadmapErr = roadmapLabelError(passthrough);
  if (roadmapErr) die(roadmapErr);
  const milestoneErr = milestoneError(passthrough, { parent });
  if (milestoneErr) die(milestoneErr);

  // Milestone inheritance (#1729): read the parent's milestone once. A passed
  // milestone that differs from the parent's is a taxonomy error (fail closed,
  // BEFORE creating anything); no passed milestone means we inject the parent's.
  let inheritedMilestone = null;
  let parentTitle = null;
  if (parent != null) {
    const parentIssue = gh([
      "issue",
      "view",
      String(parent),
      "--repo",
      REPO,
      "--json",
      "number,title,milestone",
    ]);
    parentTitle = parentIssue?.title ?? null;
    const parentMilestone = parentIssue?.milestone?.title ?? null;
    const passedMilestone = milestoneValue(passthrough);
    const conflict = milestoneConflictError(
      passedMilestone,
      parentMilestone,
      parent,
    );
    if (conflict) die(conflict);
    if (passedMilestone == null) {
      if (!parentMilestone)
        die(
          `parent #${parent} has no milestone, so there is nothing to inherit — ` +
            `home the parent on its track release milestone first (spec §7.1), ` +
            `or pass --milestone explicitly.`,
        );
      inheritedMilestone = parentMilestone;
      process.stdout.write(
        `[create-issue] inheriting milestone «${inheritedMilestone}» from parent #${parent}\n`,
      );
    }
  }

  //   • product-track home (#3375): a `track:doctor` / `track:academy` /
  //     `track:migration` Issue —
  //     passed or inherited milestone alike — lands on its own track's
  //     milestone, never the platform fallback. Still before any write.
  const trackHomeErr = productTrackMilestoneError(
    passthrough,
    inheritedMilestone ?? milestoneValue(passthrough),
    () =>
      (gh(["api", `repos/${REPO}/milestones?state=open&per_page=100`]) ?? []).map(
        (m) => m.title,
      ),
  );
  if (trackHomeErr) die(trackHomeErr);

  // Auto-derive the org Issue Type from the kind label and default the assignee
  // to @me when the caller left them off — both overridable via an explicit
  // --type / --assignee, neither of which is ever clobbered (#1137).
  const withMilestone = inheritedMilestone
    ? [...passthrough, "--milestone", inheritedMilestone]
    : passthrough;
  const augmented = ensureRoadmapLabel(
    ensureAssigneeFlag(ensureTypeFlag(withMilestone)),
  );

  // 1. Create the Issue — thin passthrough. Pin --repo AFTER the passthrough so
  //    the returned URL is guaranteed to belong to the board's repo (gh honors
  //    the last --repo; the reject above already blocks a passthrough override,
  //    this is belt-and-suspenders).
  process.stdout.write(`[create-issue] creating Issue…\n`);
  const createOut = gh(["issue", "create", ...augmented, "--repo", REPO], {
    json: false,
  });
  const url = extractIssueUrl(createOut);
  if (!url)
    die(
      `could not find the created Issue URL in gh output:\n${createOut.trim()}`,
    );
  const issueNumber = issueNumberFromUrl(url);
  if (!issueNumber) die(`could not parse an Issue number from URL: ${url}`);
  process.stdout.write(`[create-issue] created #${issueNumber} — ${url}\n`);

  // 1b. Link it under its parent (#1729). The REST `sub_issues` endpoint takes
  //     the child's DB id, not its number — resolve it, then POST the link.
  //     A failure here is fatal: a half-filed EARS task with no parent is
  //     exactly the taxonomy drift the gates above exist to prevent, so we die
  //     with the manual reconcile command rather than report a green run.
  let linkedParent = null;
  if (parent != null) {
    const childId = gh([
      "api",
      `repos/${REPO}/issues/${issueNumber}`,
      "--jq",
      ".id",
    ]);
    if (typeof childId !== "number")
      die(
        `could not resolve the DB id of #${issueNumber} for the sub-issue link; ` +
          `reconcile with: gh api --method POST repos/${REPO}/issues/${parent}/sub_issues -F sub_issue_id=<id>`,
      );
    gh(buildSubIssueLinkArgs(parent, childId), { json: false });
    linkedParent = parent;
    process.stdout.write(
      `[create-issue] linked as a sub-issue of #${parent}` +
        (parentTitle ? ` — ${parentTitle}` : "") +
        `\n`,
    );
  }

  // 2. Add it to the board — item-add returns the authoritative item id.
  const added = gh([
    "project",
    "item-add",
    PROJECT_NUMBER,
    "--owner",
    OWNER,
    "--url",
    url,
    "--format",
    "json",
  ]);
  const itemId = added?.id;
  if (!itemId)
    die(
      `gh project item-add returned no item id (payload: ${JSON.stringify(added)}); ` +
        `Issue #${issueNumber} exists but is NOT on the board — reconcile with: ` +
        `gh project item-add ${PROJECT_NUMBER} --owner ${OWNER} --url ${url}`,
    );
  process.stdout.write(`[create-issue] added to board — item ${itemId}\n`);

  // 3. Optionally set Status=Todo.
  if (setTodo) {
    gh(
      [
        "project",
        "item-edit",
        "--id",
        itemId,
        "--project-id",
        KNOWN.projectId,
        "--field-id",
        KNOWN.statusFieldId,
        "--single-select-option-id",
        KNOWN.todoOptionId,
      ],
      { json: false },
    );
    process.stdout.write(`[create-issue] Status set to Todo\n`);
  }

  // 4. Confirm via a direct GraphQL node read (dodges item-list read-lag).
  const readback = gh([
    "api",
    "graphql",
    "-f",
    `query=${buildNodeQuery(itemId)}`,
  ]);
  const check = parseNodeReadback(readback, issueNumber, { expectTodo: setTodo });
  if (!check.ok)
    die(
      `board confirmation failed: ${check.reason} (item ${itemId}); ` +
        `reconcile with: pnpm board:status ${issueNumber} Todo`,
    );

  process.stdout.write(
    `[create-issue] OK — confirmed on board.\n` +
      `  issue  = #${issueNumber}\n` +
      `  url    = ${url}\n` +
      `  item   = ${itemId}\n` +
      `  status = ${check.status ?? "(unset)"}\n` +
      (linkedParent != null
        ? `  parent = #${linkedParent}${inheritedMilestone ? ` (milestone «${inheritedMilestone}» inherited)` : ""}\n`
        : ""),
  );
  process.exit(0);
}

// Run main only when invoked directly, so the pure helpers can be imported in a
// test. `pathToFileURL` yields the canonical `file:///C:/…` form on Windows too;
// `process.argv[1]` is undefined under `node --eval` (import-only), so guard it.
const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  main();
}
