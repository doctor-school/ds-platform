import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { guardSeverity } from "../guard-policy.mjs";
import { caseDir, ghDir, runGuard } from "./run-guard";

/**
 * Exit-code harness for `tools/lint/product-note-lint.ts` (Issue #654).
 *
 * The guard reads PR labels + body via `gh pr view`, driven here through the
 * `LINT_GH_FIXTURE_DIR` seam (lib/gh.ts): each case ships a canned
 * `gh/pr-view-<n>.json` and the run sets the Actions context
 * (`GITHUB_EVENT_NAME`, `PR_NUMBER`) so the guard's env-resolution + label
 * classification + note-extraction logic all run.
 */
const GUARD = "product-note-lint.ts";

/** Standard pull_request context pointing the gh seam at a case's canned JSON. */
function prEnv(prNumber: string, ghCase: string): Record<string, string> {
  return {
    GITHUB_EVENT_NAME: "pull_request",
    PR_NUMBER: prNumber,
    LINT_GH_FIXTURE_DIR: ghDir("product-note", ghCase),
  };
}

describe("product-note-lint", () => {
  it("green: feature PR with a real Product note → exit 0", () => {
    const { code } = runGuard(
      GUARD,
      caseDir("product-note", "feature-with-note"),
      {
        env: prEnv("200", "feature-with-note"),
      },
    );
    expect(code).toBe(0);
  });

  it("green: bug PR with a real Product note → exit 0", () => {
    const { code } = runGuard(GUARD, caseDir("product-note", "bug-with-note"), {
      env: prEnv("204", "bug-with-note"),
    });
    expect(code).toBe(0);
  });

  it("warn: feature PR with an empty Product note section → printed, exit 0", () => {
    const { code, stderr } = runGuard(
      GUARD,
      caseDir("product-note", "feature-no-note"),
      { env: { ...prEnv("201", "feature-no-note"), GITHUB_ACTIONS: "" } },
    );
    expect(code).toBe(0);
    expect(stderr).toContain("WARN");
    expect(stderr).toContain("no real `Product note (RU)`");
  });

  it("warn: `none` on a feature-labeled PR → an annotation in Actions, exit 0", () => {
    const { code, stdout } = runGuard(
      GUARD,
      caseDir("product-note", "feature-none"),
      { env: { ...prEnv("202", "feature-none"), GITHUB_ACTIONS: "true" } },
    );
    expect(code).toBe(0);
    expect(stdout).toContain("::warning title=product-note::");
    expect(stdout).toContain("no real `Product note (RU)`");
  });

  it("green: `none` on an internal-only (chore) PR → exit 0", () => {
    const { code, stdout } = runGuard(
      GUARD,
      caseDir("product-note", "chore-none"),
      { env: prEnv("203", "chore-none") },
    );
    expect(code).toBe(0);
    expect(stdout).toContain("internal-only");
  });

  it("green: Public note absent (older PR) → passes as none (#4679)", () => {
    const { code, stdout } = runGuard(
      GUARD,
      caseDir("product-note", "chore-none"),
      { env: prEnv("203", "chore-none") },
    );
    expect(code).toBe(0);
    expect(stdout).toContain("Public note absent (= none)");
  });

  it("green: Public note in the four-part shape with both shots in the PR (#4679)", () => {
    const { code, stdout } = runGuard(
      GUARD,
      caseDir("product-note", "public-note-valid"),
      { env: prEnv("210", "public-note-valid") },
    );
    expect(code).toBe(0);
    expect(stdout).toContain("Public note OK");
  });

  it("red: Public note names a shot missing at the head (#4679)", () => {
    const { code, stderr } = runGuard(
      GUARD,
      caseDir("product-note", "public-note-missing-shot"),
      { env: prEnv("211", "public-note-missing-shot") },
    );
    expect(code).toBe(1);
    expect(stderr).toContain(
      ".github/ui-evidence/211/public-home-webinar-before.png",
    );
  });

  it("red: Public note neither none nor the four-part shape (#4679)", () => {
    const { code, stderr } = runGuard(
      GUARD,
      caseDir("product-note", "public-note-malformed"),
      { env: prEnv("212", "public-note-malformed") },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("Сайт:");
  });

  it("skip: not a pull_request event → exit 0", () => {
    const { code, stdout } = runGuard(
      GUARD,
      caseDir("product-note", "feature-with-note"),
      { env: { GITHUB_EVENT_NAME: "push" } },
    );
    expect(code).toBe(0);
    expect(stdout).toContain("not a pull_request event");
  });
});

/**
 * #4802: a PR that changes what a storefront user sees or receives owes a full
 * Public note or `none — <reason>`. Each case writes its own canned `gh` JSON.
 */
describe("product-note-lint: a storefront change says why it has no public note (#4802)", () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  const NOTE =
    "Сайт: Витрина врача\nЗаголовок: Курсы без документа\nУ курсов без документа больше нет упоминаний сертификата.\npublic-shot: public-course-after.png";

  function run(
    section: string | null,
    files: string[],
    previous?: string,
    label = "tooling",
  ) {
    const dir = mkdtempSync(join(tmpdir(), "product-note-"));
    dirs.push(dir);
    writeFileSync(
      join(dir, "pr-view-300.json"),
      JSON.stringify({
        number: 300,
        headRefOid: "a".repeat(40),
        changedFiles: files.length,
        labels: [{ name: label }],
        body:
          "## Product note (RU)\n\nnone\n\n" +
          (section === null ? "" : `## Public note (RU)\n\n${section}\n\n`) +
          "## Linked\n\nCloses #1\n",
      }),
    );
    writeFileSync(
      join(dir, "pr-files-300.json"),
      JSON.stringify([
        files.map((filename) => ({
          filename,
          status: previous ? "renamed" : "modified",
          additions: 1,
          deletions: 1,
          ...(previous ? { previous_filename: previous } : {}),
        })),
      ]),
    );
    return runGuard(GUARD, caseDir("product-note", "chore-none"), {
      env: {
        GITHUB_EVENT_NAME: "pull_request",
        PR_NUMBER: "300",
        LINT_GH_FIXTURE_DIR: dir,
      },
    });
  }

  const PAGE = "apps/doctor/app/page.tsx";

  it.each([
    ["a bare `none`", "none"],
    ["an empty reason", "none —"],
    ["a placeholder reason", "none — <why users will not notice>"],
    ["`tbd` for a reason", "none — tbd"],
    ["no section", null],
  ])("red: %s", (_name, section) => {
    const { code, stderr } = run(section, ["tools/x.mjs", PAGE]);
    expect(code).toBe(1);
    expect(stderr).toContain(PAGE);
    expect(stderr).toContain("`none — <why");
  });

  it("green: `none — <reason>`", () => {
    const { code, stdout } = run(
      "none — внутренняя перестройка, на экране ничего не меняется",
      [PAGE],
    );
    expect(code).toBe(0);
    expect(stdout).toContain("внутренняя перестройка");
  });

  it("green: a full note", () => {
    const { code } = run(NOTE, [
      PAGE,
      ".github/ui-evidence/300/public-course-after.png",
    ]);
    expect(code).toBe(0);
  });

  it("4938: two after shots, each checked at the head", () => {
    const two = `${NOTE} public-course-list-after.png`;
    const first = ".github/ui-evidence/300/public-course-after.png";
    const second = ".github/ui-evidence/300/public-course-list-after.png";
    expect(run(two, [PAGE, first, second]).code).toBe(0);
    const { code, stderr } = run(two, [PAGE, first]);
    expect(code).toBe(1);
    expect(stderr).toContain(second);
  });

  it("4938 red: a note without a headline → the refusal shows the form", () => {
    const { code, stderr } = run(NOTE.replace(/Заголовок:.*\n/, ""), [
      PAGE,
      ".github/ui-evidence/300/public-course-after.png",
    ]);
    expect(code).toBe(1);
    expect(stderr).toContain("`Заголовок: <");
  });

  it("red: a missing Product note does not hide the Public-note refusal", () => {
    const { code, stderr } = run("none", [PAGE], undefined, "bug");
    expect(code).toBe(1);
    expect(stderr).toContain(PAGE);
  });

  it("red: a file moved out of a storefront counts by its old path", () => {
    expect(
      run("none", ["apps/admin/components/a.tsx"], "apps/portal/a.tsx").code,
    ).toBe(1);
  });

  it.each([
    [
      "admin-only",
      [
        "apps/admin/app/events/page.tsx",
        "packages/learning/src/admin/course-composition.tsx",
      ],
    ],
    ["API-internal", ["apps/api/src/events/events.service.ts"]],
    [
      "test",
      ["apps/doctor/e2e/feed.spec.ts", "apps/portal/components/a.test.tsx"],
    ],
    ["docs", ["apps/docs/content/product/a.md", "apps/doctor/README.md"]],
    [
      "bot (versions and dependencies)",
      [
        ".changeset/a.md",
        "apps/doctor/CHANGELOG.md",
        "apps/doctor/package.json",
        "packages/design-system/package.json",
        "pnpm-lock.yaml",
      ],
    ],
  ])("green: %s PR with a bare `none` or no section", (_name, files) => {
    expect(run("none", files).code).toBe(0);
    expect(run(null, files).code).toBe(0);
  });
});

