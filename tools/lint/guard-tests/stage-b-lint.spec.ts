import { describe, expect, it } from "vitest";

import { caseDir, ghDir, runGuard } from "./run-guard";

/**
 * Exit-code harness for `tools/lint/stage-b-lint.ts` (#692).
 *
 * The Stage-B merge guard blocks a user-facing PR from merging without a
 * recorded product-owner Stage-B GO (AGENTS.md §6). Like registry-research /
 * spec-link it reaches GitHub through `gh pr view` / `gh issue view`, stubbed
 * here via the `LINT_GH_FIXTURE_DIR` seam (lib/gh.ts): each case ships a canned
 * `gh/pr-view-<n>.json` (and, when the marker lives on a linked Issue,
 * `gh/issue-view-<n>.json`), and the run sets the Actions context
 * (`GITHUB_EVENT_NAME`, `PR_NUMBER`) so the guard's real env-resolution +
 * surface detection + marker-evidence logic all run.
 *
 * The frontmatter-heuristic cases (`*-ds-*`) additionally ship a spec tree under
 * the case dir (served through `LINT_FIXTURE_ROOT`) so the guard's
 * label→spec-folder→`surface:` resolution runs against a fixture requirements
 * file rather than the real repo.
 *
 * `red-no-marker` is the regression pin for the #691 miss: a portal render PR
 * with no Stage-B record must fail.
 */
const GUARD = "stage-b-lint.ts";

/** Standard pull_request context pointing the gh seam at a case's canned JSON. */
function prEnv(prNumber: string, ghCase: string): Record<string, string> {
  return {
    GITHUB_EVENT_NAME: "pull_request",
    PR_NUMBER: prNumber,
    LINT_GH_FIXTURE_DIR: ghDir("stage-b", ghCase),
  };
}

