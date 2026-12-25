// tools/gh/create-issue.test.mjs — unit checks for the PURE, side-effect-free
// helpers of create-issue.mjs (#1137 field gates + #1009 provenance gate). No
// `gh` is spawned: main() is guarded behind the direct-invocation check, so
// importing the module runs no I/O. Platform-agnostic — no drive-letter or
// path literals.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  KIND_LABELS,
  SOURCE_LABELS,
  FALLBACK_MILESTONE,
  collectLabels,
  collectSourceLabels,
  collectKindLabels,
  kindLabelError,
  TRACK_LABELS,
  collectTrackLabels,
  trackLabelError,
  sourceLabelError,
  hasMilestone,
  milestoneError,
  deriveType,
  hasTypeFlag,
  ensureTypeFlag,
  hasAssignee,
  ensureAssigneeFlag,
  partitionArgs,
  titleValue,
  milestoneValue,
  epicMilestoneError,
  earsParentError,
  ensureRoadmapLabel,
  roadmapLabelError,
  milestoneConflictError,
  buildSubIssueLinkArgs,
  bodyText,
  reuseFieldError,
  storefrontsFieldError,
  storefrontsSpecError,
  productTrackMilestoneError,
} from "./create-issue.mjs";
import { EARS_KIND_LABEL, ROADMAP_LABEL } from "./lib/roadmap-taxonomy.mjs";

// ── collectLabels: every flag form + comma lists ────────────────────────────
test("collectLabels handles --label, --label=, -l, and comma lists", () => {
  assert.deepEqual(collectLabels(["--label", "tooling"]), ["tooling"]);
  assert.deepEqual(collectLabels(["--label=tooling"]), ["tooling"]);
  assert.deepEqual(collectLabels(["-l", "bug"]), ["bug"]);
  assert.deepEqual(collectLabels(["--label", "a,b , c"]), ["a", "b", "c"]);
  assert.deepEqual(
    collectLabels(["--label", "source:agent", "--label=tooling", "-l", "feature:003-x"]),
    ["source:agent", "tooling", "feature:003-x"],
  );
  assert.deepEqual(collectLabels([]), []);
  assert.deepEqual(collectLabels(undefined), []);
  // A dangling --label with no value is ignored, not a crash.
  assert.deepEqual(collectLabels(["--label"]), []);
});

// ── source labels (#1009 regression) ────────────────────────────────────────
test("collectSourceLabels filters to source:* only", () => {
  assert.deepEqual(
    collectSourceLabels(["--label", "source:agent", "--label", "tooling"]),
    ["source:agent"],
  );
  assert.deepEqual(collectSourceLabels(["--label", "tooling"]), []);
});

test("sourceLabelError enforces exactly one known source label", () => {
  assert.match(sourceLabelError(["--label", "tooling"]), /exactly ONE/);
  assert.equal(
    sourceLabelError(["--label", "source:agent", "--label", "tooling"]),
    null,
  );
  assert.match(
    sourceLabelError(["--label", "source:agent", "--label", "source:spec"]),
    /exactly ONE source:\* label is allowed/,
  );
  assert.match(
    sourceLabelError(["--label", "source:bogus"]),
    /unknown source label/,
  );
  for (const s of SOURCE_LABELS) {
    assert.equal(sourceLabelError(["--label", s]), null);
  }
});

// ── kind labels (#1137) ─────────────────────────────────────────────────────
test("collectKindLabels ignores non-kind labels across all flag forms", () => {
  assert.deepEqual(
    collectKindLabels([
      "--label",
      "source:agent",
      "--label=tooling",
      "-l",
      "feature:003-x",
      "--label",
      "agent-ready",
    ]),
    ["tooling"],
  );
  assert.deepEqual(collectKindLabels(["--label", "bug,source:owner"]), ["bug"]);
});

test("kindLabelError requires exactly one kind label", () => {
  assert.match(kindLabelError(["--label", "source:agent"]), /exactly ONE kind label/);
  assert.match(kindLabelError([]), /exactly ONE kind label/);
  assert.match(
    kindLabelError(["--label", "bug", "--label", "chore"]),
    /exactly ONE kind label is allowed/,
  );
  for (const k of KIND_LABELS) {
    assert.equal(kindLabelError(["--label", k]), null);
  }
  // Extra non-kind labels alongside exactly one kind are fine.
  assert.equal(
    kindLabelError(["--label", "tooling", "--label", "source:agent", "--label", "agent-ready"]),
    null,
  );
});

