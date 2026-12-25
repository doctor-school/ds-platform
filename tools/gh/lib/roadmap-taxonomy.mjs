/**
 * tools/gh/lib/roadmap-taxonomy.mjs — the ONE shared implementation of the
 * roadmap Issue taxonomy (#1729, Stage 3).
 *
 * Why this exists: three call sites classify the same Issue shapes — `pnpm
 * issue:create` (fail-closed creation gates), `pnpm backlog:triage` (the
 * `## Roadmap hygiene` WARN section) and `pnpm bootstrap` (the matching
 * `## Warnings` rows). A copy of the "what is an epic / a feature / an EARS
 * task" rule in each would drift, so the taxonomy lives here once and every
 * consumer reads it.
 *
 * Canon: `apps/docs/content/specs/tech/2026-05-21-dsp-198-github-projects-v2-board-design.md`
 * §7.1 (taxonomy table + Naming / Epic / Release-gate rules).
 *
 *   kind          | title shape              | milestone            | board dates
 *   ------------- | ------------------------ | -------------------- | -----------
 *   epic          | `epic: …`                | NONE (spans releases)| none
 *   feature       | `[Академия][NNN] …`      | the track release    | Start+Target
 *                 | `[Витрина][NNN] …`       |                      |
 *                 | `[Переезд][NNN] …`       |                      |
 *   ears-task     | `[NNN] EARS-k: …`        | INHERITED from parent| none
 *   release-gate  | `gate: <milestone name>` | the gated release    | Start+Target
 *   platform-task | no prefix                | via blocked_by, else | none
 *                 |                          | «Platform ops & hardening»
 *
 * The two roadmap levels — `feature` and `release-gate` — additionally carry the
 * tooling-owned `roadmap` label (#1806): the ONE attribute the board's Roadmap
 * view filters on, written by `pnpm issue:create` and audited by `pnpm
 * backlog:triage`, never a milestone name, a title pattern or the org Type.
 *
 * Everything here is PURE (no I/O, no process exit) so both the .mjs and the
 * .ts consumers can import it and the classifiers are unit-tested directly.
 */

/** The `kind:*` label that marks an EARS handler task (spec §7.1). */
export const EARS_KIND_LABEL = "kind:ears-handler";

/** Title prefix of an epic container Issue. */
export const EPIC_TITLE_PREFIX = "epic:";

/**
 * The tooling-owned label that selects the Roadmap view (#1806, spec §3.4).
 * Written by `pnpm issue:create`, audited by `pnpm backlog:triage` — never set
 * by hand.
 */
export const ROADMAP_LABEL = "roadmap";

/** Title prefix of a release-gate Issue. */
export const RELEASE_GATE_TITLE_PREFIX = "gate:";

/**
 * The standing fallback milestone (#1137) for the FALLBACK_TRACKS. A
 * product-track Issue never homes here (#3375) — it lands on a milestone of
 * its own track.
 */
export const FALLBACK_MILESTONE = "Platform ops & hardening";

/**
 * The track-label taxonomy (#1583) — the product axis every new Issue carries
 * exactly one of. `track:academy` = academy.doctor.school surfaces;
 * `track:doctor` = the doctor showcase site `apps/doctor`; `track:platform` =
 * shared packages, backend, infra (their defects included), or work serving both
 * sites;
 * `track:migration` = moving the old Doctor.School platform's doctors onto DS
 * Platform, a track that closes with the move itself (#4289);
 * `track:requests` = a request from a colleague, partner or user that the owner
 * has accepted, wherever on the platform it lands (#4809);
 * `track:dependencies` = component updates, vulnerability fixes and regular
 * version checks (#4936);
 * `track:process` = how we develop: CI speed, cloud sessions, agent instructions
 * and skills, scheduled maintenance, developer tooling (#5086).
 */
export const TRACK_LABELS = [
  "track:academy",
  "track:doctor",
  "track:platform",
  "track:migration",
  "track:requests",
  "track:dependencies",
  "track:process",
];

