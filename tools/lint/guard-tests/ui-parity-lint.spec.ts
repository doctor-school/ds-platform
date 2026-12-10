import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  type ApprovedSourceManifest,
  bodyEvidenceVerdict,
  canvasCoEdits,
  certifiedNaVerdict,
  latestModeAComparisonVerdict,
  latestModeAReview,
} from "../ui-parity-lint";
import { caseDir, ghDir, runGuard } from "./run-guard";

const canvasFile = "design-source/ds-foundation.dc.html";
const authCanvas = "design-source/auth.dc.html";
const freshCanvas = "design-source/fresh.dc.html";
/** #2221: a stamped canvas whose tokens restamp rides with tokens.css. */
const stampedCanvas = "design-source/stamped.dc.html";
const tokensFile = "packages/design-system/src/styles/tokens.css";
const stamped = (block: string, body = "<p>body</p>") =>
  `<style>a{}/* ds-states:begin */${block}/* ds-states:end */</style>
${body}
`;
/** The #2338 shape: one shared-package UI file edited next to its own canvas. */
const authUiFile = "packages/auth-flow/src/ui/brand-panel.tsx";
/**
 * A real throwaway git repo (#2164 → #2389). `origin/main` (a remote-tracking
 * ref) carries the vendored canvases; a PR-head branch EDITS them (a new state,
 * the #2338 sub-copy line) and adds a canvas main has never seen; the checkout
 * the guard runs from is a third branch that deleted the canvases from disk.
 * The canvas reference is read from the BASE ref object — never from the PR
 * head (a PR cannot be its own reference) and never from the local tree.
 */
let canvasRepo = "";
let canvasGhDir = "";
const tmpDirs: string[] = [];

function git(repo: string, args: string[]): string {
  const result = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  if (result.status !== 0)
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}
function commit(repo: string, message: string, paths: string[]): void {
  git(repo, ["add", "--", ...paths]);
  git(repo, [
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-q",
    "-m",
    message,
  ]);
}
const webFile = "apps/admin/app/events/[id]/page.tsx";
const approvedFile = "apps/admin/components/recordings-panel.tsx";
const mobileFile = "apps/mobile/src/screens/home.tsx";
const relationshipSource = "feature-012-relationship-editors-v1";
const relationshipState = "taxonomy-relationship-authoring";
const relationshipPaths = [
  "apps/admin/components/event-experts-panel.tsx",
  "apps/admin/components/event-projects-panel.tsx",
  "apps/admin/components/event-directions-panel.tsx",
  "apps/admin/components/project-experts-panel.tsx",
  "apps/admin/components/project-partners-panel.tsx",
  "apps/admin/components/relationship-endpoint-picker.tsx",
];
const adminListSource = "admin-list-block-tier-v1";
const adminListState = "admin-list-search-and-server-combobox";
const adminListPaths = [
  "apps/admin/app/experts/page.tsx",
  "apps/admin/app/partners/page.tsx",
  "apps/admin/app/projects/page.tsx",
  "apps/admin/components/admin-data-list.tsx",
  "apps/admin/components/admin-list-shell.tsx",
  "apps/admin/components/expert-form.tsx",
  ...relationshipPaths,
  "apps/admin/messages/ru.json",
];
const hiddenRelabelSource = "event-hidden-state-relabel-v1";
const hiddenRelabelState = "hidden-state-relabel";
const hiddenRelabelPaths = [
  "apps/admin/components/lifecycle-actions.tsx",
  "apps/admin/messages/ru.json",
  "apps/portal/app/account/events/page.tsx",
  "apps/portal/app/webinars/[slug]/(event-page)/page.tsx",
  "apps/portal/app/webinars/[slug]/room/page.tsx",
  "apps/portal/messages/ru.json",
];
const legacyBarSource = "legacy-broadcast-lifecycle-bar-v1";
const legacyBarState = "legacy-lifecycle-bar";
const legacyBarPaths = [
  "apps/admin/app/events/[id]/page.tsx",
  "apps/admin/components/lifecycle-actions.tsx",
  "apps/admin/components/state-badge.tsx",
  "apps/admin/messages/ru.json",
];
const legacyCreateToggleSource = "legacy-broadcast-create-toggle-v1";
const legacyCreateToggleState = "legacy-create-toggle";
const legacyCreateTogglePaths = [
  "apps/admin/components/event-form.tsx",
  "apps/admin/components/recording-source-fields.tsx",
  "apps/admin/components/recordings-panel.tsx",
  "apps/admin/app/events/create/page.tsx",
  "apps/admin/app/events/[id]/page.tsx",
  "apps/admin/messages/ru.json",
];
const baseApprovedManifest = JSON.parse(
  readFileSync(new URL("../ui-approved-sources.json", import.meta.url), "utf8"),
) as ApprovedSourceManifest;
const approvedManifest: ApprovedSourceManifest = {
  version: 1,
  sources: {
    "admin-refine-compositions-v1": {
      evidenceProfiles: ["responsive-web"],
      surfacePaths: [approvedFile],
      states: ["recordings-tab"],
      approvalProvenance: [
        "https://github.com/doctor-school/ds-platform/issues/1337#issuecomment-5315895726",
      ],
    },
    "mixed-approved-v1": {
      evidenceProfiles: ["native-mobile", "responsive-web"],
      surfacePaths: [webFile, mobileFile],
      states: ["shared-approved-composition"],
      approvalProvenance: [
        "https://github.com/doctor-school/ds-platform/issues/1282#issuecomment-5314581672",
      ],
    },
  },
};
const webEvidence = `
ui-evidence-profile: responsive-web
ui-render-desktop-light: https://example.test/desktop-light.png
ui-render-desktop-dark: https://example.test/desktop-dark.png
ui-render-mobile-light: https://example.test/mobile-light.png
ui-render-mobile-dark: https://example.test/mobile-dark.png
ui-interactions: https://example.test/interactions.png — hover, active and focus-visible driven
`;
const nativeEvidence = `
ui-evidence-profile: native-mobile
ui-render-phone-light: https://example.test/phone-light.png
ui-render-phone-dark: https://example.test/phone-dark.png
ui-render-tablet-light: https://example.test/tablet-light.png
ui-render-tablet-dark: https://example.test/tablet-dark.png
ui-interactions: https://example.test/interactions.png — pressed, focus and disabled states driven
`;
const canvasBody = `
ui-source-kind: canvas
ui-source: ${canvasFile}
ui-source-state: mode=past
${webEvidence}`;
const approvedBody = `
ui-source-kind: approved-non-canvas
ui-source: admin-refine-compositions-v1
ui-source-state: recordings-tab
${webEvidence}`;
const relationshipBody = `
ui-source-kind: approved-non-canvas
ui-source: ${relationshipSource}
ui-source-state: ${relationshipState}
${webEvidence}`;
const hiddenRelabelBody = `
ui-source-kind: approved-non-canvas
ui-source: ${hiddenRelabelSource}
ui-source-state: ${hiddenRelabelState}
${webEvidence}`;
const legacyBarBody = `
ui-source-kind: approved-non-canvas
ui-source: ${legacyBarSource}
ui-source-state: ${legacyBarState}
${webEvidence}`;
const legacyCreateToggleBody = `
ui-source-kind: approved-non-canvas
ui-source: ${legacyCreateToggleSource}
ui-source-state: ${legacyCreateToggleState}
${webEvidence}`;
const adminListBody = `
ui-source-kind: approved-non-canvas
ui-source: ${adminListSource}
ui-source-state: ${adminListState}
${webEvidence}`;
const mixedApprovedBody = `
ui-source-kind: approved-non-canvas
ui-source: mixed-approved-v1
ui-source-state: shared-approved-composition
ui-evidence-profile: native-mobile, responsive-web
${webEvidence.replace("ui-evidence-profile: responsive-web\n", "")}
${nativeEvidence.replace("ui-evidence-profile: native-mobile\n", "")}`;

