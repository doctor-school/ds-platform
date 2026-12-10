/**
 * #4674 — a removed file is not touched UI source.
 *
 * `ui-parity`, `ui-parity-review`, `stage-b` and `registry-research` decide
 * «does this PR touch render-capable UI source» from the PR's changed-file
 * listing. A file the PR removes leaves nothing to render, so it cannot owe
 * parity renders, a Stage-B GO or a registry-research artifact (PR #4659
 * deleting `apps/academy-demo` was refused by all of them). A rename is judged
 * by its new path. The completeness check (listing count === changedFiles) and
 * change-tier still see every file.
 */
import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { headFilePaths } from "../lib/gh";
import { runGuard } from "./run-guard";

const WEB = "apps/admin/components/recordings-panel.tsx";
const MOBILE = "apps/mobile/src/screens/home.tsx";
const WEB_PAGE = "apps/admin/app/events/[id]/page.tsx";
const BODY = "Change-tier: ask — fixture\n\nCloses #4674\n";

type Row = { path: string; status: string; previousPath?: string };

const roots: string[] = [];
afterAll(() =>
  roots.forEach((root) => rmSync(root, { recursive: true, force: true })),
);

/** A gh fixture dir: pr-view-<n>.json; run-guard derives pr-files-<n>.json. */
function fixture(number: number, rows: Row[]): string {
  const root = mkdtempSync(join(tmpdir(), "removed-ui-files-"));
  roots.push(root);
  writeFileSync(
    join(root, `pr-view-${number}.json`),
    JSON.stringify({
      number,
      body: BODY,
      labels: [],
      headRefOid: "e".repeat(40),
      updatedAt: "2026-12-10T00:00:00Z",
      reviews: [],
      comments: [],
      statusCheckRollup: [],
      files: rows.map((row) => ({ additions: 0, deletions: 1, ...row })),
    }),
  );
  return root;
}

function run(guard: string, number: number, rows: Row[]) {
  const gh = fixture(number, rows);
  return runGuard(guard, gh, {
    env: {
      GITHUB_EVENT_NAME: "pull_request",
      PR_NUMBER: String(number),
      LINT_GH_FIXTURE_DIR: gh,
    },
  });
}

const deletionOnly: Row[] = [
  { path: WEB, status: "removed" },
  { path: MOBILE, status: "removed" },
  { path: WEB_PAGE, status: "removed" },
];
const deleteOneModifyOther: Row[] = [
  { path: MOBILE, status: "removed" },
  { path: WEB, status: "modified" },
];

describe("#4674 headFilePaths", () => {
  it("drops removed files, keeps a rename by its new path only", () => {
    expect(
      headFilePaths([
        { path: WEB, status: "removed" },
        { path: MOBILE, changeType: "DELETED" },
        { path: "docs/moved.md", status: "renamed", previousPath: WEB_PAGE },
        { path: "apps/admin/components/kept.tsx", status: "modified" },
        { path: "apps/admin/components/new.tsx", changeType: "ADDED" },
      ]),
    ).toEqual([
      "docs/moved.md",
      "apps/admin/components/kept.tsx",
      "apps/admin/components/new.tsx",
    ]);
  });
});

describe("#4674 a PR that only deletes UI-surface files", () => {
  it("ui-parity: rule does not apply", () => {
    const { code, stdout, stderr } = run(
      "ui-parity-lint.ts",
      4701,
      deletionOnly,
    );
    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(stdout).toContain("touches no render-capable UI source");
  });

  it("ui-parity-review: rule does not apply", () => {
    const { code, stdout } = run(
      "ui-parity-review-lint.ts",
      4702,
      deletionOnly,
    );
    expect(code).toBe(0);
    expect(stdout).toContain("touches no render-capable UI source");
  });

  it("stage-b: rule does not apply", () => {
    const { code, stdout } = run("stage-b-lint.ts", 4703, deletionOnly);
    expect(code).toBe(0);
    expect(stdout).toContain("touches no user-facing render surface");
  });

  it("registry-research: rule does not apply", () => {
    const { code, stdout } = run(
      "registry-research-lint.ts",
      4704,
      deletionOnly,
    );
    expect(code).toBe(0);
    expect(stdout).toContain("rule does not apply");
  });
});

describe("#4674 a PR deleting one UI file and modifying another", () => {
  it("ui-parity: judged on the modified file only (responsive-web, no native-mobile)", () => {
    const { code, stderr } = run(
      "ui-parity-lint.ts",
      4711,
      deleteOneModifyOther,
    );
    expect(code).toBe(1);
    expect(stderr).toContain("ui-evidence-profile exactly responsive-web;");
  });

  it("ui-parity-review: still requires evidence for the modified file", () => {
    const { code, stderr } = run(
      "ui-parity-review-lint.ts",
      4712,
      deleteOneModifyOther,
    );
    expect(code).toBe(1);
    expect(stderr).toContain("ui-evidence-profile exactly responsive-web;");
  });

  it("stage-b: still requires a Stage-B record", () => {
    const { code } = run("stage-b-lint.ts", 4713, deleteOneModifyOther);
    expect(code).toBe(1);
  });

  it("registry-research: counts the modified file only", () => {
    const { code, stdout } = run(
      "registry-research-lint.ts",
      4714,
      deleteOneModifyOther,
    );
    expect(code).toBe(1);
    expect(stdout).toContain(`touches 1 UI source file(s), e.g. ${WEB}`);
  });
});