/**
 * Track label ↔ the Russian milestone-name prefix of that track's releases.
 * Tracks without releases of their own are deliberately absent here.
 */
export const TRACK_MILESTONE_PREFIXES = Object.freeze({
  "track:academy": "Академия",
  "track:doctor": "Витрина",
  "track:migration": "Переезд",
});

/** The tracks with no releases of their own, which may use FALLBACK_MILESTONE. */
export const FALLBACK_TRACKS = TRACK_LABELS.filter((t) => !(t in TRACK_MILESTONE_PREFIXES));

/**
 * Track label ↔ the Cyrillic release letter of that track (#3375):
 * «Академия А3 — …», «Витрина В3 — …», «Переезд П1 — …». The pre-#3375 Latin
 * `R` («Академия R1 — …») is still accepted until every milestone is renamed.
 */
export const TRACK_RELEASE_LETTERS = Object.freeze({
  "track:academy": "А",
  "track:doctor": "В",
  "track:migration": "П",
});

/** The pre-#3375 release letter, accepted after any track's prefix. */
export const LEGACY_RELEASE_LETTER = "R";

/**
 * The track of a numbered track release («Академия А1 — …», «Витрина В2 — …»,
 * or the legacy «Академия R1 — …»), else null — a dateless «· Позже» bucket, the
 * fallback milestone and anything else are not releases. Each track takes only
 * its own letter, so «Витрина А1» is not a release; a dotted point release
 * («Витрина R1.1 — …») is one. JS `\b` is ASCII-only, so the number ends at
 * whitespace, an em dash or the end of the title.
 * @param {string|null|undefined} milestoneTitle
 * @returns {string|null}
 */
export function releaseMilestoneTrack(milestoneTitle) {
  const title = str(milestoneTitle);
  for (const [track, prefix] of Object.entries(TRACK_MILESTONE_PREFIXES)) {
    const letters = `[${LEGACY_RELEASE_LETTER}${TRACK_RELEASE_LETTERS[track]}]`;
    if (new RegExp(`^${prefix}\\s+${letters}\\d+(?:\\.\\d+)*(?=\\s|—|$)`).test(title)) return track;
  }
  return null;
}

/**
 * The Latin twin a hand-typed title can carry in place of each Cyrillic letter.
 * «П» has none, so the migration track has no look-alike to catch.
 */
const LATIN_LOOKALIKES = Object.freeze({ "А": "A", "В": "B" });

/**
 * The Cyrillic letter a track-prefixed numbered title SHOULD carry when it was
 * typed with its Latin look-alike («Витрина B3 — …» → "В"), else null. Such a
 * title still reads as the track's milestone but is not a release, so
 * `roadmap:forecast` would silently drop it.
 * @param {string|null|undefined} milestoneTitle
 * @returns {string|null}
 */
export function releaseLetterLookalike(milestoneTitle) {
  const title = str(milestoneTitle);
  for (const [track, prefix] of Object.entries(TRACK_MILESTONE_PREFIXES)) {
    const cyrillic = TRACK_RELEASE_LETTERS[track];
    const latin = LATIN_LOOKALIKES[cyrillic];
    if (!latin) continue;
    if (new RegExp(`^${prefix}\\s+${latin}\\d+(?:\\.\\d+)*(?=\\s|—|$)`).test(title)) return cyrillic;
  }
  return null;
}

/**
 * Feature title prefix ↔ the track label that prefix implies.
 * `[Академия][NNN] …` is an academy feature, `[Витрина][NNN] …` a showcase one,
 * `[Переезд][NNN] …` a migration one.
 */
export const FEATURE_TITLE_TRACKS = Object.freeze({
  "[Академия]": "track:academy",
  "[Витрина]": "track:doctor",
  "[Переезд]": "track:migration",
});

/** Normalise an arbitrary value into a trimmed string (never null/undefined). */
function str(v) {
  return typeof v === "string" ? v.trim() : "";
}