const pullRequest = (number: number, body: string, files: string[]) =>
  JSON.stringify({
    number,
    headRefOid: "0000000000000000000000000000000000002389",
    body,
    files: files.map((path) => ({ path })),
    reviews: [],
  });
const authBody = `
ui-source-kind: canvas
ui-source: ${authCanvas}
ui-source-state: host=academy
${webEvidence}`;

beforeAll(() => {
  canvasRepo = mkdtempSync(join(tmpdir(), "ui-parity-canvas-"));
  canvasGhDir = mkdtempSync(join(tmpdir(), "ui-parity-gh-"));
  tmpDirs.push(canvasRepo, canvasGhDir);
  git(canvasRepo, ["init", "-q", "-b", "trunk"]);
  mkdirSync(join(canvasRepo, "design-source"), { recursive: true });
  writeFileSync(
    join(canvasRepo, canvasFile),
    "<script>const state = { mode: 'past' };</script>\n",
    "utf8",
  );
  writeFileSync(
    join(canvasRepo, authCanvas),
    "<script>const props = { host: 'academy' };</script>\n",
    "utf8",
  );
  writeFileSync(join(canvasRepo, stampedCanvas), stamped("x{}"), "utf8");
  commit(canvasRepo, "base: vendored canvases", [
    canvasFile,
    authCanvas,
    stampedCanvas,
  ]);
  git(canvasRepo, ["update-ref", "refs/remotes/origin/main", "HEAD"]);

  // A second base branch, so the GITHUB_BASE_REF selection is observable.
  git(canvasRepo, ["checkout", "-q", "-b", "release"]);
  writeFileSync(
    join(canvasRepo, canvasFile),
    "<script>const state = { mode: 'release' };</script>\n",
    "utf8",
  );
  commit(canvasRepo, "release canvas", [canvasFile]);
  git(canvasRepo, ["update-ref", "refs/remotes/origin/release", "HEAD"]);

  // The PR head: edits both canvases in place and adds one main lacks.
  git(canvasRepo, ["checkout", "-q", "-b", "pr-head", "trunk"]);
  writeFileSync(
    join(canvasRepo, canvasFile),
    "<script>const state = { mode: 'future' };</script>\n",
    "utf8",
  );
  writeFileSync(
    join(canvasRepo, authCanvas),
    "<script>const props = { host: 'academy' };</script>\n<p>Эфиры, программы и сертификация от практикующих экспертов — в одном пространстве.</p>\n",
    "utf8",
  );
  writeFileSync(
    join(canvasRepo, freshCanvas),
    "<script>const state = { mode: 'fresh' };</script>\n",
    "utf8",
  );
  commit(canvasRepo, "pr head: edit + add canvases", [
    canvasFile,
    authCanvas,
    freshCanvas,
  ]);

  // #2221 heads: a tokens restamp (block-only delta) and a body edit.
  const stampedHead = (branch: string, text: string): string => {
    git(canvasRepo, ["checkout", "-q", "-b", branch, "trunk"]);
    writeFileSync(join(canvasRepo, stampedCanvas), text, "utf8");
    commit(canvasRepo, branch, [stampedCanvas]);
    return git(canvasRepo, ["rev-parse", "HEAD"]);
  };
  const restampOid = stampedHead("tokens-restamp", stamped("y{}"));
  const bodyEditOid = stampedHead(
    "tokens-body-edit",
    stamped("y{}", "<p>new copy</p>"),
  );

  // The checkout the guard runs from has no canvas on disk at all.
  git(canvasRepo, ["checkout", "-q", "-b", "stale", "trunk"]);
  git(canvasRepo, ["rm", "-q", "-r", "design-source"]);
  git(canvasRepo, [
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-q",
    "-m",
    "stale checkout",
  ]);

  const fixtures: Record<number, string> = {
    // green: the cited canvas exists on origin/main only (not on disk).
    2164: pullRequest(2164, canvasBody, [webFile]),
    // red: a canvas the PR head adds is not a reference until it lands.
    2390: pullRequest(
      2390,
      canvasBody
        .replace("ds-foundation.dc.html", "fresh.dc.html")
        .replace("mode=past", "mode=fresh"),
      [webFile],
    ),
    // red AC4: the #2338 shape — a string added to the vendored canvas in the
    // same PR as the shared-package UI that renders it.
    2338: pullRequest(2338, authBody, [authCanvas, authUiFile]),
    // red: the co-edit is blocked even when the body cites another source.
    2339: pullRequest(2339, approvedBody, [authCanvas, approvedFile]),
    // green #2221: tokens.css + its generated block-only canvas restamp.
    2221: JSON.stringify({
      ...JSON.parse(pullRequest(2221, canvasBody, [stampedCanvas, tokensFile])),
      headRefOid: restampOid,
    }),
    // red #2221: tokens.css + a canvas edited outside the block.
    2222: JSON.stringify({
      ...JSON.parse(pullRequest(2222, canvasBody, [stampedCanvas, tokensFile])),
      headRefOid: bodyEditOid,
    }),
    // green: a vendoring PR (canvas + manifest only) is not a UI PR.
    2340: pullRequest(2340, "vendoring pass", [
      authCanvas,
      "design-source/manifest.json",
    ]),
  };
  for (const [number, json] of Object.entries(fixtures))
    writeFileSync(join(canvasGhDir, `pr-view-${number}.json`), json, "utf8");
});