// ── track label (#1583) ─────────────────────────────────────────────────────
test("collectTrackLabels picks only track:* values", () => {
  assert.deepEqual(
    collectTrackLabels(["--label", "docs,track:doctor", "--label", "source:agent"]),
    ["track:doctor"],
  );
  assert.deepEqual(collectTrackLabels(["--label", "docs"]), []);
});

test("trackLabelError requires exactly one known track label", () => {
  assert.match(trackLabelError([]), /exactly ONE track label/);
  assert.match(trackLabelError(["--label", "docs"]), /exactly ONE track label/);
  assert.match(
    trackLabelError(["--label", "track:academy", "--label", "track:doctor"]),
    /exactly ONE track:\* label is allowed/,
  );
  assert.match(trackLabelError(["--label", "track:showcase"]), /unknown track label/);
  for (const t of TRACK_LABELS) {
    assert.equal(trackLabelError(["--label", t]), null);
  }
  // Extra non-track labels alongside exactly one track are fine.
  assert.equal(
    trackLabelError(["--label", "track:platform", "--label", "docs", "--label", "source:agent"]),
    null,
  );
});

// ── cross-front reuse field (#1821) ─────────────────────────────────────────
test("bodyText reads --body, --body=, and -b inline forms", () => {
  assert.equal(bodyText(["--body", "hello"]), "hello");
  assert.equal(bodyText(["--body=hello"]), "hello");
  assert.equal(bodyText(["-b", "hello"]), "hello");
  assert.equal(bodyText([]), "");
  // A --body-file that does not exist resolves to "" rather than throwing.
  assert.equal(bodyText(["--body-file", "no-such-file-1821.md"]), "");
});

test("reuseFieldError requires a Reuse: line on every track, track:platform included", () => {
  for (const track of TRACK_LABELS) {
    const args = ["--label", track, "--title", "[Витрина][019] events feed"];
    assert.match(reuseFieldError(args, "## Context\n\nno reuse answer here\n"), /Reuse: canon:/);
    // Each sanctioned form satisfies it, bold or plain, list-marked or not.
    assert.equal(
      reuseFieldError(args, "Reuse: canon: packages/design-system/src/blocks/event-list.tsx\n"),
      null,
    );
    assert.equal(
      reuseFieldError(args, "**Reuse:** extract-from: apps/portal/app/webinars/room (#1722)\n"),
      null,
    );
    assert.equal(reuseFieldError(args, "- Reuse: new: nothing shared covers this yet\n"), null);
    // A field with no value, or an unknown verb, is not an answer.
    assert.match(reuseFieldError(args, "Reuse:\n"), /Reuse: canon:/);
    assert.match(reuseFieldError(args, "Reuse: canon:\n"), /Reuse: canon:/);
    assert.match(reuseFieldError(args, "Reuse: maybe: something\n"), /Reuse: canon:/);
  }
});

test("reuseFieldError help names the block level for canon: (#3616)", () => {
  const args = ["--label", "track:doctor", "--title", "[017] EARS-9: home events preview"];
  assert.match(reuseFieldError(args, "no field"), /existing block .* canon: names that block/);
});

test("reuseFieldError refuses a track:platform Issue without Reuse: and exempts epic containers", () => {
  const platform = ["--label", "track:platform", "--title", "[Platform] shared feed core"];
  assert.match(reuseFieldError(platform, "no field"), /Reuse: canon:/);
  assert.equal(reuseFieldError(platform, "Reuse: new: deploy tooling, no shared capability\n"), null);
  // No track label at all is trackLabelError's refusal, not this gate's.
  assert.equal(reuseFieldError(["--title", "x"], "no field"), null);
  assert.equal(
    reuseFieldError(["--label", "track:doctor", "--title", "epic: doctor storefront"], "no field"),
    null,
  );
});