/** Does the title mark an epic container (`epic: …`)? Case-insensitive. */
export function isEpicTitle(title) {
  return str(title).toLowerCase().startsWith(EPIC_TITLE_PREFIX);
}

/** Does the title mark a release gate (`gate: …`)? Case-insensitive. */
export function isReleaseGateTitle(title) {
  return str(title).toLowerCase().startsWith(RELEASE_GATE_TITLE_PREFIX);
}

/**
 * The feature title prefix (a FEATURE_TITLE_TRACKS key) this title carries, or
 * null when it is not a feature-level title.
 * @param {string} title
 * @returns {string|null}
 */
export function featureTitlePrefix(title) {
  const t = str(title);
  for (const prefix of Object.keys(FEATURE_TITLE_TRACKS)) {
    if (t.startsWith(prefix)) return prefix;
  }
  return null;
}

/**
 * The track a milestone name belongs to, from its Russian prefix («Академия …»
 * → `track:academy`, «Витрина …» → `track:doctor`). Null for the fallback
 * milestone and anything else that is not a track release.
 * @param {string|null|undefined} milestoneTitle
 * @returns {string|null}
 */
export function milestoneTrack(milestoneTitle) {
  const m = str(milestoneTitle);
  if (!m) return null;
  for (const [label, prefix] of Object.entries(TRACK_MILESTONE_PREFIXES)) {
    if (m.startsWith(prefix)) return label;
  }
  return null;
}

/**
 * Classify one Issue into the spec §7.1 taxonomy. Order matters: an epic title
 * wins over everything (an epic never carries a feature prefix), then the
 * release gate, then the EARS kind label, then the feature title prefix;
 * anything left is a platform task.
 * @param {{title?:string, labels?:string[]}} issue
 * @returns {"epic"|"release-gate"|"ears-task"|"feature"|"platform-task"}
 */
export function classifyIssueTaxonomy(issue) {
  const title = str(issue?.title);
  const labels = Array.isArray(issue?.labels) ? issue.labels : [];
  if (isEpicTitle(title)) return "epic";
  if (isReleaseGateTitle(title)) return "release-gate";
  if (labels.includes(EARS_KIND_LABEL)) return "ears-task";
  if (featureTitlePrefix(title)) return "feature";
  return "platform-task";
}

/**
 * Does this taxonomy kind own Start/Target dates on board #1? Feature-level
 * work (features + release gates) is what the roadmap view plots; EARS tasks,
 * epics and platform tasks are deliberately dateless (spec §7.1 Forecast rule).
 * @param {string} kind
 */
export function ownsBoardDates(kind) {
  return kind === "feature" || kind === "release-gate";
}

/**
 * Does this taxonomy kind carry the `roadmap` label (#1806)? The label is the
 * ONE tooling-written attribute the board's Roadmap view filters on — never a
 * milestone name, never a title pattern, never the org Type field (which has
 * drifted). Exactly the two roadmap levels own it: features and release gates.
 * Kept as its own predicate rather than an alias of `ownsBoardDates` because
 * the two answer different questions (what the view SELECTS vs what carries
 * dates) and may legitimately diverge later.
 * @param {string} kind
 */
export function ownsRoadmapLabel(kind) {
  return kind === "feature" || kind === "release-gate";
}

/**
 * @typedef {object} RoadmapRow  One open Issue, as seen from the board scan.
 * @property {number} number
 * @property {string} title
 * @property {string[]} labels
 * @property {string|null} milestone         milestone title, null when unset
 * @property {{number:number, milestone:string|null}|null} parent  sub-issue parent
 * @property {string|null} startDate         board «Start date» value (ISO), null when unset
 * @property {string|null} targetDate        board «Target date» value (ISO), null when unset
 * @property {string|null} milestoneDueOn    milestone due date (ISO date), null when the milestone is dateless
 * @property {number} subIssuesCompleted     how many child Issues are already closed
 * @property {string|null} boardStatus       board «Status» single-select value, null when unset
 */