afterAll(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

const verdict = (
  body: string,
  paths = [approvedFile],
  manifest = approvedManifest,
) => bodyEvidenceVerdict(body, canvasRepo, paths, manifest);
const runCanvasGuard = (prNumber: number) =>
  runGuard("ui-parity-lint.ts", canvasRepo, {
    env: {
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_BASE_REF: "main",
      PR_NUMBER: String(prNumber),
      LINT_GH_FIXTURE_DIR: canvasGhDir,
    },
  });

describe("ui-parity body evidence", () => {
  it("red: #1625 inspected wording is not evidence", () => {
    expect(verdict("desktop/mobile x light/dark inspected").ok).toBe(false);
  });

  it("red: #2389 a canvas absent on the base ref fails — not vendored on main yet", () => {
    const missing = verdict(
      canvasBody.replace("ds-foundation.dc.html", "absent.dc.html"),
    );
    expect(missing.ok).toBe(false);
    expect(missing.missing.join("; ")).toContain(
      "canvas not vendored on main yet — land the vendoring PR first",
    );
  });

  it("red: #2389 a canvas only the PR head adds is not a reference until it lands", () => {
    const fresh = verdict(
      canvasBody
        .replace("ds-foundation.dc.html", "fresh.dc.html")
        .replace("mode=past", "mode=fresh"),
    );
    expect(fresh.ok).toBe(false);
    expect(fresh.missing.join("; ")).toContain("not vendored on main yet");
  });

  it("red: #2389 a state only the PR head's canvas edit declares fails — the base blob is the reference", () => {
    expect(verdict(canvasBody.replace("mode=past", "mode=future")).ok).toBe(
      false,
    );
  });

  it("green: #2389 the base-ref canvas passes from a checkout where the file is absent on disk", () => {
    expect(verdict(canvasBody).ok).toBe(true);
  });

  it("green: #2389 a stale local origin/main is refreshed before the canvas read (a vendoring PR that just landed)", () => {
    const upstream = mkdtempSync(join(tmpdir(), "ui-parity-upstream-"));
    const clone = mkdtempSync(join(tmpdir(), "ui-parity-clone-"));
    tmpDirs.push(upstream, clone);
    git(upstream, ["init", "-q", "-b", "main"]);
    mkdirSync(join(upstream, "design-source"), { recursive: true });
    writeFileSync(
      join(upstream, canvasFile),
      "<script>const state = { mode: 'past' };</script>\n",
      "utf8",
    );
    commit(upstream, "vendored", [canvasFile]);
    git(clone, ["clone", "-q", upstream, "."]);
    // The vendoring PR lands upstream AFTER the local clone last fetched.
    writeFileSync(
      join(upstream, canvasFile),
      "<script>const state = { mode: 'landed' };</script>\n",
      "utf8",
    );
    commit(upstream, "re-vendored", [canvasFile]);
    const previous = process.env.GITHUB_BASE_REF;
    delete process.env.GITHUB_BASE_REF;
    try {
      expect(
        bodyEvidenceVerdict(
          canvasBody.replace("mode=past", "mode=landed"),
          clone,
          [approvedFile],
          approvedManifest,
        ).ok,
      ).toBe(true);
    } finally {
      if (previous !== undefined) process.env.GITHUB_BASE_REF = previous;
    }
  });

  it("green: #2389 the base ref follows GITHUB_BASE_REF (same rule as the approved-sources manifest)", () => {
    const previous = process.env.GITHUB_BASE_REF;
    process.env.GITHUB_BASE_REF = "release";
    try {
      expect(verdict(canvasBody.replace("mode=past", "mode=release")).ok).toBe(
        true,
      );
      expect(verdict(canvasBody).ok).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.GITHUB_BASE_REF;
      else process.env.GITHUB_BASE_REF = previous;
    }
  });

  it("green: exact owner-comment base-approved manifest source passes", () => {
    expect(verdict(approvedBody).ok).toBe(true);
  });

  it("green: exact Feature 012 relationship paths and composition state pass", () => {
    expect(
      verdict(relationshipBody, relationshipPaths, baseApprovedManifest).ok,
    ).toBe(true);
  });

  it("green: Feature 012 approval provenance excludes its own implementation Issue", () => {
    expect(
      baseApprovedManifest.sources[relationshipSource].approvalProvenance,
    ).not.toContain(
      "https://github.com/doctor-school/ds-platform/issues/1610#issuecomment-5468254896",
    );
  });

  it.each([
    "apps/admin/app/directions/[id]/page.tsx",
    "apps/admin/app/events/[id]/page.tsx",
    "apps/admin/app/events/page.tsx",
    "apps/admin/app/experts/[id]/page.tsx",
    "apps/admin/app/partners/[id]/page.tsx",
    "apps/admin/app/projects/[id]/page.tsx",
    "apps/admin/messages/ru.json",
  ])("red: Feature 012 source no longer grants broad surface %s", (path) => {
    expect(verdict(relationshipBody, [path], baseApprovedManifest).ok).toBe(
      false,
    );
  });

  it("green: exact admin-list block-tier paths and composition state pass", () => {
    expect(
      verdict(adminListBody, adminListPaths, baseApprovedManifest).ok,
    ).toBe(true);
  });

  it("green: owner-approved hidden-state relabel scopes all six #1760 render surfaces", () => {
    expect(
      verdict(hiddenRelabelBody, hiddenRelabelPaths, baseApprovedManifest).ok,
    ).toBe(true);
    expect(
      baseApprovedManifest.sources[hiddenRelabelSource].approvalProvenance,
    ).toEqual([
      "https://github.com/doctor-school/ds-platform/issues/1748#issuecomment-5507821212",
      "https://github.com/doctor-school/ds-platform/issues/1748#issuecomment-5508078479",
      "https://github.com/doctor-school/ds-platform/issues/1748#issuecomment-5506026515",
    ]);
  });

  it("green: owner-approved legacy broadcast lifecycle bar scopes all four #1741 render surfaces", () => {
    expect(
      verdict(legacyBarBody, legacyBarPaths, baseApprovedManifest).ok,
    ).toBe(true);
    expect(
      baseApprovedManifest.sources[legacyBarSource].approvalProvenance,
    ).toEqual([
      "https://github.com/doctor-school/ds-platform/issues/1741#issuecomment-5506003649",
      "https://github.com/doctor-school/ds-platform/issues/1748#issuecomment-5507821212",
    ]);
  });

  it("green: owner-approved legacy broadcast create toggle scopes all six #1741 slice-3 render surfaces", () => {
    expect(
      verdict(
        legacyCreateToggleBody,
        legacyCreateTogglePaths,
        baseApprovedManifest,
      ).ok,
    ).toBe(true);
    expect(
      baseApprovedManifest.sources[legacyCreateToggleSource].approvalProvenance,
    ).toEqual([
      "https://github.com/doctor-school/ds-platform/issues/1741#issuecomment-5522845629",
    ]);
  });

  it("green: admin-list block-tier provenance is the owner Stage-A pick, not its consumer Issue", () => {
    expect(
      baseApprovedManifest.sources[adminListSource].approvalProvenance,
    ).toEqual([
      "https://github.com/doctor-school/ds-platform/issues/1578#issuecomment-5435209906",
    ]);
  });

  it.each([
    "apps/admin/app/directions/page.tsx",
    "apps/admin/components/direction-form.tsx",
  ])("red: admin-list block-tier source does not grant %s", (path) => {
    expect(
      verdict(adminListBody, [...adminListPaths, path], baseApprovedManifest)
        .ok,
    ).toBe(false);
  });

  it("red: undeclared admin-list state fails closed", () => {
    expect(
      verdict(
        adminListBody.replace(adminListState, "admin-list-read-only"),
        adminListPaths,
        baseApprovedManifest,
      ).ok,
    ).toBe(false);
  });

  it("red: nearby Feature 012 path and undeclared relationship state fail closed", () => {
    expect(
      verdict(
        relationshipBody,
        [...relationshipPaths, "apps/admin/components/direction-form.tsx"],
        baseApprovedManifest,
      ).ok,
    ).toBe(false);
    expect(
      verdict(
        relationshipBody.replace(relationshipState, "relationship-read-only"),
        relationshipPaths,
        baseApprovedManifest,
      ).ok,
    ).toBe(false);
  });

  it("red: nonexistent or self-added/unapproved manifest ids fail", () => {
    expect(
      verdict(
        approvedBody.replace("admin-refine-compositions-v1", "not-approved"),
      ).ok,
    ).toBe(false);
    const selfAdded = structuredClone(approvedManifest);
    selfAdded.sources["self-added"] =
      selfAdded.sources["admin-refine-compositions-v1"];
    expect(
      verdict(
        approvedBody.replace("admin-refine-compositions-v1", "self-added"),
        [approvedFile],
        approvedManifest,
      ).ok,
    ).toBe(false);
  });

  it("red: approved source scope mismatch and undeclared state fail", () => {
    expect(
      verdict(approvedBody, ["apps/portal/app/webinars/page.tsx"]).ok,
    ).toBe(false);
    expect(
      verdict(
        approvedBody.replace("recordings-tab", "recordings-panel/unknown"),
      ).ok,
    ).toBe(false);
  });

  it.each([
    "apps/admin/app/events/[id]/page.tsx",
    "apps/admin/components/lifecycle-actions.tsx",
    "apps/admin/messages/ru.json",
  ])(
    "red: unrelated multipurpose file %s cannot claim the recordings source",
    (path) => {
      expect(verdict(approvedBody, [path]).ok).toBe(false);
    },
  );

  it.each([
    "https://github.com/doctor-school/ds-platform/issues/1282",
    "https://github.com/doctor-school/ds-platform/pull/1614",
    "https://github.com/doctor-school/ds-platform/pull/1575#issuecomment-5434237585",
  ])(
    "red: manifest provenance %s is not an exact owner decision comment",
    (url) => {
      const invalid = structuredClone(approvedManifest);
      invalid.sources["admin-refine-compositions-v1"].approvalProvenance = [
        url,
      ];
      expect(verdict(approvedBody, [approvedFile], invalid).ok).toBe(false);
    },
  );

  it("green: approved non-canvas source can require mixed evidence profiles", () => {
    expect(verdict(mixedApprovedBody, [webFile, mobileFile]).ok).toBe(true);
  });

  it("red: approved-source profiles require exact missing/extra coverage", () => {
    const missing = structuredClone(approvedManifest);
    missing.sources["mixed-approved-v1"].evidenceProfiles = ["responsive-web"];
    const extra = structuredClone(approvedManifest);
    extra.sources["admin-refine-compositions-v1"].evidenceProfiles = [
      "native-mobile",
      "responsive-web",
    ];
    expect(verdict(mixedApprovedBody, [webFile, mobileFile], missing).ok).toBe(
      false,
    );
    expect(verdict(approvedBody, [approvedFile], extra).ok).toBe(false);
  });

  it("red: responsive-web requires four distinct desktop/mobile x theme links", () => {
    expect(
      verdict(canvasBody.replace(/ui-render-mobile-dark:.*\n/, "")).ok,
    ).toBe(false);
    expect(
      verdict(canvasBody.replace("mobile-dark.png", "mobile-light.png")).ok,
    ).toBe(false);
  });

  it("green: native-mobile requires phone/tablet x theme rather than desktop", () => {
    const native = canvasBody.replace(webEvidence, nativeEvidence);
    expect(verdict(native, [mobileFile]).ok).toBe(true);
    expect(verdict(canvasBody, [mobileFile]).ok).toBe(false);
  });

  it("red: mixed web/native changes require both declared profiles and both 2x2 sets", () => {
    expect(verdict(canvasBody, [webFile, mobileFile]).ok).toBe(false);
    const mixed = canvasBody
      .replace(
        webEvidence,
        `${webEvidence}${nativeEvidence.replace("ui-evidence-profile: native-mobile\n", "")}`,
      )
      .replace(
        "ui-evidence-profile: responsive-web",
        "ui-evidence-profile: native-mobile, responsive-web",
      );
    expect(verdict(mixed, [webFile, mobileFile]).ok).toBe(true);
  });

  it("red: interaction evidence needs an artifact or reasoned N/A", () => {
    expect(
      verdict(
        canvasBody.replace(/ui-interactions:.*\n/, "ui-interactions: N/A\n"),
      ).ok,
    ).toBe(false);
  });
});

describe("ui-parity Mode (a) comparison", () => {
  const review = (body: string, submittedAt: string) => ({
    body,
    submittedAt,
    authorAssociation: "MEMBER",
  });
  const completeReview = (
    sourceBody: string,
    artifacts = "desktop-light, desktop-dark, mobile-light, mobile-dark, interactions",
  ) => `## Mode (a) Review — PR #1625

ui-source-kind: ${sourceBody.match(/ui-source-kind:\s*(.*)/)?.[1]}
ui-source: ${sourceBody.match(/ui-source:\s*(.*)/)?.[1]}
ui-source-state: ${sourceBody.match(/ui-source-state:\s*(.*)/)?.[1]}
ui-evidence-profile: ${sourceBody.match(/ui-evidence-profile:\s*(.*)/)?.[1]}
ui-artifacts-compared: ${artifacts}
ui-source-applicability: this approved source applies to the touched admin surface and operator workflow purpose
ui-comparison-result: MATCH — element-by-element geometry, values, presentation, and driven states match

VERDICT: APPROVE`;

  it("red: latest review must bind source, state, profile and purpose fit", () => {
    expect(latestModeAComparisonVerdict([], canvasBody).ok).toBe(false);
    const missingProfile = completeReview(canvasBody).replace(
      /ui-evidence-profile:.*\n/,
      "",
    );
    expect(
      latestModeAComparisonVerdict(
        [review(missingProfile, "2026-08-30T02:00:00Z")],
        canvasBody,
      ).ok,
    ).toBe(false);
  });

  it("green: web and native reviews compare their profile-specific artifacts", () => {
    expect(
      latestModeAComparisonVerdict(
        [review(completeReview(canvasBody), "2026-08-30T02:00:00Z")],
        canvasBody,
      ).ok,
    ).toBe(true);
    const native = canvasBody.replace(webEvidence, nativeEvidence);
    const nativeReview = completeReview(
      native,
      "phone-light, phone-dark, tablet-light, tablet-dark, interactions",
    );
    expect(
      latestModeAComparisonVerdict(
        [review(nativeReview, "2026-08-30T02:00:00Z")],
        native,
      ).ok,
    ).toBe(true);
  });
});

describe("ui-parity counts only a member's Mode (a) review (#4680)", () => {
  const HEAD = "d".repeat(40);
  const naBody =
    "ui-parity: N/A (no render delta) — adds meta: { version } to an existing mutation call; no JSX touched";
  const certifying = (authorAssociation?: string) => ({
    body: "## Mode (a) Review — PR #4680\n\nrender-delta: none\n\nVERDICT: APPROVE",
    submittedAt: "2026-12-10T10:00:00Z",
    commit: { oid: HEAD },
    ...(authorAssociation ? { authorAssociation } : {}),
  });

  it("red: an outside account's review certifies nothing, even when it is the newest", () => {
    expect(certifiedNaVerdict(naBody, [certifying("NONE")], HEAD).ok).toBe(
      false,
    );
    expect(
      certifiedNaVerdict(naBody, [certifying("CONTRIBUTOR")], HEAD).ok,
    ).toBe(false);
    const memberRefusal = {
      ...certifying("MEMBER"),
      body: "## Mode (a) Review — PR #4680\n\nVERDICT: REQUEST_CHANGES",
      submittedAt: "2026-12-10T09:00:00Z",
    };
    expect(
      latestModeAReview([memberRefusal, certifying("NONE")])?.body,
    ).toContain("REQUEST_CHANGES");
  });

  it("red: a review without an author association fails closed", () => {
    expect(certifiedNaVerdict(naBody, [certifying()], HEAD).ok).toBe(false);
    expect(latestModeAReview([certifying()])).toBeNull();
  });

  it("green: an owner's, member's or collaborator's review counts", () => {
    for (const association of ["OWNER", "MEMBER", "COLLABORATOR"])
      expect(
        certifiedNaVerdict(naBody, [certifying(association)], HEAD).ok,
      ).toBe(true);
  });
});

describe("ui-parity reviewer-certified N/A (#1708)", () => {
  const HEAD = "b475af8c1d2e3f405162738495a6b7c8d9e0f1a2";
  const OLD = "0000000000000000000000000000000000000001";
  const naBody =
    "ui-parity: N/A (no render delta) — adds meta: { version } to an existing mutation call; no JSX touched";
  const certifying = (oid = HEAD, delta = "render-delta: none") => [
    {
      body: `## Mode (a) Review — PR #1708\n\n${delta}\n\nVERDICT: APPROVE`,
      submittedAt: "2026-09-01T10:00:00Z",
      commit: { oid },
      authorAssociation: "MEMBER",
    },
  ];

  it("green: certified N/A passes when the head-pinned latest review says render-delta: none", () => {
    const verdict = certifiedNaVerdict(naBody, certifying(), HEAD);
    expect(verdict).toMatchObject({ claimed: true, ok: true });
  });

  it("red: author-asserted N/A without the reviewer certification line fails", () => {
    expect(
      certifiedNaVerdict(naBody, certifying(HEAD, "VERDICT-note: fine"), HEAD)
        .ok,
    ).toBe(false);
    expect(certifiedNaVerdict(naBody, [], HEAD).ok).toBe(false);
  });

  it("red: a certification pinned to a stale head does not survive rework", () => {
    expect(certifiedNaVerdict(naBody, certifying(OLD), HEAD).ok).toBe(false);
    expect(certifiedNaVerdict(naBody, certifying(HEAD), "").ok).toBe(false);
  });

  it("red: the marker needs the exact wording and a stated reason", () => {
    expect(certifiedNaVerdict("ui-parity: N/A", certifying(), HEAD).ok).toBe(
      false,
    );
    expect(
      certifiedNaVerdict(
        "ui-parity: N/A (no render delta) — trivial",
        certifying(),
        HEAD,
      ).ok,
    ).toBe(false);
  });

  it("no claim: an absent or non-N/A marker leaves the full evidence rule in force", () => {
    expect(certifiedNaVerdict(canvasBody, certifying(), HEAD).claimed).toBe(
      false,
    );
  });

  it("green fixture: the guard exits 0 on a certified N/A PR", () => {
    const { code, stdout } = runGuard(
      "ui-parity-lint.ts",
      caseDir("ui-parity", "green-1708-certified-na"),
      {
        env: {
          GITHUB_EVENT_NAME: "pull_request",
          PR_NUMBER: "1708",
          LINT_GH_FIXTURE_DIR: ghDir("ui-parity", "green-1708-certified-na"),
        },
      },
    );
    expect(code).toBe(0);
    expect(stdout).toContain("N/A certified");
  });

  it("red fixture: the same body without the reviewer line fails the BLOCK guard", () => {
    const { code, stderr } = runGuard(
      "ui-parity-lint.ts",
      caseDir("ui-parity", "red-1708-uncertified-na"),
      {
        env: {
          GITHUB_EVENT_NAME: "pull_request",
          PR_NUMBER: "1708",
          LINT_GH_FIXTURE_DIR: ghDir("ui-parity", "red-1708-uncertified-na"),
        },
      },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("without reviewer certification");
  });
});

describe("ui-parity reviewer-certified copy-only (#2581)", () => {
  const HEAD = "c".repeat(40);
  const copyBody =
    "ui-parity: N/A (copy-only) — take-back confirmation strings reworded; no layout or behaviour touched";
  const review = (delta: string, oid = HEAD) => [
    {
      body: `## Mode (a) Review — PR #2581\n\n${delta}\n\nVERDICT: APPROVE`,
      submittedAt: "2026-10-05T10:00:00Z",
      commit: { oid },
      authorAssociation: "MEMBER",
    },
  ];

  it("green: a head-pinned `render-delta: copy-only` certifies the copy-only route", () => {
    expect(
      certifiedNaVerdict(copyBody, review("render-delta: copy-only"), HEAD),
    ).toMatchObject({ claimed: true, ok: true, route: "copy-only" });
  });

  it("red: an uncertified copy-only claim fails", () => {
    expect(certifiedNaVerdict(copyBody, [], HEAD).ok).toBe(false);
    expect(
      certifiedNaVerdict(copyBody, review("VERDICT-note: fine"), HEAD).ok,
    ).toBe(false);
    expect(
      certifiedNaVerdict(
        copyBody,
        review("render-delta: copy-only", "0".repeat(40)),
        HEAD,
      ).ok,
    ).toBe(false);
  });

  it("red: the reviewer must certify the claimed route, not another render-delta", () => {
    for (const delta of [
      "render-delta: none",
      "render-delta: layout",
      "render-delta: copy-only and spacing",
    ])
      expect(certifiedNaVerdict(copyBody, review(delta), HEAD).ok).toBe(false);
    expect(
      certifiedNaVerdict(
        "ui-parity: N/A (no render delta) — adds meta: { version } to a mutation call",
        review("render-delta: copy-only"),
        HEAD,
      ).ok,
    ).toBe(false);
  });

  it("green fixture: the guard exits 0 on a certified copy-only PR", () => {
    const { code, stdout } = runGuard(
      "ui-parity-lint.ts",
      caseDir("ui-parity", "green-2581-copy-only"),
      {
        env: {
          GITHUB_EVENT_NAME: "pull_request",
          PR_NUMBER: "2581",
          LINT_GH_FIXTURE_DIR: ghDir("ui-parity", "green-2581-copy-only"),
        },
      },
    );
    expect(code).toBe(0);
    expect(stdout).toContain("(copy-only)");
  });

  it("red fixture: a copy-only claim certified only as `render-delta: none` fails", () => {
    const { code, stderr } = runGuard(
      "ui-parity-lint.ts",
      caseDir("ui-parity", "red-2581-copy-only-certified-none"),
      {
        env: {
          GITHUB_EVENT_NAME: "pull_request",
          PR_NUMBER: "2582",
          LINT_GH_FIXTURE_DIR: ghDir(
            "ui-parity",
            "red-2581-copy-only-certified-none",
          ),
        },
      },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("render-delta: copy-only");
  });
});

describe("ui-parity guard integration", () => {
  it("red fixture: #1625-style inspected wording fails the BLOCK guard", () => {
    const { code, stderr } = runGuard(
      "ui-parity-lint.ts",
      caseDir("ui-parity", "red-1625"),
      {
        env: {
          GITHUB_EVENT_NAME: "pull_request",
          PR_NUMBER: "1625",
          LINT_GH_FIXTURE_DIR: ghDir("ui-parity", "red-1625"),
        },
      },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("lacks approved-source parity evidence");
  });

  it("green fixture: #2164/#2389 the guard exits 0 from a checkout where the cited canvas exists only on origin/main", () => {
    const { code, stdout, stderr } = runCanvasGuard(2164);
    expect(stderr).not.toContain("not vendored on main yet");
    expect(code).toBe(0);
    expect(stdout).toContain("parity body evidence OK");
  });

  it("red fixture: #2389 a canvas the PR itself adds cannot be its own reference", () => {
    const { code, stderr } = runCanvasGuard(2390);
    expect(code).toBe(1);
    expect(stderr).toContain(
      "canvas not vendored on main yet — land the vendoring PR first",
    );
  });

  it("red fixture: #2389 AC4 — the #2338 shape (string added to the vendored canvas + auth-flow UI in one PR) fails", () => {
    const { code, stderr } = runCanvasGuard(2338);
    expect(code).toBe(1);
    expect(stderr).toContain(
      "canvas co-edit: design-source/auth.dc.html is a vendored canvas; canvas changes happen on the Design board → an Artifact read → a design-source-only vendoring PR (AGENTS.md §6, #2389). Split this PR.",
    );
  });

  it("red fixture: #2389 the co-edit fails even when the canvas is not the declared ui-source", () => {
    const { code, stderr } = runCanvasGuard(2339);
    expect(code).toBe(1);
    expect(stderr).toContain("canvas co-edit: design-source/auth.dc.html");
  });

  it("green fixture: #2221 tokens.css + a block-only canvas restamp is not a co-edit", () => {
    const { code, stdout, stderr } = runCanvasGuard(2221);
    expect(stderr).not.toContain("canvas co-edit");
    expect(code).toBe(0);
    expect(stdout).toContain("parity body evidence OK");
  });

  it("red fixture: #2221 tokens.css + a canvas body edit stays a co-edit", () => {
    const { code, stderr } = runCanvasGuard(2222);
    expect(code).toBe(1);
    expect(stderr).toContain(`canvas co-edit: ${stampedCanvas}`);
  });

  it("green fixture: #2389 a design-source-only vendoring PR is outside the UI rule", () => {
    const { code, stdout } = runCanvasGuard(2340);
    expect(code).toBe(0);
    expect(stdout).toContain("touches no render-capable UI source");
  });
});

describe("ui-parity Change-tier ship (#2584)", () => {
  const roots: string[] = [];
  afterAll(() =>
    roots.forEach((d) => rmSync(d, { recursive: true, force: true })),
  );
  function run(body: string) {
    const root = mkdtempSync(join(tmpdir(), "ui-parity-tier-"));
    roots.push(root);
    const gh = join(root, "gh");
    mkdirSync(gh);
    const files = [
      {
        path: "apps/doctor/components/hero.tsx",
        additions: 1,
        deletions: 1,
        changeType: "MODIFIED",
      },
    ];
    writeFileSync(
      join(gh, "pr-view-2584.json"),
      JSON.stringify({
        number: 2584,
        body,
        headRefOid: "d".repeat(40),
        changedFiles: files.length,
        files,
        reviews: [],
      }),
    );
    return runGuard("ui-parity-lint.ts", root, {
      env: {
        GITHUB_EVENT_NAME: "pull_request",
        PR_NUMBER: "2584",
        PR_BODY: body,
        LINT_GH_FIXTURE_DIR: gh,
      },
    });
  }

  it("ship: a verified ship PR needs no parity evidence", () => {
    const { code, stdout } = run(
      "Change-tier: ship — date substitution on the promo page",
    );
    expect(code).toBe(0);
    expect(stdout).toContain("rule does not apply (Change-tier ship)");
  });

  it("ask: the same UI change without a declaration still needs evidence", () => {
    const { code, stdout } = run("");
    expect(code).toBe(1);
    expect(stdout).not.toContain("Change-tier ship");
  });
});

describe("ui-parity canvas co-edit: generated ds-states delta (#2221)", () => {
  const B = "/* ds-states:begin */";
  const E = "/* ds-states:end */";
  const canvas = (block: string, body = "<p>body</p>") =>
    `<style>a{}${B}${block}${E}</style>\n${body}\n`;
  const reader =
    (files: Record<string, { base: string | null; head: string | null }>) =>
    (path: string) =>
      files[path] ?? { base: null, head: null };

  it("tokens.css + a canvas changed only inside the ds-states block is not a co-edit", () => {
    const read = reader({
      "design-source/auth.dc.html": {
        base: canvas("[data-btn]{transition:all .15s}"),
        head: canvas("[data-btn]{transition:all .2s}"),
      },
    });
    expect(canvasCoEdits(["design-source/auth.dc.html"], read)).toEqual([]);
  });

  it("tokens.css + a canvas body change stays a co-edit", () => {
    const read = reader({
      "design-source/auth.dc.html": {
        base: canvas("x"),
        head: canvas("y", "<p>new copy</p>"),
      },
    });
    expect(canvasCoEdits(["design-source/auth.dc.html"], read)).toEqual([
      "design-source/auth.dc.html",
    ]);
  });

  it("a new canvas (no base blob) or a canvas without markers stays a co-edit", () => {
    const read = reader({
      "design-source/new.dc.html": { base: null, head: canvas("x") },
      "design-source/plain.dc.html": { base: "<p>a</p>", head: "<p>b</p>" },
      "design-source/added-block.dc.html": {
        base: "<style>a{}</style>\n<p>body</p>\n",
        head: canvas("x"),
      },
    });
    expect(
      canvasCoEdits(
        [
          "design-source/new.dc.html",
          "design-source/plain.dc.html",
          "design-source/added-block.dc.html",
        ],
        read,
      ),
    ).toEqual([
      "design-source/new.dc.html",
      "design-source/plain.dc.html",
      "design-source/added-block.dc.html",
    ]);
  });
});