// ── storefronts (#3604) ─────────────────────────────────────────────────────
test("storefrontsFieldError requires a Storefronts: line on every track", () => {
  for (const track of TRACK_LABELS) {
    const args = ["--label", track, "--title", "[Витрина][019] events feed"];
    assert.match(
      storefrontsFieldError(args, "Reuse: new: x\n"),
      /Storefronts: both/,
    );
    // Each sanctioned form satisfies it, bold or plain, list-marked or not.
    assert.equal(storefrontsFieldError(args, "Storefronts: both\n"), null);
    assert.equal(storefrontsFieldError(args, "**Storefronts:** both\n"), null);
    assert.equal(
      storefrontsFieldError(
        args,
        "- **Storefronts:** academy-only: projects are Academy entities (ADR-0016 §8)\n",
      ),
      null,
    );
    assert.equal(
      storefrontsFieldError(
        args,
        "Storefronts: doctor-only: the Academy side is #1799\n",
      ),
      null,
    );
    assert.equal(
      storefrontsFieldError(args, "Storefronts: none: CI guard, no page\n"),
      null,
    );
    // A field with no value, an unknown form, or a single-host value without a reason is not an answer.
    assert.match(
      storefrontsFieldError(args, "Storefronts:\n"),
      /Storefronts: both/,
    );
    assert.match(
      storefrontsFieldError(args, "Storefronts: portal\n"),
      /Storefronts: both/,
    );
    assert.match(
      storefrontsFieldError(args, "Storefronts: doctor-only\n"),
      /Storefronts: both/,
    );
    assert.match(
      storefrontsFieldError(args, "Storefronts: doctor-only:\n"),
      /Storefronts: both/,
    );
    assert.match(
      storefrontsFieldError(args, "Storefronts: none: <reason>\n"),
      /Storefronts: both/,
    );
    assert.match(
      storefrontsFieldError(args, "Storefronts: academy-only: tbd\n"),
      /Storefronts: both/,
    );
  }
});

test("storefrontsFieldError points at the spec field and exempts epics and untracked calls", () => {
  const args = ["--label", "track:academy", "--title", "[Академия][013] home"];
  assert.match(storefrontsFieldError(args, "no field"), /storefronts:/);
  assert.match(storefrontsFieldError(args, "no field"), /requirements/);
  assert.equal(storefrontsFieldError(["--title", "x"], "no field"), null);
  assert.equal(
    storefrontsFieldError(
      ["--label", "track:doctor", "--title", "epic: doctor storefront"],
      "no field",
    ),
    null,
  );
});

// ── storefronts <-> spec consistency (#3610) ────────────────────────────────
// A throwaway spec tree under the OS temp dir: 401 both (requirements), 402
// academy-only (requirements), 403 doctor-only (product PRD only), 404 none,
// 405 broken (no valid value). Removed after the suite.
const specTrees = [];
after(() => {
  for (const root of specTrees) rmSync(root, { recursive: true, force: true });
});
function specTree() {
  const root = mkdtempSync(join(tmpdir(), "storefronts-"));
  specTrees.push(root);
  const put = (folder, file, fm) => {
    mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(
      join(root, folder, file),
      ["---", "title: x", ...fm, "---", "", "# x", ""].join("\n"),
    );
  };
  const reason = 'storefronts_reason: "x"';
  put("401-a", "401-requirements-en.md", [
    "surface: user-facing",
    "storefronts: both",
  ]);
  put("402-b", "402-requirements.md", [
    "surface: user-facing",
    "storefronts: academy-only",
    reason,
  ]);
  put("403-c", "403-product.md", [
    "surface: user-facing",
    "storefronts: doctor-only",
    reason,
  ]);
  put("404-d", "404-requirements.md", [
    "surface: user-facing",
    "storefronts: none",
    reason,
  ]);
  put("405-e", "405-requirements.md", [
    "surface: user-facing",
    "storefronts: portal",
  ]);
  return root;
}