/**
 * @typedef {object} RoadmapFinding
 * @property {number} number
 * @property {"parent-milestone"|"missing-target"|"missing-start"|"ears-no-parent"|"track-milestone"|"missing-roadmap-label"|"stray-roadmap-label"} rule
 * @property {string} message
 */

/** Human labels for the hygiene rules — one wording, both renderers. */
export const ROADMAP_RULES = Object.freeze({
  "parent-milestone": "child milestone ≠ parent milestone",
  "missing-target": "feature-level Issue on a dated milestone without a Target date",
  "missing-start": "feature-level Issue whose work has started without a Start date",
  "ears-no-parent": "`kind:ears-handler` without a parent",
  "track-milestone": "product-track label names a different track than the milestone",
  "missing-roadmap-label": "roadmap-level Issue without the `roadmap` label",
  "stray-roadmap-label": "`roadmap` label on an Issue that is not a roadmap level",
});

/**
 * Board Status values that mean «work on this Issue has started» — the spec
 * §3.2 precondition for owning a Start date.
 */
export const STARTED_BOARD_STATUSES = Object.freeze(["In Progress", "Review", "Done"]);

/**
 * The roadmap-hygiene findings for one open Issue (spec §7.1). Pure — board
 * rows in, findings out. An Issue can trip more than one rule; each is its own
 * finding so the counts per rule stay honest.
 * @param {RoadmapRow} row
 * @returns {RoadmapFinding[]}
 */
export function roadmapFindingsFor(row) {
  const findings = [];
  const number = row?.number;
  if (typeof number !== "number") return findings;
  const kind = classifyIssueTaxonomy(row);
  const milestone = str(row?.milestone) || null;
  const parent = row?.parent ?? null;
  const labels = Array.isArray(row?.labels) ? row.labels : [];

  // (a) A child's milestone must equal its parent's — EARS tasks and any other
  //     sub-issue inherit the feature's release (spec §7.1 Epic rule).
  if (parent && typeof parent.number === "number") {
    const parentMilestone = str(parent.milestone) || null;
    if (parentMilestone && milestone !== parentMilestone)
      findings.push({
        number,
        rule: "parent-milestone",
        message:
          `milestone «${milestone ?? "(unset)"}» ≠ parent #${parent.number} ` +
          `milestone «${parentMilestone}»`,
      });
  }

  // (b) Feature-level work carries the roadmap dates the Roadmap view plots —
  //     but each date has a PRECONDITION (board-design spec §3.2), and a date
  //     whose precondition has not fired is legitimately absent, not a defect.
  //     Target date is a forecast derived from the release: only a milestone
  //     that itself carries a due date can forecast one, so a feature parked on
  //     a dateless «· Позже» backlog owes nothing. Start date is «filled when
  //     the first child EARS Issue moves to In Progress»: it is owed only once
  //     work has demonstrably started — a closed child, or the Issue's own
  //     board Status past Todo.
  if (ownsBoardDates(kind)) {
    if (str(row?.milestoneDueOn) && !str(row?.targetDate))
      findings.push({
        number,
        rule: "missing-target",
        message:
          `${kind} Issue on milestone «${milestone ?? "(unset)"}» ` +
          `(due ${str(row.milestoneDueOn).slice(0, 10)}) without a Target date on board #1`,
      });

    if (!str(row?.startDate)) {
      const completed =
        typeof row?.subIssuesCompleted === "number" ? row.subIssuesCompleted : 0;
      const status = str(row?.boardStatus) || null;
      const started = completed > 0 || (status !== null && STARTED_BOARD_STATUSES.includes(status));
      if (started)
        findings.push({
          number,
          rule: "missing-start",
          message:
            `${kind} Issue with started work ` +
            `(${completed > 0 ? `${completed} closed child Issue(s)` : `Status «${status}»`}) ` +
            `without a Start date on board #1`,
        });
    }
  }

  // (c) An EARS task inherits its feature's milestone — it is meaningless
  //     without the parent that supplies it.
  if (labels.includes(EARS_KIND_LABEL) && !parent)
    findings.push({
      number,
      rule: "ears-no-parent",
      message: `\`${EARS_KIND_LABEL}\` with no parent feature Issue`,
    });

  // (d) A track label must not name the OTHER product track than its release
  //     milestone. The FALLBACK_TRACKS are deliberately exempt: spec §7.1's
  //     Platform-task row and `.claude/rules/repo-conventions.md` (Issue
  //     conventions) both say platform work takes the milestone of the release
  //     it `blocked_by`-blocks, so `track:platform` on «Академия R1 …» is the
  //     documented shape, not a defect. Only a product track (academy,
  //     doctor, migration) homed on another product track's milestone is a
  //     violation.
  const msTrack = milestoneTrack(milestone);
  if (msTrack) {
    const trackLabels = labels.filter((l) => l in TRACK_MILESTONE_PREFIXES);
    for (const label of trackLabels) {
      if (label !== msTrack)
        findings.push({
          number,
          rule: "track-milestone",
          message: `label \`${label}\` but milestone «${milestone}» belongs to \`${msTrack}\``,
        });
    }
  }

  // (e) The Roadmap view (`projects/1/views/5`) filters on the `roadmap` label
  //     and nothing else (#1806, spec §3.4) — so the label must be present on
  //     exactly the two roadmap levels and absent everywhere else. Both
  //     directions are defects: a missing label silently drops the Issue off
  //     the roadmap, a stray one plots an epic / EARS task / platform task
  //     that the view is not meant to show.
  const ownsLabel = ownsRoadmapLabel(kind);
  const hasLabel = labels.includes(ROADMAP_LABEL);
  if (ownsLabel && !hasLabel)
    findings.push({
      number,
      rule: "missing-roadmap-label",
      message:
        `${kind} Issue without the \`${ROADMAP_LABEL}\` label — it is invisible ` +
        `on the Roadmap view (spec §3.4)`,
    });
  if (!ownsLabel && hasLabel)
    findings.push({
      number,
      rule: "stray-roadmap-label",
      message:
        `\`${ROADMAP_LABEL}\` label on a ${kind} Issue — only features and ` +
        `release gates are roadmap levels (spec §7.1)`,
    });

  return findings;
}