describe("product-note wiring (#4802)", () => {
  const workflow = (name: string) =>
    readFileSync(
      new URL(`../../../.github/workflows/${name}`, import.meta.url),
      "utf8",
    );

  it("is one BLOCK step of the workflow a body edit re-runs, reading the event's body", () => {
    expect(guardSeverity("product-note")).toBe("BLOCK");
    const steps = workflow("pr-body-guards.yml").split("- name: ");
    const own = steps.filter((s) => /run: pnpm lint:product-note\s/.test(s));
    expect(own).toHaveLength(1);
    expect(own[0]).toMatch(/^product-note \(BLOCK\)/);
    expect(own[0]).toContain("if: always()");
    expect(own[0]).toContain("PR_BODY:");
    expect(own[0]).not.toContain("continue-on-error");
    expect(workflow("ci.yml")).not.toMatch(/run: pnpm lint:product-note\s/);
  });
});

/**
 * 051 EARS-10: a source file that a changed record of the functional map cites is
 * in the repository. The diff is real: each case is a small git repository.
 */
describe("product-note-lint: the source files of the functional map", () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  const CONTENT = "packages/capabilities/content/events.json";
  const record = (id: string, code: string[], answer = "Да.") => ({
    id,
    answer,
    source: { rules: [], code },
  });

  /** `null` in `head` deletes the file. */
  function run(
    base: Record<string, unknown>,
    head: Record<string, unknown>,
    diffBase = "main",
  ) {
    const root = mkdtempSync(join(tmpdir(), "capability-map-"));
    dirs.push(root);
    // A hook of the outer repository must not redirect these commands to it.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
    );
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
        { cwd: root, env, stdio: "ignore" },
      );
    const commit = (files: Record<string, unknown>) => {
      for (const [path, content] of Object.entries(files)) {
        if (content === null) {
          rmSync(join(root, path));
          continue;
        }
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), JSON.stringify(content));
      }
      git("add", "-A");
      git("commit", "--no-verify", "-m", "x");
    };
    git("init", "-b", "main");
    commit(base);
    git("checkout", "-b", "pr");
    commit(head);
    return runGuard(GUARD, root, {
      env: { ...prEnv("203", "chore-none"), LINT_DIFF_BASE: diffBase },
    });
  }

  it("051 EARS-10: red — an added record cites a file that is not there", () => {
    const { code, stderr } = run(
      { [CONTENT]: [record("old", ["a.ts"])], "a.ts": 1 },
      { [CONTENT]: [record("old", ["a.ts"]), record("new", ["gone.ts"])] },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("new");
    expect(stderr).toContain("gone.ts");
  });

  it("051 EARS-10: red — a changed record still cites a lost file", () => {
    const { code, stderr } = run(
      { [CONTENT]: [record("old", ["gone.ts"])] },
      { [CONTENT]: [record("old", ["gone.ts"], "Нет.")] },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("gone.ts");
  });

  it("051 EARS-10: green — a record the pull request leaves alone is not its business", () => {
    const { code } = run(
      { [CONTENT]: [record("old", ["gone.ts"])], "a.ts": 1 },
      { [CONTENT]: [record("old", ["gone.ts"]), record("new", ["a.ts"])] },
    );
    expect(code).toBe(0);
  });

  it("051 EARS-10: green — no record changed, a topic file removed", () => {
    expect(
      run({ [CONTENT]: [record("old", ["gone.ts"])], "a.ts": 1 }, { "a.ts": 2 })
        .code,
    ).toBe(0);
    expect(
      run(
        { [CONTENT]: [record("old", ["gone.ts"])], "a.ts": 1 },
        { [CONTENT]: null },
      ).code,
    ).toBe(0);
  });

  it("051 EARS-10: red — the changes cannot be read", () => {
    const { code, stderr } = run(
      { [CONTENT]: [record("old", ["a.ts"])], "a.ts": 1 },
      { "a.ts": 2 },
      "no-such-branch",
    );
    expect(code).toBe(1);
    expect(stderr).toContain("no-such-branch");
  });
});