test("storefrontsSpecError refuses an Issue that widens or crosses its spec's storefronts", () => {
  const featuresDir = specTree();
  const run = (feature, line) =>
    storefrontsSpecError(
      [
        "--label",
        "track:academy",
        "--label",
        `feature:${feature}`,
        "--title",
        "[x] EARS-1: y",
      ],
      ["Reuse: new: x", line, ""].join("\n"),
      { featuresDir },
    );
  // spec none -> only none
  assert.match(run("404-d", "Storefronts: both"), /storefronts: none/);
  assert.match(
    run("404-d", "Storefronts: academy-only: one host #12"),
    /storefronts: none/,
  );
  assert.equal(run("404-d", "Storefronts: none: admin screen"), null);
  // spec single-host -> never the other host; wider (`both`, a shared fix) is fine
  assert.match(
    run("402-b", "Storefronts: doctor-only: x"),
    /names the other storefront only/,
  );
  assert.equal(run("402-b", "Storefronts: both"), null);
  assert.equal(
    run("402-b", "Storefronts: academy-only: the Academy catalog"),
    null,
  );
  assert.equal(run("402-b", "Storefronts: none: admin half"), null);
  // product-PRD-only folder is read when no requirements exist
  assert.match(
    run("403-c", "Storefronts: academy-only: x"),
    /403-c\/403-product\.md/,
  );
  // spec both -> a single-host Issue names its sibling
  assert.match(
    run("401-a", "Storefronts: academy-only: the Academy half"),
    /sibling Issue/,
  );
  assert.equal(
    run("401-a", "Storefronts: academy-only: the doctor half is #3611"),
    null,
  );
  assert.equal(run("401-a", "Storefronts: both"), null);
});

test("storefrontsSpecError adds no refusal without a spec, a valid spec value or a parseable line", () => {
  const featuresDir = specTree();
  const run = (labels, line, title = "[x] y") =>
    storefrontsSpecError(
      [...labels.flatMap((l) => ["--label", l]), "--title", title],
      [line, ""].join("\n"),
      { featuresDir },
    );
  assert.equal(run(["track:academy"], "Storefronts: doctor-only: x"), null);
  assert.equal(
    run(["feature:499-missing"], "Storefronts: doctor-only: x"),
    null,
  );
  assert.equal(run(["feature:405-e"], "Storefronts: doctor-only: x"), null);
  assert.equal(run(["feature:404-d"], "no field"), null);
  assert.equal(run(["feature:404-d"], "Storefronts: both", "epic: x"), null);
});

// ── milestone (#1137) ───────────────────────────────────────────────────────
test("hasMilestone detects every flag form", () => {
  assert.equal(hasMilestone(["--milestone", "Platform ops & hardening"]), true);
  assert.equal(hasMilestone(["--milestone=Auth foundations v1"]), true);
  assert.equal(hasMilestone(["-m", "Platform ops & hardening"]), true);
  assert.equal(hasMilestone(["--label", "tooling"]), false);
  assert.equal(hasMilestone([]), false);
});

test("milestoneError names the standing fallback when absent", () => {
  const err = milestoneError(["--label", "tooling"]);
  assert.match(err, /needs a milestone/);
  assert.ok(err.includes(FALLBACK_MILESTONE));
  assert.ok(err.includes("`track:platform` / `track:requests` / `track:dependencies` / `track:process`"));
  assert.equal(milestoneError(["-m", "Platform ops & hardening"]), null);
});

// ── type derivation + auto-append (#1137) ───────────────────────────────────
test("deriveType maps kind label to org Issue Type", () => {
  assert.equal(deriveType("bug"), "Bug");
  assert.equal(deriveType("feature"), "Feature");
  assert.equal(deriveType("chore"), "Task");
  assert.equal(deriveType("refactor"), "Task");
  assert.equal(deriveType("docs"), "Task");
  assert.equal(deriveType("tooling"), "Task");
});

test("ensureTypeFlag appends the derived type only when none is passed", () => {
  assert.deepEqual(ensureTypeFlag(["--label", "bug"]), [
    "--label",
    "bug",
    "--type",
    "Bug",
  ]);
  assert.deepEqual(ensureTypeFlag(["--label", "tooling"]), [
    "--label",
    "tooling",
    "--type",
    "Task",
  ]);
  // An explicit --type is never overridden.
  assert.equal(hasTypeFlag(["--type", "Bug"]), true);
  assert.deepEqual(ensureTypeFlag(["--label", "bug", "--type", "Feature"]), [
    "--label",
    "bug",
    "--type",
    "Feature",
  ]);
  assert.deepEqual(ensureTypeFlag(["--label", "bug", "--type=Feature"]), [
    "--label",
    "bug",
    "--type=Feature",
  ]);
  // Returns a fresh array (no in-place mutation of the caller's argv).
  const argv = ["--label", "docs"];
  const out = ensureTypeFlag(argv);
  assert.notEqual(out, argv);
  assert.deepEqual(argv, ["--label", "docs"]);
});