/**
 * All findings across the open board rows, sorted by Issue number then rule.
 * @param {RoadmapRow[]} rows
 * @returns {RoadmapFinding[]}
 */
export function roadmapHygiene(rows) {
  const out = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    out.push(...roadmapFindingsFor(row));
  }
  return out.sort(
    (a, b) => a.number - b.number || a.rule.localeCompare(b.rule),
  );
}

/**
 * Render the `## Roadmap hygiene` report section. Silent (empty string) when
 * every open Issue is compliant — mirrors `formatFieldHygiene`'s convention.
 * @param {RoadmapFinding[]} findings
 * @returns {string}
 */
export function formatRoadmapHygiene(findings) {
  const list = Array.isArray(findings) ? findings : [];
  if (list.length === 0) return "";
  const out = [
    `## Roadmap hygiene (${list.length})`,
    "Open Issues deviating from the roadmap taxonomy (spec §7.1 — `2026-05-21-dsp-198-github-projects-v2-board-design.md`): milestone inheritance, feature-level roadmap dates, EARS parentage, track ↔ milestone agreement. `pnpm issue:create --parent <N>` enforces the inheritance at creation; pre-gate Issues surface here.",
  ];
  for (const f of list) out.push(`- #${f.number}: ${f.message}`);
  return out.join("\n");
}