describe("stage-b-lint", () => {
  it("green: portal render + `Stage-B: GO` in body → exit 0", () => {
    const { code } = runGuard(GUARD, caseDir("stage-b", "green-body-go"), {
      env: prEnv("200", "green-body-go"),
    });
    expect(code).toBe(0);
  });

  it("green: admin render + `Stage-B: batched at #700` (batched-gate carve-out) → exit 0", () => {
    const { code } = runGuard(GUARD, caseDir("stage-b", "green-body-batched"), {
      env: prEnv("201", "green-body-batched"),
    });
    expect(code).toBe(0);
  });

  it("green (#699): portal render + lead-certification token (em-dash `— lead-certified`) → exit 0", () => {
    const { code } = runGuard(
      GUARD,
      caseDir("stage-b", "green-body-lead-certified"),
      { env: prEnv("211", "green-body-lead-certified") },
    );
    expect(code).toBe(0);
  });

  it("green (#699): admin render + lead-certification token (ASCII hyphen `- lead-certified`) → exit 0", () => {
    const { code } = runGuard(
      GUARD,
      caseDir("stage-b", "green-body-lead-certified-ascii"),
      { env: prEnv("212", "green-body-lead-certified-ascii") },
    );
    expect(code).toBe(0);
  });

  it("green: portal render, no body marker but a linked-Issue comment carries GO → exit 0", () => {
    const { code } = runGuard(GUARD, caseDir("stage-b", "green-comment-go"), {
      env: prEnv("202", "green-comment-go"),
    });
    expect(code).toBe(0);
  });

  it("red (#4693): a linked-Issue GO comment from an outside account (`NONE`) does not count → exit 1", () => {
    const { code, stderr } = runGuard(
      GUARD,
      caseDir("stage-b", "red-comment-go-outsider"),
      { env: prEnv("4693", "red-comment-go-outsider") },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("Stage-B");
  });

  it("red (#4693): a GO comment with no author association fails closed → exit 1", () => {
    const { code, stderr } = runGuard(
      GUARD,
      caseDir("stage-b", "red-comment-go-no-association"),
      { env: prEnv("4695", "red-comment-go-no-association") },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("Stage-B");
  });

  it("red (#691 regression): portal render + no Stage-B marker anywhere → exit 1", () => {
    const { code, stderr } = runGuard(
      GUARD,
      caseDir("stage-b", "red-no-marker"),
      { env: prEnv("203", "red-no-marker") },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("Stage-B");
  });

  it("red (#1722): doctor-storefront render + no Stage-B marker → exit 1", () => {
    const { code } = runGuard(
      GUARD,
      caseDir("stage-b", "red-doctor-no-marker"),
      {
        env: prEnv("213", "red-doctor-no-marker"),
      },
    );
    expect(code).toBe(1);
  });

  it("red (#1722): shared room-package render + no Stage-B marker → exit 1", () => {
    const { code } = runGuard(
      GUARD,
      caseDir("stage-b", "red-room-package-no-marker"),
      { env: prEnv("214", "red-room-package-no-marker") },
    );
    expect(code).toBe(1);
  });

  it("red: portal render + a placeholder marker (`Stage-B: TBD`) → exit 1", () => {
    const { code, stderr } = runGuard(
      GUARD,
      caseDir("stage-b", "red-empty-marker"),
      { env: prEnv("204", "red-empty-marker") },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("Stage-B decision");
  });

  it("skip: backend-only PR (apps/api) → exit 0", () => {
    const { code, stdout } = runGuard(
      GUARD,
      caseDir("stage-b", "skip-backend-only"),
      { env: prEnv("205", "skip-backend-only") },
    );
    expect(code).toBe(0);
    expect(stdout).toContain("rule does not apply");
  });

  it("skip: docs-only PR → exit 0", () => {
    const { code, stdout } = runGuard(
      GUARD,
      caseDir("stage-b", "skip-docs-only"),
      { env: prEnv("206", "skip-docs-only") },
    );
    expect(code).toBe(0);
    expect(stdout).toContain("rule does not apply");
  });

  it("skip: test-only change under a UI surface (spec/e2e exempt) → exit 0", () => {
    const { code, stdout } = runGuard(
      GUARD,
      caseDir("stage-b", "skip-test-only"),
      { env: prEnv("207", "skip-test-only") },
    );
    expect(code).toBe(0);
    expect(stdout).toContain("rule does not apply");
  });

  it("green (frontmatter heuristic): design-system render + user-facing spec + GO → exit 0", () => {
    const { code } = runGuard(
      GUARD,
      caseDir("stage-b", "green-ds-userfacing-spec"),
      { env: prEnv("208", "green-ds-userfacing-spec") },
    );
    expect(code).toBe(0);
  });

  it("red (frontmatter heuristic): design-system render + user-facing spec + no marker → exit 1", () => {
    const { code, stderr } = runGuard(
      GUARD,
      caseDir("stage-b", "red-ds-userfacing-no-marker"),
      { env: prEnv("209", "red-ds-userfacing-no-marker") },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("Stage-B");
  });

  it("red: design-system render cannot be waived by a backend-only feature label", () => {
    const { code, stderr } = runGuard(
      GUARD,
      caseDir("stage-b", "skip-ds-nonuserfacing-spec"),
      { env: prEnv("210", "skip-ds-nonuserfacing-spec") },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("Stage-B");
  });

  it("skip: not a pull_request event → exit 0", () => {
    const { code, stdout } = runGuard(
      GUARD,
      caseDir("stage-b", "green-body-go"),
      {
        env: {
          GITHUB_EVENT_NAME: "push",
          LINT_GH_FIXTURE_DIR: ghDir("stage-b", "green-body-go"),
        },
      },
    );
    expect(code).toBe(0);
    expect(stdout).toContain("skipping");
  });

  it("green (#2581): reviewer-certified copy-only PR + GO without a live URL → exit 0", () => {
    const { code, stdout } = runGuard(
      GUARD,
      caseDir("stage-b", "green-copy-only-no-live-url"),
      { env: prEnv("2581", "green-copy-only-no-live-url") },
    );
    expect(code).toBe(0);
    expect(stdout).toContain("copy-only");
  });

  it("red (#2581): copy-only claim the reviewer did not certify still needs the live URL → exit 1", () => {
    const { code, stderr } = runGuard(
      GUARD,
      caseDir("stage-b", "red-copy-only-uncertified"),
      { env: prEnv("2582", "red-copy-only-uncertified") },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("live URL");
  });

  describe("#2699", () => {
    const run = (
      name: string,
      pr: string,
      extra: Record<string, string> = {},
      extraArgs: string[] = [],
    ) =>
      runGuard(GUARD, caseDir("stage-b", name), {
        env: { ...prEnv(pr, name), STAGE_B_CI_PHASE: "", ...extra },
        extraArgs,
      });

    it("green: UI files + a spec / test / ui-evidence file resolve the Stage-B route from the UI files alone (show GO on a capture) → exit 0", () => {
      const { code, stdout } = run("green-route-runtime-only", "220");
      expect(code).toBe(0);
      expect(stdout).toContain("Stage-B route tier show");
    });

    it("green: lead-certified N/A, not environment-sensitive, green CI e2e on the head + captures, no slot report → exit 0", () => {
      const { code } = run("green-lead-slot-free", "221");
      expect(code).toBe(0);
    });

    it("red: lead-certified N/A whose CI e2e check failed on the head → exit 1", () => {
      const { code, stderr } = run("red-lead-slot-free-ci-failed", "222");
      expect(code).toBe(1);
      expect(stderr).toContain("playwright-axe-portal");
    });

    it("green (#4628): every leg of the admin-e2e matrix succeeded on the head, a same-prefix non-leg check is ignored → exit 0", () => {
      const { code, stdout } = run("green-lead-slot-free-admin-legs", "4628");
      expect(code).toBe(0);
      expect(stdout).toContain("admin-e2e (journeys) success");
    });

    it("red (#4628): one failed leg of the admin-e2e matrix refuses the lead-certified N/A → exit 1", () => {
      const { code, stderr } = run(
        "red-lead-slot-free-admin-leg-failed",
        "4629",
      );
      expect(code).toBe(1);
      expect(stderr).toContain("admin-e2e (journeys) failure");
    });

    it("red: lead-certified N/A on an environment-sensitive PR still needs the live slot report → exit 1", () => {
      const { code, stderr } = run("red-lead-env-sensitive", "223");
      expect(code).toBe(1);
      expect(stderr).toContain("apps/api/src/mailer/notice-emails.ts");
    });

    it("lead-certified N/A with the CI e2e check still running: tolerated pre-CI, refused post-CI", () => {
      expect(
        run("lead-slot-free-ci-pending", "225", {}, ["--pre-ci"]).code,
      ).toBe(0);
      expect(run("lead-slot-free-ci-pending", "225").code).toBe(1);
    });

    it("red: a pre-CI phase inherited from the shell environment does not relax the post-CI pass → exit 1", () => {
      expect(
        run("lead-slot-free-ci-pending", "225", { STAGE_B_CI_PHASE: "pre-ci" })
          .code,
      ).toBe(1);
    });

    it("red: UI files + an apps/api runtime file route ask, so a show GO on a capture is refused → exit 1", () => {
      const { code, stdout, stderr } = run("red-route-runtime-api", "226");
      expect(code).toBe(1);
      expect(stdout).not.toContain("Stage-B route tier show");
      expect(stderr).toContain("live URL");
    });

    it("red: an owner quote copied verbatim from a repo instruction file is refused → exit 1", () => {
      const { code, stderr } = run("red-owner-quote-instruction", "224");
      expect(code).toBe(1);
      expect(stderr).toContain("AGENTS.md");
      expect(stderr).toContain("not an owner decision");
    });
  });

  describe("#3205: environment-sensitive change with no render surface", () => {
    it("EARS-1: an e2e execution-control change with no render surface requires no slot record", () => {
      const { code, stdout } = runGuard(
        GUARD,
        caseDir("stage-b", "skip-e2e-execution-control"),
        { env: prEnv("3751", "skip-e2e-execution-control") },
      );
      expect(code).toBe(0);
      expect(stdout).toContain("rule does not apply");
    });
    it("red: env-sensitive runtime file, no UI file, no Stage-check record → exit 1", () => {
      const { code, stderr } = runGuard(
        GUARD,
        caseDir("stage-b", "red-env-sensitive-no-check"),
        { env: prEnv("3205", "red-env-sensitive-no-check") },
      );
      expect(code).toBe(1);
      expect(stderr).toContain("tools/staging/idp.mjs");
      expect(stderr).toContain("Stage-check");
    });

    it("green: env-sensitive runtime file + a body Stage-check PASS pinned to the head → exit 0", () => {
      const { code, stdout } = runGuard(
        GUARD,
        caseDir("stage-b", "green-env-sensitive-check"),
        { env: prEnv("3206", "green-env-sensitive-check") },
      );
      expect(code).toBe(0);
      expect(stdout).toContain("slot pr-3206");
    });

    it("red: an auth source file / a mailer file with no Stage-check record → exit 1", () => {
      for (const [name, pr, path] of [
        [
          "red-auth-source-no-check",
          "3208",
          "apps/api/src/auth/session/refresh.service.ts",
        ],
        ["red-mailer-no-check", "3209", "apps/api/src/mailer/transport.ts"],
      ]) {
        const { code, stderr } = runGuard(GUARD, caseDir("stage-b", name), {
          env: prEnv(pr, name),
        });
        expect(code, name).toBe(1);
        expect(stderr, name).toContain(path);
      }
    });

    it("skip: infra docs, an IdP bootstrap doc, terraform and an env template → exit 0 unchanged", () => {
      const { code, stdout } = runGuard(
        GUARD,
        caseDir("stage-b", "skip-infra-docs-templates"),
        { env: prEnv("3210", "skip-infra-docs-templates") },
      );
      expect(code).toBe(0);
      expect(stdout).toContain("rule does not apply");
    });

    it("green: a comment quoting the record template neither counts nor poisons the set → exit 0", () => {
      const { code, stdout } = runGuard(
        GUARD,
        caseDir("stage-b", "green-auth-source-check-template-quote"),
        { env: prEnv("3212", "green-auth-source-check-template-quote") },
      );
      expect(code).toBe(0);
      expect(stdout).toContain("slot pr-3212");
    });

    it("red: a later FAIL whose text carries an <https://…> link beats the earlier PASS → exit 1", () => {
      const { code, stderr } = runGuard(
        GUARD,
        caseDir("stage-b", "red-check-later-fail-link"),
        { env: prEnv("3213", "red-check-later-fail-link") },
      );
      expect(code).toBe(1);
      expect(stderr).toContain("FAIL");
    });

    it("red (#4693): a Stage-check PASS comment from an outside account does not count → exit 1", () => {
      const { code, stderr } = runGuard(
        GUARD,
        caseDir("stage-b", "red-env-sensitive-check-comment-outsider"),
        { env: prEnv("4697", "red-env-sensitive-check-comment-outsider") },
      );
      expect(code).toBe(1);
      expect(stderr).toContain("Stage-check");
    });

    it("green: the Stage-check PASS may live in a PR comment → exit 0", () => {
      const { code } = runGuard(
        GUARD,
        caseDir("stage-b", "green-env-sensitive-check-comment"),
        { env: prEnv("3207", "green-env-sensitive-check-comment") },
      );
      expect(code).toBe(0);
    });
  });
});