// ── assignee default (#1137) ────────────────────────────────────────────────
test("ensureAssigneeFlag defaults to @me only when none is passed", () => {
  assert.deepEqual(ensureAssigneeFlag(["--label", "bug"]), [
    "--label",
    "bug",
    "--assignee",
    "@me",
  ]);
  assert.equal(hasAssignee(["--assignee", "someone"]), true);
  assert.equal(hasAssignee(["-a", "someone"]), true);
  assert.equal(hasAssignee(["--assignee=someone"]), true);
  assert.deepEqual(ensureAssigneeFlag(["-a", "someone"]), ["-a", "someone"]);
  assert.deepEqual(ensureAssigneeFlag(["--assignee", "x"]), ["--assignee", "x"]);
});

// ── --parent control flag + roadmap taxonomy gates (#1729) ──────────────────
test("partitionArgs consumes --parent without forwarding it to gh", () => {
  const both = partitionArgs(["--no-todo", "--parent", "42", "--title", "x"]);
  assert.equal(both.setTodo, false);
  assert.equal(both.parent, 42);
  assert.equal(both.parentError, null);
  assert.deepEqual(both.passthrough, ["--title", "x"]);
  assert.equal(partitionArgs(["--parent=42"]).parent, 42);
  assert.equal(partitionArgs(["--parent", "#42"]).parent, 42);
  // Absent → null, and the passthrough is untouched.
  const none = partitionArgs(["--title", "x", "--label", "bug"]);
  assert.equal(none.parent, null);
  assert.deepEqual(none.passthrough, ["--title", "x", "--label", "bug"]);
  assert.deepEqual(partitionArgs([]).passthrough, []);
});

test("partitionArgs reports a malformed --parent instead of silently dropping it", () => {
  for (const bad of ["abc", "0", "-3", ""]) {
    const p = partitionArgs(["--parent", bad]);
    assert.equal(p.parent, null);
    assert.match(p.parentError, /positive Issue number/);
  }
});

test("titleValue / milestoneValue read every flag form", () => {
  assert.equal(titleValue(["--title", "epic: x"]), "epic: x");
  assert.equal(titleValue(["--title=epic: x"]), "epic: x");
  assert.equal(titleValue(["-t", "epic: x"]), "epic: x");
  assert.equal(titleValue(["--label", "bug"]), "");
  assert.equal(milestoneValue(["--milestone", "R1"]), "R1");
  assert.equal(milestoneValue(["--milestone=R1"]), "R1");
  assert.equal(milestoneValue(["-m", "R1"]), "R1");
  assert.equal(milestoneValue(["--label", "bug"]), null);
});

test("milestoneError exempts an epic title and an inherited --parent", () => {
  // Epic: no milestone needed.
  assert.equal(milestoneError(["--title", "epic: academy roadmap"]), null);
  // Sub-issue: inherited from the parent.
  assert.equal(milestoneError(["--title", "[012] EARS-1: x"], { parent: 42 }), null);
  // Everything else still needs one.
  assert.match(milestoneError(["--title", "[012] EARS-1: x"]), /needs a milestone/);
});

test("epicMilestoneError rejects a milestone on an epic container", () => {
  assert.match(
    epicMilestoneError(["--title", "epic: academy roadmap", "-m", "Академия R1 — Архив записей"]),
    /must NOT carry a milestone/,
  );
  assert.equal(epicMilestoneError(["--title", "epic: academy roadmap"]), null);
  // A non-epic title with a milestone is untouched by this gate.
  assert.equal(epicMilestoneError(["--title", "[Академия][012] x", "-m", "R1"]), null);
});

test("earsParentError requires --parent for a kind:ears-handler Issue", () => {
  assert.match(
    earsParentError(["--label", EARS_KIND_LABEL, "--label", "feature"], null),
    /needs --parent/,
  );
  assert.equal(earsParentError(["--label", EARS_KIND_LABEL], 42), null);
  // A non-EARS Issue never needs a parent.
  assert.equal(earsParentError(["--label", "chore"], null), null);
});

test("milestoneConflictError fails closed on a child/parent milestone divergence", () => {
  assert.match(
    milestoneConflictError("Витрина R1 — MVP витрины", "Академия R1 — Архив записей", 42),
    /conflicts with parent #42/,
  );
  assert.equal(milestoneConflictError("R1", "R1", 42), null);
  // No milestone passed → inheritance, not a conflict.
  assert.equal(milestoneConflictError(null, "R1", 42), null);
  // Parent has none → nothing to diff against (main() dies separately).
  assert.equal(milestoneConflictError("R1", null, 42), null);
});