/**
 * The findings ROLLED UP to ONE row per rule, for the FACTS-ONLY bootstrap
 * `## Warnings` block (#1700 — no recommendation prose). Bootstrap runs on every
 * SessionStart, so the per-Issue list would be a standing context tax: the four
 * counts belong here, the Issue numbers belong to `pnpm backlog:triage`
 * (`formatRoadmapHygiene`). Silent when the board is clean.
 * @param {RoadmapFinding[]} findings
 * @returns {Array<{source:string, message:string}>}
 */
export function roadmapHygieneWarnings(findings) {
  const counts = roadmapRuleCounts(findings);
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([rule, n]) => ({
      source: "roadmap hygiene",
      message: `${rule}: ${ROADMAP_RULES[rule]} ×${n} — see \`pnpm backlog:triage\``,
    }));
}

/**
 * Per-rule counts, for a compact summary line / a return contract.
 * @param {RoadmapFinding[]} findings
 * @returns {Record<string, number>}
 */
export function roadmapRuleCounts(findings) {
  const counts = Object.fromEntries(
    Object.keys(ROADMAP_RULES).map((r) => [r, 0]),
  );
  for (const f of Array.isArray(findings) ? findings : []) {
    if (f?.rule in counts) counts[f.rule] += 1;
  }
  return counts;
}

/**
 * Turn one Projects v2 board-items node into a `RoadmapRow`, or null when the
 * node is not an OPEN Issue. Pure — the pagination + `gh` spawn stay in the
 * calling script, this is the shared shape adapter so triage and bootstrap read
 * the board identically.
 * @param {any} node one element of `projectV2.items.nodes`
 * @returns {RoadmapRow|null}
 */
export function parseIssueBoardNode(node) {
  const content = node?.content;
  if (content?.__typename !== "Issue") return null;
  if (typeof content.number !== "number") return null;
  if (content.state && content.state !== "OPEN") return null;
  const labels = Array.isArray(content.labels?.nodes)
    ? content.labels.nodes.map((l) => l?.name).filter((n) => typeof n === "string")
    : [];
  const parentNumber = content.parent?.number;
  const dates = boardDateValues(node);
  return {
    number: content.number,
    title: str(content.title),
    labels,
    milestone: str(content.milestone?.title) || null,
    parent:
      typeof parentNumber === "number"
        ? {
            number: parentNumber,
            milestone: str(content.parent?.milestone?.title) || null,
          }
        : null,
    startDate: dates.startDate,
    targetDate: dates.targetDate,
    milestoneDueOn: str(content.milestone?.dueOn) || null,
    subIssuesCompleted:
      typeof content.subIssuesSummary?.completed === "number"
        ? content.subIssuesSummary.completed
        : 0,
    boardStatus: boardStatusValue(node),
  };
}

/** The board «Status» single-select field name. */
export const STATUS_FIELD = "Status";

/**
 * Read the board «Status» single-select value off a board item's `fieldValues`.
 * @param {any} node
 * @returns {string|null}
 */
export function boardStatusValue(node) {
  const nodes = node?.fieldValues?.nodes;
  for (const fv of Array.isArray(nodes) ? nodes : []) {
    if (fv?.field?.name !== STATUS_FIELD) continue;
    const name = typeof fv?.name === "string" ? fv.name : null;
    if (name) return name;
  }
  return null;
}

/** The board «Start date» field name. */
export const START_DATE_FIELD = "Start date";
/** The board «Target date» field name. */
export const TARGET_DATE_FIELD = "Target date";

/**
 * Read the Start/Target date field values off a board item's `fieldValues`.
 * @param {any} node
 * @returns {{startDate:string|null, targetDate:string|null}}
 */
export function boardDateValues(node) {
  const nodes = node?.fieldValues?.nodes;
  let startDate = null;
  let targetDate = null;
  for (const fv of Array.isArray(nodes) ? nodes : []) {
    const name = fv?.field?.name;
    const date = typeof fv?.date === "string" ? fv.date : null;
    if (!date) continue;
    if (name === START_DATE_FIELD) startDate = date;
    else if (name === TARGET_DATE_FIELD) targetDate = date;
  }
  return { startDate, targetDate };
}