test("buildSubIssueLinkArgs targets the REST sub_issues endpoint with the child DB id", () => {
  assert.deepEqual(buildSubIssueLinkArgs(42, 9876543), [
    "api",
    "--method",
    "POST",
    "repos/doctor-school/ds-platform/issues/42/sub_issues",
    "-F",
    "sub_issue_id=9876543",
  ]);
});

test("roadmapLabelError rejects a hand-passed roadmap label off the roadmap levels", () => {
  // Owned levels: the label is allowed (and normally appended, not typed).
  assert.equal(
    roadmapLabelError(["--title", "[Академия][012] Archive", "--label", ROADMAP_LABEL]),
    null,
  );
  assert.equal(
    roadmapLabelError(["--title", "gate: Академия R1 — Архив", "--label", ROADMAP_LABEL]),
    null,
  );
  // Not passed at all → nothing to gate.
  assert.equal(roadmapLabelError(["--title", "epic: academy", "--label", "feature"]), null);
  // Passed on a level that does not own it → fail closed.
  for (const title of ["epic: academy", "Refactor the deploy script"]) {
    const err = roadmapLabelError(["--title", title, `--label=${ROADMAP_LABEL}`]);
    assert.match(err ?? "", /tooling-owned/);
  }
  const earsErr = roadmapLabelError([
    "--title",
    "[012] EARS-3: x",
    "-l",
    `${EARS_KIND_LABEL},${ROADMAP_LABEL}`,
  ]);
  assert.match(earsErr ?? "", /ears-task/);
});

test("ensureRoadmapLabel appends the label only on a roadmap level, never twice", () => {
  assert.deepEqual(
    ensureRoadmapLabel(["--title", "[Витрина][018] Feed", "--label", "feature"]),
    ["--title", "[Витрина][018] Feed", "--label", "feature", "--label", ROADMAP_LABEL],
  );
  assert.deepEqual(
    ensureRoadmapLabel(["--title", "gate: Витрина R1 — Лента", "--label", "chore"]),
    ["--title", "gate: Витрина R1 — Лента", "--label", "chore", "--label", ROADMAP_LABEL],
  );
  // Already present → untouched.
  const passed = ["--title", "[Академия][012] Archive", "--label", ROADMAP_LABEL];
  assert.deepEqual(ensureRoadmapLabel(passed), passed);
  // Non-roadmap levels stay bare.
  for (const args of [
    ["--title", "epic: academy", "--label", "feature"],
    ["--title", "Refactor the deploy script", "--label", "tooling"],
    ["--title", "[012] EARS-3: x", "--label", EARS_KIND_LABEL],
  ]) {
    assert.deepEqual(ensureRoadmapLabel(args), args);
  }
});

// ── product-track milestone home (#3375) ────────────────────────────────────
const OPEN_MILESTONES = [
  "Витрина R1 — MVP витрины",
  "Витрина В3 — Переезд аудитории",
  "Витрина · Позже",
  "Академия А3 — Каталоги",
  "Академия · Позже",
  FALLBACK_MILESTONE,
];
const neverListed = () => {
  throw new Error("open milestones must be listed only to word a refusal");
};

test("productTrackMilestoneError refuses the fallback for a product track", () => {
  const err = productTrackMilestoneError(
    ["--label", "track:doctor"], FALLBACK_MILESTONE, () => OPEN_MILESTONES,
  );
  assert.match(err, /track:doctor/);
  assert.ok(err.includes("«Витрина R1 — MVP витрины»"));
  assert.ok(err.includes("«Витрина В3 — Переезд аудитории»"));
  assert.ok(err.includes("«Витрина · Позже»"));
  assert.ok(!err.includes("«Академия А3 — Каталоги»"));
  const academy = productTrackMilestoneError(
    ["--label=track:academy"], FALLBACK_MILESTONE, () => OPEN_MILESTONES,
  );
  assert.ok(academy.includes("«Академия А3 — Каталоги»"));
  assert.ok(!academy.includes("Витрина"));
});

test("productTrackMilestoneError refuses the other track's milestone", () => {
  const err = productTrackMilestoneError(
    ["--label", "track:academy"], "Витрина В3 — Переезд аудитории", () => [],
  );
  assert.match(err, /\(none open\)/);
});

test("productTrackMilestoneError accepts the track's own release, old R and new letters, and «· Позже»", () => {
  for (const m of ["Витрина R1 — MVP витрины", "Витрина В3 — Переезд аудитории", "Витрина · Позже"])
    assert.equal(productTrackMilestoneError(["--label", "track:doctor"], m, neverListed), null);
  for (const m of ["Академия R1 — Архив записей", "Академия А3 — Каталоги", "Академия · Позже"])
    assert.equal(productTrackMilestoneError(["--label", "track:academy"], m, neverListed), null);
});

test("productTrackMilestoneError homes track:migration on «Переезд …» only (#4289)", () => {
  assert.equal(trackLabelError(["--label", "track:migration"]), null);
  for (const m of ["Переезд П1 — Врачи старой платформы на новой", "Переезд · Позже"])
    assert.equal(productTrackMilestoneError(["--label", "track:migration"], m, neverListed), null);
  const opened = [...OPEN_MILESTONES, "Переезд П1 — Врачи старой платформы на новой"];
  for (const m of ["Витрина В4 — Новая витрина", "Академия А3 — Каталоги", FALLBACK_MILESTONE]) {
    const err = productTrackMilestoneError(["--label", "track:migration"], m, () => opened);
    assert.match(err, /track:migration/);
    // The hint names the prefix, never a backlog milestone that may not exist.
    assert.ok(err.includes("starts with «Переезд»"));
    assert.ok(!err.includes("«Переезд · Позже»"));
    assert.ok(err.includes("«Переезд П1 — Врачи старой платформы на новой»"));
    assert.ok(!err.includes("«Витрина R1 — MVP витрины»"));
  }
  // The product tracks refuse a migration release in turn.
  assert.match(
    productTrackMilestoneError(
      ["--label", "track:doctor"], "Переезд П1 — Врачи старой платформы на новой", () => [],
    ),
    /track:doctor/,
  );
});

test("productTrackMilestoneError keeps the fallback for track:platform", () => {
  assert.equal(
    productTrackMilestoneError(["--label", "track:platform"], FALLBACK_MILESTONE, neverListed),
    null,
  );
  assert.equal(
    productTrackMilestoneError(["--label", "track:platform"], "Академия А3 — Каталоги", neverListed),
    null,
  );
  // No effective milestone (an epic) or no track label: other gates own it.
  assert.equal(productTrackMilestoneError(["--label", "track:doctor"], null, neverListed), null);
  assert.equal(productTrackMilestoneError([], FALLBACK_MILESTONE, neverListed), null);
});

test("track:dependencies accepts the fallback and still requires a single track (#4936)", () => {
  const args = ["--label", "dependencies,track:dependencies"];
  assert.equal(trackLabelError(args), null);
  assert.match(trackLabelError([...args, "--label", "track:platform"]), /exactly ONE track/);
  assert.equal(productTrackMilestoneError(args, FALLBACK_MILESTONE, neverListed), null);
});

test("track:requests has no releases: the fallback is its home (#4809)", () => {
  const requests = ["--label", "track:requests"];
  assert.equal(trackLabelError(requests), null);
  assert.match(trackLabelError([...requests, "--label", "track:doctor"]), /exactly ONE track/);
  assert.equal(productTrackMilestoneError(requests, FALLBACK_MILESTONE, neverListed), null);
});

test("track:process has no releases: the fallback is its home (#5086)", () => {
  const process = ["--label", "tooling,track:process"];
  assert.equal(trackLabelError(process), null);
  assert.match(trackLabelError([...process, "--label", "track:platform"]), /exactly ONE track/);
  assert.equal(productTrackMilestoneError(process, FALLBACK_MILESTONE, neverListed), null);
});

test("productTrackMilestoneError refuses a Latin look-alike release letter (#3375)", () => {
  const err = productTrackMilestoneError(
    ["--label", "track:doctor"], "Витрина B3 — Переезд аудитории", neverListed,
  );
  assert.match(err, /Latin/);
  assert.ok(err.includes("«В»"));
  const platform = productTrackMilestoneError(
    ["--label", "track:platform"], "Академия A3 — Каталоги", neverListed,
  );
  assert.ok(platform.includes("«А»"));
});
