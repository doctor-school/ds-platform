import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import {
  assertOpenPr,
  branchWorktreeMessage,
  classifyCheckRuns,
  classifyHeadBoard,
  classifyModeAVerdict,
  classifyPublicNoteGate,
  classifyRangeDiff,
  hasMergeCommits,
  cwdGuardMessage,
  findBranchWorktree,
  isWorktreeCwd,
  latestRunsByName,
  parseModeAExempt,
  prOwnDelta,
  splitDiffByFile,
  unreviewedShowPrs,
  verifyChangeTierMergeOnGreen,
  worktreeNumber,
} from "../../gh/merge-gate.mjs";
import { computePublicNoteDigest } from "../../ci/public-note.mjs";

/**
 * merge-gate — unit cover for `tools/gh/merge-gate.mjs`'s pure seams (#836).
 *
 * The gate is the deterministic Phase-0 pre-merge command (`pnpm merge:gate <N>`,
 * invoked by `pnpm pr:preflight <N> --pre-merge`): it resolves the PR head SHA,
 * requires >0 registered check-runs for THAT SHA with every non-skipped run
 * terminal-successful, and refuses to run from a worktree cwd. The impure half
 * (gh spawns, polling) is exercised live; the classification and worktree seams
 * are unit-tested here on the established guard-test harness.
 */
describe("merge-gate classifyCheckRuns() (#836)", () => {
  it("FAILS closed on zero registered check-runs (fresh-push race)", () => {
    // Retro 29f490ed F1: a watch started ~90s after push saw ZERO runs for the
    // new head SHA and read as green. Zero runs must never classify green.
    expect(classifyCheckRuns([]).state).toBe("empty");
    expect(classifyCheckRuns(undefined).state).toBe("empty");
    expect(classifyCheckRuns(null).state).toBe("empty");
    expect(classifyCheckRuns([]).state).not.toBe("green");
  });

  it("is green only when all non-skipped runs are terminal-successful", () => {
    const runs = [
      { name: "ci / test", status: "completed", conclusion: "success" },
      { name: "ci / lint", status: "completed", conclusion: "skipped" },
    ];
    expect(classifyCheckRuns(runs).state).toBe("green");
  });

  it("classifies a completed-success run named 'submit-pending' green (structured fields, not name grep)", () => {
    // Retro 29f490ed F1: `grep 'fail|pending'` over check NAMES false-flags a job
    // named `submit-pending`. The gate reads status/conclusion fields only —
    // the name must never influence the verdict.
    const runs = [
      { name: "submit-pending", status: "completed", conclusion: "success" },
      { name: "form-error", status: "completed", conclusion: "success" },
    ];
    expect(classifyCheckRuns(runs).state).toBe("green");
  });

  it("classifies an in_progress run pending even when its name says otherwise", () => {
    const runs = [
      { name: "all-pass-success", status: "in_progress", conclusion: null },
    ];
    const verdict = classifyCheckRuns(runs);
    expect(verdict.state).toBe("pending");
    expect(verdict.pending).toContain("all-pass-success");
  });

  it("classifies queued runs pending", () => {
    const runs = [{ name: "ci / test", status: "queued", conclusion: null }];
    expect(classifyCheckRuns(runs).state).toBe("pending");
  });

  it("is red on any non-successful terminal conclusion (failure/cancelled/timed_out/neutral)", () => {
    for (const conclusion of [
      "failure",
      "cancelled",
      "timed_out",
      "action_required",
      "neutral",
      "stale",
    ]) {
      const runs = [
        { name: "ci / test", status: "completed", conclusion },
        { name: "ci / lint", status: "completed", conclusion: "success" },
      ];
      const verdict = classifyCheckRuns(runs);
      expect(verdict.state).toBe("red");
      expect(verdict.red).toContain("ci / test");
    }
  });

  it("reports red immediately even while other runs are still pending (fail-fast)", () => {
    const runs = [
      { name: "ci / test", status: "completed", conclusion: "failure" },
      { name: "ci / e2e", status: "in_progress", conclusion: null },
    ];
    expect(classifyCheckRuns(runs).state).toBe("red");
  });

  it("treats an all-skipped board with registered runs as green (non-skipped set vacuously successful)", () => {
    const runs = [
      { name: "drift", status: "completed", conclusion: "skipped" },
      { name: "glossary", status: "completed", conclusion: "skipped" },
    ];
    expect(classifyCheckRuns(runs).state).toBe("green");
  });

  it("EARS-955: is green when superseded cancelled runs have a newer same-name success (RED→GREEN)", () => {
    // GitHub keeps BOTH runs on the head SHA: a PR-body edit's concurrency group
    // cancels the in-flight body guard, a success run replaces it ~40s later.
    // The stale `cancelled` must not read as blocking (permanent false RED).
    const bodyGuards = [
      "spec-link",
      "prior-decisions",
      "registry-research",
      "spec-status-fresh",
    ];
    const runs = bodyGuards.flatMap((name) => [
      {
        name,
        status: "completed",
        conclusion: "cancelled",
        started_at: "2026-07-15T10:00:00Z",
        completed_at: "2026-07-15T10:00:15Z",
      },
      {
        name,
        status: "completed",
        conclusion: "success",
        started_at: "2026-07-15T10:00:30Z",
        completed_at: "2026-07-15T10:00:50Z",
      },
    ]);
    const verdict = classifyCheckRuns(runs);
    expect(verdict.state).toBe("green");
    expect(verdict.red).toEqual([]);
  });

  it("EARS-955.4: an in-flight re-run outranks its completed predecessor → pending, not a premature green", () => {
    // A PR-body edit re-triggers a body guard on the SAME head SHA; the fresh
    // in_progress run must win the name group so the board still reads pending
    // (head-pinning cannot catch an unchanged SHA) (#960 review).
    const runs = [
      {
        name: "spec-link",
        status: "completed",
        conclusion: "success",
        started_at: "2026-07-15T10:00:00Z",
        completed_at: "2026-07-15T10:00:15Z",
      },
      {
        name: "spec-link",
        status: "in_progress",
        conclusion: null,
        started_at: "2026-07-15T10:00:30Z",
        completed_at: null,
      },
    ];
    const verdict = classifyCheckRuns(runs);
    expect(verdict.state).toBe("pending");
    expect(verdict.pending).toEqual(["spec-link"]);
  });

  it("EARS-955.1: a cancelled run that IS the newest for its name is still red", () => {
    const runs = [
      {
        name: "spec-link",
        status: "completed",
        conclusion: "success",
        completed_at: "2026-07-15T10:00:15Z",
      },
      {
        name: "spec-link",
        status: "completed",
        conclusion: "cancelled",
        completed_at: "2026-07-15T10:00:50Z",
      },
    ];
    const verdict = classifyCheckRuns(runs);
    expect(verdict.state).toBe("red");
    expect(verdict.red).toEqual(["spec-link"]);
  });

  it("EARS-955.2: a failure run that IS the newest for its name is still red", () => {
    const runs = [
      {
        name: "ci / test",
        status: "completed",
        conclusion: "success",
        completed_at: "2026-07-15T10:00:15Z",
      },
      {
        name: "ci / test",
        status: "completed",
        conclusion: "failure",
        completed_at: "2026-07-15T10:00:50Z",
      },
    ];
    expect(classifyCheckRuns(runs).state).toBe("red");
  });

  it("EARS-955.3: mixed board — one name superseded→success, another genuinely failing → red naming only the failure", () => {
    const runs = [
      {
        name: "spec-link",
        status: "completed",
        conclusion: "cancelled",
        completed_at: "2026-07-15T10:00:15Z",
      },
      {
        name: "spec-link",
        status: "completed",
        conclusion: "success",
        completed_at: "2026-07-15T10:00:50Z",
      },
      {
        name: "ci / e2e",
        status: "completed",
        conclusion: "failure",
        completed_at: "2026-07-15T10:01:00Z",
      },
    ];
    const verdict = classifyCheckRuns(runs);
    expect(verdict.state).toBe("red");
    expect(verdict.red).toEqual(["ci / e2e"]);
  });
});

/**
 * No name-based exemption — severity lives in the exit code (#1253).
 *
 * ADR-0007 §2.6 makes WARN visible and never merge-blocking, and that is
 * delivered ENTIRELY in the workflow: every WARN guard is a
 * `continue-on-error: true` step and the batch's closing step reports to the job
 * summary and exits 0, so a run with WARN findings CONCLUDES SUCCESS and the
 * gate never sees a red to forgive.
 *
 * Which means a FAILED `guards-warn` check-run can now only mean the batch did
 * not execute — checkout/install failed, the runner died, a step's `run:` is
 * malformed, or a new WARN guard was added without `continue-on-error`. That is
 * strictly worse than a finding: to anyone reading the board, "the guards never
 * ran" is indistinguishable from "everything is clean". So it MUST block, and
 * the gate keeps its simple, total rule — any non-success terminal check-run is
 * red, no name is special.
 */
describe("merge-gate has no WARN-name exemption (#1253)", () => {
  it("EARS-1253.1: a FAILED `guards-warn` check-run BLOCKS — it can only mean the batch never ran", () => {
    const runs = [
      { name: "ci", status: "completed", conclusion: "success" },
      { name: "guards-warn", status: "completed", conclusion: "failure" },
    ];
    const verdict = classifyCheckRuns(runs);
    expect(verdict.state).toBe("red");
    expect(verdict.red).toEqual(["guards-warn"]);
  });

  it("EARS-1253.2: no check-run name is exempt — the rule is total", () => {
    for (const name of [
      "guards-warn",
      "guards-warn-v2",
      "guards-block",
      "pr-body-guards",
      "core",
      "ci",
    ]) {
      const runs = [
        { name: "changes", status: "completed", conclusion: "success" },
        { name, status: "completed", conclusion: "failure" },
      ];
      const verdict = classifyCheckRuns(runs);
      expect(verdict.state).toBe("red");
      expect(verdict.red).toEqual([name]);
    }
  });

  it("EARS-1253.3: the classifier exposes no WARN channel to reason about", () => {
    const verdict = classifyCheckRuns([
      { name: "ci", status: "completed", conclusion: "success" },
    ]);
    expect(verdict.state).toBe("green");
    expect(verdict).not.toHaveProperty("warn");
  });
});

/**
 * #3264 — the check-runs board alone is not current-attempt evidence. Fixture
 * is the observed PR #3260 sequence (head 9764aac3): CI workflow run
 * 39788068193 attempt 1 was cancelled, attempt 2 ended `startup_failure`, its
 * check-suite 107833022369 held `latest_check_runs_count: 0`, the aggregate
 * `ci` check-run 119884331256 (failure, started in attempt 1) was absent from
 * the default `filter=latest` board, and the 53 remaining check-runs were
 * attempt-1/other-workflow successes — the gate printed GREEN from them.
 */
describe("merge-gate classifyHeadBoard() — latest workflow attempt + required ci (#3264)", () => {
  const CI_SUITE = 107833022369;
  const BODY_SUITE = 107839895224;
  const ciWorkflow = (over = {}) => ({
    id: 39788068193,
    name: "CI",
    workflow_id: 279193708,
    event: "pull_request",
    run_attempt: 2,
    status: "completed",
    conclusion: "startup_failure",
    check_suite_id: CI_SUITE,
    run_started_at: "2026-10-22T14:43:21Z",
    ...over,
  });
  const bodyWorkflow = {
    id: 39790499152,
    name: "PR body guards",
    workflow_id: 312715605,
    event: "pull_request",
    run_attempt: 1,
    status: "completed",
    conclusion: "success",
    check_suite_id: BODY_SUITE,
    run_started_at: "2026-10-22T13:50:51Z",
  };
  const suites = (ciCount) => [
    { id: CI_SUITE, status: "completed", latest_check_runs_count: ciCount },
    { id: BODY_SUITE, status: "completed", latest_check_runs_count: 1 },
  ];
  // 52 attempt-1 CI job successes + 1 body guard = the 53 runs the gate saw.
  const attempt1Successes = Array.from({ length: 52 }, (_, i) => ({
    id: 119880000000 + i,
    name: `job-${i}`,
    status: "completed",
    conclusion: "success",
    started_at: "2026-10-22T13:40:00Z",
    completed_at: "2026-10-22T13:45:00Z",
    check_suite: { id: CI_SUITE },
  }));
  const bodyGuard = {
    id: 119890000000,
    name: "spec-link",
    status: "completed",
    conclusion: "success",
    started_at: "2026-10-22T13:51:00Z",
    completed_at: "2026-10-22T13:51:30Z",
    check_suite: { id: BODY_SUITE },
  };
  const ciRun = (over = {}) => ({
    id: 119884331256,
    name: "ci",
    status: "completed",
    conclusion: "success",
    started_at: "2026-10-22T14:50:00Z",
    completed_at: "2026-10-22T14:50:10Z",
    check_suite: { id: CI_SUITE },
    ...over,
  });

  it("EARS-3264.1: the observed attempt-2 startup_failure / zero-check sequence is RED, never GREEN from attempt-1 checks", () => {
    const checkRuns = [...attempt1Successes, bodyGuard];
    // The check-runs board alone reads green — the pre-fix gate's verdict.
    expect(classifyCheckRuns(checkRuns).state).toBe("green");
    const verdict = classifyHeadBoard({
      checkRuns,
      workflowRuns: [ciWorkflow(), bodyWorkflow],
      checkSuites: suites(0),
    });
    expect(verdict.state).toBe("red");
    expect(verdict.red.join(" | ")).toMatch(
      /CI run 39788068193 attempt 2: startup_failure/,
    );
    expect(verdict.red.join(" | ")).toMatch(/required check `ci`/);
  });

  it("EARS-3264.2: a completed latest attempt that registered zero check-runs is RED", () => {
    const verdict = classifyHeadBoard({
      checkRuns: [...attempt1Successes, bodyGuard, ciRun()],
      workflowRuns: [ciWorkflow({ conclusion: "failure" }), bodyWorkflow],
      checkSuites: suites(0),
    });
    expect(verdict.state).toBe("red");
    expect(verdict.red.join(" | ")).toMatch(
      /attempt 2: zero check-runs registered/,
    );
  });

  it("EARS-3264.3: a missing required `ci` is RED once every workflow attempt is terminal", () => {
    const verdict = classifyHeadBoard({
      checkRuns: [...attempt1Successes, bodyGuard],
      workflowRuns: [ciWorkflow({ conclusion: "success" }), bodyWorkflow],
      checkSuites: suites(53),
    });
    expect(verdict.state).toBe("red");
    expect(verdict.red).toEqual([
      "required check `ci` not registered on the head's latest workflow attempt",
    ]);
  });

  it("EARS-3264.4: a `ci` success from an EARLIER attempt is stale — RED, not fresh green", () => {
    const verdict = classifyHeadBoard({
      checkRuns: [
        ...attempt1Successes,
        bodyGuard,
        ciRun({ started_at: "2026-10-22T14:31:12Z" }),
      ],
      workflowRuns: [ciWorkflow({ conclusion: "success" }), bodyWorkflow],
      checkSuites: suites(53),
    });
    expect(verdict.state).toBe("red");
    expect(verdict.red.join(" | ")).toMatch(
      /`ci` check-run 119884331256 predates CI run 39788068193 attempt 2/,
    );
  });

  it("EARS-3264.5: a `ci` bound to no workflow run on the head is RED", () => {
    const verdict = classifyHeadBoard({
      checkRuns: [
        ...attempt1Successes,
        bodyGuard,
        ciRun({ check_suite: { id: 1 } }),
      ],
      workflowRuns: [ciWorkflow({ conclusion: "success" }), bodyWorkflow],
      checkSuites: suites(53),
    });
    expect(verdict.state).toBe("red");
    expect(verdict.red.join(" | ")).toMatch(/not bound to a workflow run/);
  });

  it("EARS-3264.6: a latest attempt still running is pending even when the board reads green", () => {
    const verdict = classifyHeadBoard({
      checkRuns: [
        ...attempt1Successes,
        bodyGuard,
        ciRun({ started_at: "2026-10-22T14:31:12Z" }),
      ],
      workflowRuns: [
        ciWorkflow({ status: "in_progress", conclusion: null }),
        bodyWorkflow,
      ],
      checkSuites: suites(0),
    });
    expect(verdict.state).toBe("pending");
    expect(verdict.pending.join(" | ")).toMatch(/CI run 39788068193 attempt 2/);
  });

  it("EARS-3264.7: a normal fresh success on the latest attempt is GREEN with attempt evidence", () => {
    const verdict = classifyHeadBoard({
      checkRuns: [...attempt1Successes, bodyGuard, ciRun()],
      workflowRuns: [ciWorkflow({ conclusion: "success" }), bodyWorkflow],
      checkSuites: suites(53),
    });
    expect(verdict.state).toBe("green");
    expect(verdict.red).toEqual([]);
    expect(verdict.evidence).toBe(
      "required `ci` check-run 119884331256 success on CI run 39788068193 attempt 2",
    );
  });

  it("EARS-3264.8: #955 supersession stays green — a superseded cancelled run + older superseded workflow run", () => {
    const checkRuns = [
      ...attempt1Successes,
      {
        ...bodyGuard,
        id: 1,
        conclusion: "cancelled",
        started_at: "2026-10-22T13:50:00Z",
        completed_at: "2026-10-22T13:50:10Z",
      },
      bodyGuard,
      ciRun(),
    ];
    const verdict = classifyHeadBoard({
      checkRuns,
      workflowRuns: [
        ciWorkflow({ conclusion: "success" }),
        // The body edit's concurrency group cancelled this earlier run.
        {
          ...bodyWorkflow,
          id: 39790400000,
          conclusion: "cancelled",
          run_started_at: "2026-10-22T13:49:59Z",
        },
        bodyWorkflow,
      ],
      checkSuites: suites(53),
    });
    expect(verdict.state).toBe("green");
  });

  it("EARS-3264.9: a red check-run still wins fail-fast", () => {
    const verdict = classifyHeadBoard({
      checkRuns: [
        ...attempt1Successes,
        bodyGuard,
        ciRun({ conclusion: "failure" }),
      ],
      workflowRuns: [ciWorkflow({ conclusion: "failure" }), bodyWorkflow],
      checkSuites: suites(53),
    });
    expect(verdict.state).toBe("red");
    expect(verdict.red).toContain("ci");
  });
});

describe("merge-gate latestRunsByName() (#955)", () => {
  it("keeps one run per distinct name", () => {
    const runs = [
      { name: "a", status: "completed", conclusion: "success" },
      { name: "b", status: "completed", conclusion: "success" },
    ];
    expect(latestRunsByName(runs)).toHaveLength(2);
  });

  it("keeps the newest run per name by completed_at (superseded dropped)", () => {
    const runs = [
      {
        name: "spec-link",
        conclusion: "cancelled",
        completed_at: "2026-07-15T10:00:15Z",
      },
      {
        name: "spec-link",
        conclusion: "success",
        completed_at: "2026-07-15T10:00:50Z",
      },
    ];
    const latest = latestRunsByName(runs);
    expect(latest).toHaveLength(1);
    expect(latest[0].conclusion).toBe("success");
  });

  it("tie-breaks equal completed_at by started_at", () => {
    const runs = [
      {
        name: "x",
        conclusion: "cancelled",
        started_at: "2026-07-15T10:00:00Z",
        completed_at: "2026-07-15T10:00:50Z",
      },
      {
        name: "x",
        conclusion: "success",
        started_at: "2026-07-15T10:00:30Z",
        completed_at: "2026-07-15T10:00:50Z",
      },
    ];
    expect(latestRunsByName(runs)[0].conclusion).toBe("success");
  });

  it("final tie-break: higher numeric id wins", () => {
    const runs = [
      { name: "x", conclusion: "cancelled", id: 1 },
      { name: "x", conclusion: "success", id: 2 },
    ];
    expect(latestRunsByName(runs)[0].conclusion).toBe("success");
  });

  it("a run missing timestamps sorts oldest (a timestamped run wins its name)", () => {
    const runs = [
      {
        name: "x",
        conclusion: "success",
        completed_at: "2026-07-15T10:00:50Z",
      },
      { name: "x", conclusion: "cancelled" },
    ];
    expect(latestRunsByName(runs)[0].conclusion).toBe("success");
  });

  it("ranks a non-completed run newest over its completed predecessor", () => {
    const runs = [
      {
        name: "x",
        status: "completed",
        conclusion: "success",
        completed_at: "2026-07-15T10:00:15Z",
      },
      { name: "x", status: "in_progress", conclusion: null },
    ];
    const latest = latestRunsByName(runs);
    expect(latest).toHaveLength(1);
    expect(latest[0].status).toBe("in_progress");
  });

  it("returns [] for non-array input", () => {
    expect(latestRunsByName(null)).toEqual([]);
    expect(latestRunsByName(undefined)).toEqual([]);
  });
});

describe("merge-gate assertOpenPr() (#963)", () => {
  it("accepts an OPEN PR with a head SHA", () => {
    const verdict = assertOpenPr(
      { state: "OPEN", headRefOid: "abc123" },
      "456",
    );
    expect(verdict.ok).toBe(true);
  });

  it("accepts an OPEN draft PR (a draft is still OPEN)", () => {
    // A draft PR resolves state OPEN; the gate does not read the draft flag.
    expect(
      assertOpenPr({ state: "OPEN", headRefOid: "abc123" }, "456").ok,
    ).toBe(true);
  });

  it("rejects a CLOSED PR (its check-runs are stale — silent no-op)", () => {
    const verdict = assertOpenPr(
      { state: "CLOSED", headRefOid: "deadbeef" },
      "456",
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.message).toContain("456");
    expect(verdict.message.toLowerCase()).toContain("open");
  });

  it("rejects a MERGED PR", () => {
    const verdict = assertOpenPr(
      { state: "MERGED", headRefOid: "deadbeef" },
      "456",
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.message).toContain("456");
  });

  it("rejects a missing state (issue number / unresolved) and names the arg + issue-vs-PR guidance", () => {
    const verdict = assertOpenPr({}, "963");
    expect(verdict.ok).toBe(false);
    expect(verdict.message).toContain("963");
    expect(verdict.message.toLowerCase()).toContain("issue number");
  });
});

describe("merge-gate isWorktreeCwd() (#836)", () => {
  // Paths are built with path.join from relative segments (platform-agnostic —
  // CI runs Linux, dev box is Windows); the raw two-separator strings below are
  // pure-string fixtures never resolved against the filesystem, exempt from the
  // no-absolute-literal rule (they exercise separator handling only).
  it("detects a cwd inside .claude/worktrees/<N>", () => {
    expect(isWorktreeCwd(join("repo", ".claude", "worktrees", "836"))).toBe(
      true,
    );
    expect(
      isWorktreeCwd(join("repo", ".claude", "worktrees", "836", "apps", "api")),
    ).toBe(true);
  });

  it("handles both separator styles (pure-string fixtures, never resolved)", () => {
    expect(isWorktreeCwd("repo/.claude/worktrees/836")).toBe(true);
    expect(isWorktreeCwd("repo\\.claude\\worktrees\\836")).toBe(true);
  });

  it("is false for the main tree and unrelated paths", () => {
    expect(isWorktreeCwd(join("repo"))).toBe(false);
    expect(isWorktreeCwd(join("repo", "apps", "api"))).toBe(false);
    expect(isWorktreeCwd(join("repo", ".claude", "rules"))).toBe(false);
    // the worktrees CONTAINER dir is not itself a worktree checkout
    expect(isWorktreeCwd(join("repo", ".claude", "worktrees"))).toBe(false);
  });
});

describe("merge-gate worktreeNumber() (#836)", () => {
  it("extracts the worktree slug from a worktree path", () => {
    expect(worktreeNumber(join("repo", ".claude", "worktrees", "836"))).toBe(
      "836",
    );
    expect(
      worktreeNumber(join("repo", ".claude", "worktrees", "836", "tools")),
    ).toBe("836");
  });

  it("returns null outside a worktree", () => {
    expect(worktreeNumber(join("repo", "apps"))).toBeNull();
  });
});

describe("merge-gate cwdGuardMessage() (#836)", () => {
  it("names the teardown command and the main tree in the actionable message", () => {
    const msg = cwdGuardMessage(join("repo", ".claude", "worktrees", "836"));
    expect(msg).toContain("pnpm worktree:teardown 836");
    expect(msg.toLowerCase()).toContain("main tree");
    expect(msg).toContain("--delete-branch");
  });
});

describe("merge-gate findBranchWorktree() (#836)", () => {
  // `git worktree list --porcelain` output is a pure-string fixture — parsed,
  // never resolved against the filesystem (exempt from the path-literal rule).
  const porcelain = [
    "worktree /home/dev/ds-platform",
    "HEAD 1111111111111111111111111111111111111111",
    "branch refs/heads/main",
    "",
    "worktree /home/dev/ds-platform/.claude/worktrees/836",
    "HEAD 2222222222222222222222222222222222222222",
    "branch refs/heads/tooling/836-tooling-retro-deterministic-pre-merge-gate",
    "",
  ].join("\n");

  it("returns the worktree path holding the PR branch", () => {
    expect(
      findBranchWorktree(
        porcelain,
        "tooling/836-tooling-retro-deterministic-pre-merge-gate",
      ),
    ).toBe("/home/dev/ds-platform/.claude/worktrees/836");
  });

  it("returns null when no registered worktree holds the branch", () => {
    expect(findBranchWorktree(porcelain, "feat/999-not-here")).toBeNull();
    expect(findBranchWorktree("", "main")).toBeNull();
  });

  it("does not match on branch-name substrings", () => {
    // `main` is a substring of the 836 branch slug's path line — only the exact
    // `branch refs/heads/<branch>` record may match.
    expect(findBranchWorktree(porcelain, "836")).toBeNull();
  });
});

describe("merge-gate classifyModeAVerdict() (#992)", () => {
  const HEAD = "aaaa000000000000000000000000000000000000";
  const OLD = "bbbb000000000000000000000000000000000000";
  const modeABody = (verdict: string) =>
    `## Mode (a) Review — PR #992\n\n**Author:** claude\n\n### Findings\n\n- [NIT] example\n\n### Verdict\n\nVERDICT: ${verdict}\n`;

  it("is no-verdict when no review matches the Mode-a artifact shape", () => {
    expect(classifyModeAVerdict([], HEAD).state).toBe("no-verdict");
    expect(classifyModeAVerdict(undefined, HEAD).state).toBe("no-verdict");
    expect(classifyModeAVerdict(null, HEAD).state).toBe("no-verdict");
  });

  it("ignores non-Mode-a reviews (plain comments, approvals without the header/verdict line)", () => {
    const reviews = [
      {
        body: "LGTM!",
        state: "APPROVED",
        commit_id: HEAD,
        author_association: "MEMBER",
      },
      {
        body: "VERDICT: APPROVE", // verdict line without the Mode-a header
        commit_id: HEAD,
        author_association: "MEMBER",
        submitted_at: "2026-07-16T10:00:00Z",
      },
      {
        body: "## Mode (a) Review — PR #992\nno structured verdict line here",
        commit_id: HEAD,
        author_association: "MEMBER",
        submitted_at: "2026-07-16T10:01:00Z",
      },
    ];
    expect(classifyModeAVerdict(reviews, HEAD).state).toBe("no-verdict");
  });

  it("is request-changes when the latest Mode-a verdict is REQUEST_CHANGES (even after an older APPROVE)", () => {
    const reviews = [
      {
        body: modeABody("APPROVE"),
        commit_id: HEAD,
        author_association: "MEMBER",
        submitted_at: "2026-07-16T10:00:00Z",
      },
      {
        body: modeABody("REQUEST_CHANGES"),
        commit_id: HEAD,
        author_association: "MEMBER",
        submitted_at: "2026-07-16T11:00:00Z",
      },
    ];
    expect(classifyModeAVerdict(reviews, HEAD).state).toBe("request-changes");
  });

  it("is stale-approve when the latest APPROVE's commit_id is not the current head (rework invalidates)", () => {
    const reviews = [
      {
        body: modeABody("APPROVE"),
        commit_id: OLD,
        author_association: "MEMBER",
        submitted_at: "2026-07-16T10:00:00Z",
      },
    ];
    const verdict = classifyModeAVerdict(reviews, HEAD);
    expect(verdict.state).toBe("stale-approve");
    expect(verdict.commitId).toBe(OLD);
  });

  it("is fresh-approve only for an APPROVE whose commit_id equals the head SHA", () => {
    const reviews = [
      {
        body: modeABody("APPROVE"),
        commit_id: HEAD,
        author_association: "MEMBER",
        submitted_at: "2026-07-16T10:00:00Z",
      },
    ];
    expect(classifyModeAVerdict(reviews, HEAD).state).toBe("fresh-approve");
  });

  it("a fresh re-review APPROVE supersedes an earlier REQUEST_CHANGES (latest by submitted_at wins)", () => {
    const reviews = [
      {
        body: modeABody("REQUEST_CHANGES"),
        commit_id: OLD,
        author_association: "MEMBER",
        submitted_at: "2026-07-16T10:00:00Z",
      },
      {
        body: modeABody("APPROVE"),
        commit_id: HEAD,
        author_association: "MEMBER",
        submitted_at: "2026-07-16T11:00:00Z",
      },
    ];
    expect(classifyModeAVerdict(reviews, HEAD).state).toBe("fresh-approve");
  });

  it("a Mode-a review missing submitted_at sorts oldest; later array position breaks ties", () => {
    const reviews = [
      {
        body: modeABody("REQUEST_CHANGES"),
        commit_id: HEAD,
        author_association: "MEMBER",
      },
      {
        body: modeABody("APPROVE"),
        commit_id: HEAD,
        author_association: "MEMBER",
        submitted_at: "2026-07-16T10:00:00Z",
      },
    ];
    expect(classifyModeAVerdict(reviews, HEAD).state).toBe("fresh-approve");
    // Equal (both missing) timestamps: the later review in the array wins.
    const untimed = [
      {
        body: modeABody("REQUEST_CHANGES"),
        commit_id: HEAD,
        author_association: "MEMBER",
      },
      {
        body: modeABody("APPROVE"),
        commit_id: HEAD,
        author_association: "MEMBER",
      },
    ];
    expect(classifyModeAVerdict(untimed, HEAD).state).toBe("fresh-approve");
  });
});

describe("merge-gate: only a repository member's Mode (a) review counts (author_association)", () => {
  const HEAD = "aaaa000000000000000000000000000000000000";
  const modeA = (
    verdict: string,
    association: string | undefined,
    submitted_at: string,
  ) => ({
    body: `## Mode (a) Review — PR #7\n\nVERDICT: ${verdict}\n`,
    commit_id: HEAD,
    submitted_at,
    ...(association === undefined ? {} : { author_association: association }),
  });

  it("a later APPROVE by an outside account (NONE / CONTRIBUTOR / missing association) never overrides the team's REQUEST_CHANGES", () => {
    for (const outsider of [
      "NONE",
      "CONTRIBUTOR",
      "FIRST_TIME_CONTRIBUTOR",
      "FIRST_TIMER",
      "MANNEQUIN",
      undefined,
    ]) {
      const reviews = [
        modeA("REQUEST_CHANGES", "MEMBER", "2026-12-10T10:00:00Z"),
        modeA("APPROVE", outsider, "2026-12-10T11:00:00Z"),
      ];
      expect(classifyModeAVerdict(reviews, HEAD).state, String(outsider)).toBe(
        "request-changes",
      );
      expect(
        classifyModeAVerdict([reviews[1]], HEAD).state,
        String(outsider),
      ).toBe("no-verdict");
    }
  });

  it("OWNER, MEMBER and COLLABORATOR count, from REST author_association or GraphQL authorAssociation", () => {
    for (const member of ["OWNER", "MEMBER", "COLLABORATOR"]) {
      expect(
        classifyModeAVerdict(
          [modeA("APPROVE", member, "2026-12-10T10:00:00Z")],
          HEAD,
        ).state,
      ).toBe("fresh-approve");
    }
    const { author_association: _drop, ...graphql } = modeA(
      "APPROVE",
      "MEMBER",
      "2026-12-10T10:00:00Z",
    );
    expect(
      classifyModeAVerdict([{ ...graphql, authorAssociation: "MEMBER" }], HEAD)
        .state,
    ).toBe("fresh-approve");
  });
});

describe("merge-gate parseModeAExempt() (#992)", () => {
  it("is not exempt when the flag is absent", () => {
    expect(parseModeAExempt(["992"])).toEqual({ exempt: false, reason: null });
  });

  it("is exempt with the trimmed reason when the flag carries a non-empty reason", () => {
    const parsed = parseModeAExempt([
      "992",
      "--mode-a-exempt",
      " pure docs — AGENTS.md §3.8 fast path ",
    ]);
    expect(parsed.exempt).toBe(true);
    expect(parsed.reason).toBe("pure docs — AGENTS.md §3.8 fast path");
  });

  it("errors (not silently exempt) on a missing, empty, or flag-shaped reason", () => {
    for (const args of [
      ["992", "--mode-a-exempt"],
      ["992", "--mode-a-exempt", "   "],
      ["992", "--mode-a-exempt", "--timeout"],
    ]) {
      const parsed = parseModeAExempt(args);
      expect(parsed.exempt).toBe(false);
      expect(parsed.error).toContain("--mode-a-exempt");
    }
  });
});

describe("merge-gate branchWorktreeMessage() (#836)", () => {
  it("instructs pnpm worktree:teardown <N> before --delete-branch for a numbered worktree", () => {
    const msg = branchWorktreeMessage(
      "tooling/836-slug",
      "/home/dev/ds-platform/.claude/worktrees/836",
    );
    expect(msg).toContain("pnpm worktree:teardown 836");
    expect(msg).toContain("--delete-branch");
  });

  it("falls back to the teardown script path for a non-standard worktree location", () => {
    const msg = branchWorktreeMessage("feat/x", "/somewhere/else");
    expect(msg).toContain("tools/dev/worktree-teardown.mjs");
    expect(msg).toContain("--delete-branch");
  });
});

const NEWLINE = "\n";

describe("merge-gate rebase-equivalence (#1865)", () => {
  // A `ds-lander` rebase moves the head SHA without changing one patch byte —
  // PR #1863 went d3146147 → 3771eba7 that way and its head-pinned APPROVE was
  // re-reviewed for nothing. `classifyRangeDiff` is the pure seam the gate uses
  // to tell that apart from a rework push.
  const PURE_ROWS = [
    "1:  d3146147 = 1:  3771eba7 tooling(1862): orchestration throughput",
    "2:  aa11bb22 = 2:  cc33dd44 tooling(1862): impl-wave workflow",
  ];

  it("EARS-1865.1: all `=` rows — a pure rebase, the pinned APPROVE stays valid", () => {
    expect(classifyRangeDiff(PURE_ROWS.join(NEWLINE) + NEWLINE)).toEqual({
      pure: true,
      equal: 2,
      total: 2,
    });
  });

  it("EARS-1865.2: one `!` row — the patch changed, so the verdict stays STALE", () => {
    const stdout = [
      PURE_ROWS[0],
      "2:  aa11bb22 ! 2:  cc33dd44 tooling(1862): impl-wave workflow",
      "    @@ tools/gh/merge-gate.mjs",
    ].join(NEWLINE);
    const verdict = classifyRangeDiff(stdout);
    expect(verdict.pure).toBe(false);
    expect(verdict).toMatchObject({ equal: 1, total: 2 });
  });

  it("EARS-1865.3: a non-rebase push — empty output or `<`/`>` rows — is NOT pure (fails closed)", () => {
    const cases: (string | null | undefined)[] = [
      "",
      "   ",
      null,
      undefined,
      "1:  aa11bb22 < -:  -------- tooling(1862): dropped commit",
      "-:  -------- > 1:  cc33dd44 tooling(1862): reworked after review",
      [
        PURE_ROWS[0],
        "-:  -------- > 2:  cc33dd44 tooling(1862): rework commit after the APPROVE",
      ].join(NEWLINE),
    ];
    for (const stdout of cases) {
      expect(classifyRangeDiff(stdout).pure).toBe(false);
    }
  });
});

describe("merge-gate classifyModeAVerdict() stays SHA-pinned (#1865)", () => {
  it("EARS-1865.4: the classifier itself is unchanged — a rebased head is still `stale-approve`", () => {
    // The rebase-equivalence escape lives at the gate call site, not here.
    const body =
      "## Mode (a) Review — PR #1865" +
      NEWLINE +
      NEWLINE +
      "VERDICT: APPROVE" +
      NEWLINE;
    const reviews = [
      {
        body,
        commit_id: "d3146147",
        author_association: "MEMBER",
        submitted_at: "2026-09-04T10:00:00Z",
      },
    ];
    expect(classifyModeAVerdict(reviews, "3771eba7").state).toBe(
      "stale-approve",
    );
  });
});

describe("merge-gate hasMergeCommits() (#1865)", () => {
  // `git range-diff` compares patches and ignores merge commits, so a branch
  // updated via GitHub's «Update branch» button can print an all-`=` range-diff
  // while carrying content the reviewer never read. The gate runs
  // `git rev-list --merges origin/main..<head>` first and refuses on any hit.
  it("EARS-1865.5: any `git rev-list --merges` output disqualifies the rebase escape (fails closed)", () => {
    expect(hasMergeCommits("")).toBe(false);
    expect(hasMergeCommits("   " + NEWLINE + "  ")).toBe(false);
    expect(hasMergeCommits("3771eba7f0c1a2b3c4d5e6f708192a3b4c5d6e7f")).toBe(
      true,
    );
    expect(
      hasMergeCommits(["d3146147", "3771eba7"].join(NEWLINE) + NEWLINE),
    ).toBe(true);
    // Unusable input (a git failure the caller could not read) is NOT clean.
    expect(hasMergeCommits(null)).toBe(true);
    expect(hasMergeCommits(undefined)).toBe(true);
  });
});

describe("merge-gate verifyChangeTierMergeOnGreen() (#2584, #2808)", () => {
  const copyFile = {
    filename: "apps/doctor/messages/ru.json",
    status: "modified",
    additions: 3,
    deletions: 3,
  };
  const shipBody = "Change-tier: ship — date substitution in the promo copy";
  const head = "a".repeat(40);
  const meta = (body: string, changedFiles: number) => ({
    body,
    changedFiles,
    headRefOid: head,
  });

  it("ship: a verified ship PR needs no Mode (a) verdict", () => {
    expect(
      verifyChangeTierMergeOnGreen([copyFile], meta(shipBody, 1), head, head),
    ).toEqual({ ok: true, tier: "ship", files: 1, lines: 6 });
  });

  it("ask: no declaration keeps the Mode (a) verdict requirement", () => {
    expect(
      verifyChangeTierMergeOnGreen([copyFile], meta("", 1), head, head).ok,
    ).toBe(false);
  });

  it("refuses an incomplete file set or a ship declaration its files do not allow", () => {
    expect(
      verifyChangeTierMergeOnGreen([copyFile], meta(shipBody, 2), head, head)
        .ok,
    ).toBe(false);
    expect(
      verifyChangeTierMergeOnGreen(
        [{ ...copyFile, filename: "packages/db/src/schema/users.ts" }],
        meta(shipBody, 1),
        head,
        head,
      ).ok,
    ).toBe(false);
  });

  it("refuses a file listing not bound to the head being merged", () => {
    const moved = "b".repeat(40);
    // head moved between the metadata read and the file listing
    expect(
      verifyChangeTierMergeOnGreen([copyFile], meta(shipBody, 1), head, moved),
    ).toEqual({
      ok: false,
      reason: "changed-file set not bound to the merge head",
    });
    // metadata describes a different head than the one being merged
    expect(
      verifyChangeTierMergeOnGreen([copyFile], meta(shipBody, 1), moved, moved)
        .ok,
    ).toBe(false);
    // the after-read failed
    expect(
      verifyChangeTierMergeOnGreen([copyFile], meta(shipBody, 1), head, "").ok,
    ).toBe(false);
  });

  // #2807: the test-only sub-case of ship merges on green CI without Mode (a).
  const testOnlyBody = "Change-tier: ship — test-only: binds the 003 steps";
  const feature = (patch: string) => ({
    filename: "apps/docs/content/specs/features/003-x/003-scenarios.feature",
    status: "modified",
    additions: 1,
    deletions: 1,
    patch,
  });
  const apiTest = {
    filename: "apps/api/test/auth/login-otp.e2e-spec.ts",
    status: "modified",
    additions: 120,
    deletions: 4,
  };

  it("EARS-1: a test-only PR (apps/api/test + tag-only .feature) is verified without Mode (a)", () => {
    expect(
      verifyChangeTierMergeOnGreen(
        [apiTest, feature("@@ -1 +1 @@\n-  @a\n+  @a @b")],
        meta(testOnlyBody, 2),
        head,
        head,
      ),
    ).toEqual({
      ok: true,
      tier: "ship",
      files: 2,
      lines: 126,
      testOnly: true,
    });
  });

  it("EARS-1: a .feature scenario-text change keeps the Mode (a) requirement", () => {
    const result = verifyChangeTierMergeOnGreen(
      [apiTest, feature("@@ -1 +1 @@\n-    Given a\n+    Given b")],
      meta(testOnlyBody, 2),
      head,
      head,
    );
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("minimum ask");
    expect(result.reason).toContain("scenario text");
  });

  it("EARS-1: a test-only PR that declares ask still needs the verdict", () => {
    expect(
      verifyChangeTierMergeOnGreen(
        [apiTest],
        meta("Change-tier: ask", 1),
        head,
        head,
      ).ok,
    ).toBe(false);
  });

  // #2808: a verified Show PR merges on green CI; Mode (a) runs after merge.
  const showBody = "Change-tier: show — a new empty state in the feed filter";
  const libFile = {
    filename: "apps/portal/lib/feed/filter.ts",
    status: "modified",
    additions: 12,
    deletions: 2,
  };

  it("show: a verified show PR needs no pre-merge Mode (a) verdict", () => {
    expect(
      verifyChangeTierMergeOnGreen([libFile], meta(showBody, 1), head, head),
    ).toEqual({ ok: true, tier: "show", files: 1, lines: 14 });
  });

  it("show: a ship-minimum PR declared show is verified as show", () => {
    expect(
      verifyChangeTierMergeOnGreen([copyFile], meta(showBody, 1), head, head),
    ).toEqual({ ok: true, tier: "show", files: 1, lines: 6 });
  });

  it("show: a show declaration its files do not allow still needs the verdict", () => {
    const result = verifyChangeTierMergeOnGreen(
      [{ ...libFile, filename: "packages/db/src/schema/users.ts" }],
      meta(showBody, 1),
      head,
      head,
    );
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("declared show, minimum ask");
  });

  it("show: an incomplete or unbound file listing still needs the verdict", () => {
    expect(
      verifyChangeTierMergeOnGreen([libFile], meta(showBody, 2), head, head).ok,
    ).toBe(false);
    expect(
      verifyChangeTierMergeOnGreen(
        [libFile],
        meta(showBody, 1),
        head,
        "b".repeat(40),
      ).ok,
    ).toBe(false);
  });

  it.each([
    "packages/auth-flow/src/flow/login.ts",
    "apps/portal/lib/auth/session.ts",
    "apps/doctor/app/(auth)/login/page.tsx",
    "apps/portal/app/api/auth/callback/route.ts",
    "apps/portal/app/actions/register.ts",
    "apps/admin/app/login/page.tsx",
    "apps/portal/app/register/page.tsx",
    "apps/admin/providers/auth-provider.ts",
    "apps/admin/lib/admin-session-cache.ts",
  ])(
    "show: an auth / server / action file declared show (%s) still needs the pre-merge verdict",
    (filename) => {
      const result = verifyChangeTierMergeOnGreen(
        [{ ...libFile, filename }],
        meta(showBody, 1),
        head,
        head,
      );
      expect(result.ok).toBe(false);
      expect(result.reason).toContain("minimum ask");
    },
  );

  it("show: a page.tsx-only UI change still verifies as show", () => {
    expect(
      verifyChangeTierMergeOnGreen(
        [{ ...libFile, filename: "apps/portal/app/feed/page.tsx" }],
        meta(showBody, 1),
        head,
        head,
      ),
    ).toEqual({ ok: true, tier: "show", files: 1, lines: 14 });
  });

  it("show: a PR body with a placeholder show reason is ask and needs the verdict", () => {
    expect(
      verifyChangeTierMergeOnGreen(
        [libFile],
        meta("Change-tier: show — n/a", 1),
        head,
        head,
      ).ok,
    ).toBe(false);
  });
});

describe("merge-gate unreviewedShowPrs() (#2808)", () => {
  const head = "c".repeat(40);
  const verdict = (v: string) =>
    `## Mode (a) Review — PR #1\n\nVERDICT: ${v}\n\nfindings…`;
  const pr = (over: Record<string, unknown> = {}) => ({
    number: 1,
    title: "feat: x",
    body: "Change-tier: show — a new state in the feed",
    mergedAt: "2026-10-10T10:00:00Z",
    headRefOid: head,
    reviews: [],
    comments: [],
    ...over,
  });

  it("lists a merged show PR with no Mode (a) verdict", () => {
    expect(unreviewedShowPrs([pr()]).map((p) => p.number)).toEqual([1]);
  });

  it("ignores ship/ask declarations and a placeholder show reason", () => {
    expect(
      unreviewedShowPrs([
        pr({ body: "Change-tier: ship — copy" }),
        pr({ body: "Change-tier: ask — tooling" }),
        pr({ body: "" }),
        pr({ body: "Change-tier: show — tbd" }),
      ]),
    ).toEqual([]);
  });

  it("a Mode (a) review submitted after the merge clears it", () => {
    expect(
      unreviewedShowPrs([
        pr({
          reviews: [
            {
              body: verdict("REQUEST_CHANGES"),
              submittedAt: "2026-10-10T12:00:00Z",
              authorAssociation: "MEMBER",
              commit: { oid: head },
            },
          ],
        }),
      ]),
    ).toEqual([]);
  });

  it("a Mode (a) verdict posted as a PR comment after the merge clears it", () => {
    expect(
      unreviewedShowPrs([
        pr({
          comments: [
            {
              body: verdict("APPROVE"),
              createdAt: "2026-10-11T08:00:00Z",
              authorAssociation: "MEMBER",
            },
          ],
        }),
      ]),
    ).toEqual([]);
  });

  it("a pre-merge verdict pinned to the merged head clears it (an unverified show was reviewed before merge)", () => {
    expect(
      unreviewedShowPrs([
        pr({
          reviews: [
            {
              body: verdict("APPROVE"),
              submittedAt: "2026-10-10T09:00:00Z",
              authorAssociation: "MEMBER",
              commit: { oid: head },
            },
          ],
        }),
      ]),
    ).toEqual([]);
  });

  it("a stale pre-merge verdict, a plain comment or a verdict-less review does not clear it", () => {
    expect(
      unreviewedShowPrs([
        pr({
          reviews: [
            {
              body: verdict("APPROVE"),
              submittedAt: "2026-10-10T09:00:00Z",
              authorAssociation: "MEMBER",
              commit: { oid: "d".repeat(40) },
            },
            {
              body: "## Mode (a) Review\n\nno verdict line",
              submittedAt: "2026-10-10T12:00:00Z",
              authorAssociation: "MEMBER",
              commit: { oid: head },
            },
          ],
          comments: [{ body: "LGTM", createdAt: "2026-10-10T12:00:00Z" }],
        }),
      ]).map((p) => p.number),
    ).toEqual([1]);
  });

  it("an outside account's review or comment (or one without an association) does not clear it", () => {
    for (const authorAssociation of ["NONE", "CONTRIBUTOR", undefined]) {
      expect(
        unreviewedShowPrs([
          pr({
            reviews: [
              {
                body: verdict("APPROVE"),
                submittedAt: "2026-10-10T12:00:00Z",
                commit: { oid: head },
                authorAssociation,
              },
            ],
            comments: [
              {
                body: verdict("APPROVE"),
                createdAt: "2026-10-11T08:00:00Z",
                authorAssociation,
              },
            ],
          }),
        ]).map((p) => p.number),
      ).toEqual([1]);
    }
  });

  it("skips an unmerged PR", () => {
    expect(unreviewedShowPrs([pr({ mergedAt: null })])).toEqual([]);
  });
});

describe("#2699: splitDiffByFile — a PR's own per-file patches, comparable across a rebase", () => {
  const diff = (indexLine: string, hunk: string) =>
    [
      "diff --git a/apps/portal/src/x.tsx b/apps/portal/src/x.tsx",
      indexLine,
      "--- a/apps/portal/src/x.tsx",
      "+++ b/apps/portal/src/x.tsx",
      `${hunk} export function X() {`,
      "-  return 1;",
      "+  return 2;",
      "diff --git a/.changeset/gone.md b/.changeset/gone.md",
      "deleted file mode 100644",
      "index 1111111..0000000",
      "--- a/.changeset/gone.md",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-x",
      "",
    ].join("\n");
  it("keys each file, a deletion by its pre-image path", () => {
    expect([
      ...splitDiffByFile(
        diff("index abc1234..def5678 100644", "@@ -3,1 +3,1 @@"),
      ).keys(),
    ]).toEqual(["apps/portal/src/x.tsx", ".changeset/gone.md"]);
  });
  it("a rebase that only moved blob ids and hunk line numbers yields identical patches", () => {
    const before = splitDiffByFile(
      diff("index abc1234..def5678 100644", "@@ -3,1 +3,1 @@"),
    );
    const after = splitDiffByFile(
      diff("index 9999999..8888888 100644", "@@ -40,1 +41,1 @@"),
    );
    expect(after.get("apps/portal/src/x.tsx")).toBe(
      before.get("apps/portal/src/x.tsx"),
    );
  });
  it("a changed line in the patch differs", () => {
    const before = splitDiffByFile(
      diff("index abc1234..def5678 100644", "@@ -3,1 +3,1 @@"),
    );
    const after = splitDiffByFile(
      diff("index abc1234..def5678 100644", "@@ -3,1 +3,1 @@").replace(
        "return 2",
        "return 3",
      ),
    );
    expect(after.get("apps/portal/src/x.tsx")).not.toBe(
      before.get("apps/portal/src/x.tsx"),
    );
  });
});

describe("#2699: splitDiffByFile fails closed on a header it cannot parse", () => {
  it("a C-quoted (non-ASCII) path throws instead of vanishing from the delta", () => {
    const quoted = [
      'diff --git "a/apps/portal/lib/\\321\\204.ts" "b/apps/portal/lib/\\321\\204.ts"',
      "index abc1234..def5678 100644",
      "@@ -1 +1 @@",
      "-a",
      "+b",
      "",
    ].join("\n");
    expect(() => splitDiffByFile(quoted)).toThrow(/cannot parse/);
  });
  it("a chunk whose two header paths differ (a rename) throws", () => {
    const renamed = [
      "diff --git a/apps/portal/lib/x.ts b/apps/docs/content/x.md",
      "similarity index 100%",
      "rename from apps/portal/lib/x.ts",
      "rename to apps/docs/content/x.md",
      "",
    ].join("\n");
    expect(() => splitDiffByFile(renamed)).toThrow(/cannot parse/);
  });
});

describe("#2699: prOwnDelta on a real git repository", () => {
  const root = mkdtempSync(join(tmpdir(), "pr-own-delta-"));
  const origin = join(root, "origin.git");
  const work = join(root, "work");
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: work, encoding: "utf8" },
    ).trim();
  const write = (path: string, body: string) => {
    mkdirSync(dirname(join(work, path)), { recursive: true });
    writeFileSync(join(work, path), body);
  };
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const delta = (recorded: string, head: string) =>
    prOwnDelta(recorded, head, { cwd: work });

  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["init", "-q", "-b", "main", work]);
  git("remote", "add", "origin", origin);
  write("apps/portal/lib/x.ts", "export const x = 1;\n");
  write("apps/portal/lib/a.ts", "export const a = 1;\n");
  write("README.md", "base\n");
  commit("base");
  git("push", "-q", "origin", "main");
  git("checkout", "-q", "-b", "pr");
  write("apps/portal/app/room/header.tsx", "export const H = 1;\n");
  const recorded = commit("pr: header");

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("a runtime file renamed into docs puts BOTH paths in the delta", () => {
    git("checkout", "-q", "-B", "rename-docs", recorded);
    mkdirSync(join(work, "apps/docs/content"), { recursive: true });
    git("mv", "apps/portal/lib/x.ts", "apps/docs/content/x.md");
    const head = commit("move x to docs");
    expect(delta(recorded, head)).toEqual({
      ok: true,
      files: ["apps/docs/content/x.md", "apps/portal/lib/x.ts"],
    });
  });

  it("a runtime file renamed into a test file puts the runtime path in the delta", () => {
    git("checkout", "-q", "-B", "rename-test", recorded);
    git("mv", "apps/portal/lib/a.ts", "apps/portal/lib/a.test.ts");
    const head = commit("move a to a test");
    expect(delta(recorded, head)).toEqual({
      ok: true,
      files: ["apps/portal/lib/a.test.ts", "apps/portal/lib/a.ts"],
    });
  });

  it("a rebase over a moved main plus a test-only commit yields only the test file", () => {
    git("checkout", "-q", "main");
    write("README.md", "main moved\n");
    write("apps/portal/lib/other.ts", "export const o = 1;\n");
    commit("main: someone else's change");
    git("push", "-q", "origin", "main");
    git("checkout", "-q", "-B", "rebased", recorded);
    git("rebase", "-q", "main");
    write("apps/portal/app/room/header.test.tsx", "it('x', () => {});\n");
    const head = commit("pr: test only");
    expect(delta(recorded, head)).toEqual({
      ok: true,
      files: ["apps/portal/app/room/header.test.tsx"],
    });
  });
});

describe("merge-gate classifyPublicNoteGate() (#4679, design 2026-12-10 §5.2)", () => {
  const HEAD = "c".repeat(40);
  const OLD = "d".repeat(40);
  const NOTE = [
    "Сайт: оба",
    "Заголовок: Вебинар на главной",
    "Теперь вы видите ближайший вебинар на главной.",
    "public-shot: public-home-webinar-after.png",
  ].join("\n");
  const bodyWith = (section: string | null, tier = "ask — x") =>
    [
      "## Product note (RU)",
      "",
      "none",
      "",
      ...(section === null ? [] : ["## Public note (RU)", "", section, ""]),
      "## Linked",
      "",
      `Change-tier: ${tier}`,
      "",
    ].join("\n");
  const shotBytes = Buffer.from("png-bytes-at-head");
  const note = (body: string, bytes: Buffer | null = shotBytes) =>
    computePublicNoteDigest({ body, prNumber: 7, readShot: () => bytes });
  const review = (extra: string, commit_id = HEAD, verdict = "APPROVE") => ({
    body: `## Mode (a) Review — PR #7\n\nVERDICT: ${verdict}\n\n${extra}\n`,
    commit_id,
    author_association: "MEMBER",
    state: "COMMENTED",
    submitted_at: "2026-12-10T10:00:00Z",
  });

  it("an outside account's APPROVE with a matching PASS line never publishes the note", () => {
    const n = note(bodyWith(NOTE));
    for (const outsider of ["NONE", "CONTRIBUTOR", undefined]) {
      const stranger = {
        ...review(`public-note: PASS sha256:${n.digest}`),
        author_association: outsider,
      };
      if (outsider === undefined) delete stranger.author_association;
      const res = classifyPublicNoteGate(n, [stranger], HEAD);
      expect(res.ok, String(outsider)).toBe(false);
      expect(res.reason).toContain("no Mode (a) review");
      // Nor does it stand in front of the team's own, older line.
      const team = {
        ...review(`public-note: PASS sha256:${"0".repeat(64)}`),
        submitted_at: "2026-12-10T09:00:00Z",
      };
      expect(
        classifyPublicNoteGate(n, [team, stranger], HEAD).reason,
      ).toContain("digest mismatch");
    }
  });

  it("none / absent → not required, no review read (unchanged behaviour)", () => {
    for (const body of [bodyWith("none"), bodyWith(null)]) {
      expect(classifyPublicNoteGate(note(body), [], HEAD)).toEqual({
        ok: true,
        required: false,
      });
    }
  });

  it("real note + head-pinned APPROVE carrying the matching line → pass", () => {
    const n = note(bodyWith(NOTE));
    const res = classifyPublicNoteGate(
      n,
      [review(`public-note: PASS sha256:${n.digest}`)],
      HEAD,
    );
    expect(res).toMatchObject({ ok: true, required: true });
  });

  it("body edited after the review → RED: digest mismatch", () => {
    const reviewed = note(bodyWith(NOTE));
    const edited = note(bodyWith(NOTE.replace("на главной", "в каталоге")));
    const res = classifyPublicNoteGate(
      edited,
      [review(`public-note: PASS sha256:${reviewed.digest}`)],
      HEAD,
    );
    expect(res.ok).toBe(false);
    expect(res.reason).toContain("digest mismatch");
  });

  it("shot replaced after the review → RED: digest mismatch", () => {
    const reviewed = note(bodyWith(NOTE));
    const res = classifyPublicNoteGate(
      note(bodyWith(NOTE), Buffer.from("other-png")),
      [review(`public-note: PASS sha256:${reviewed.digest}`)],
      HEAD,
    );
    expect(res.reason).toContain("digest mismatch");
  });

  it("verified ship/show tier + real note + no review → RED (whatever the tier)", () => {
    for (const tier of ["ship — copy", "show — new state"]) {
      const res = classifyPublicNoteGate(note(bodyWith(NOTE, tier)), [], HEAD);
      expect(res.ok).toBe(false);
      expect(res.reason).toContain("whatever its tier");
    }
  });

  it("APPROVE without the line → RED", () => {
    const res = classifyPublicNoteGate(
      note(bodyWith(NOTE)),
      [review("")],
      HEAD,
    );
    expect(res.ok).toBe(false);
    expect(res.reason).toContain("no `public-note: PASS");
  });

  it("line on a review pinned to an older head → RED unless that head was accepted as a pure rebase", () => {
    const n = note(bodyWith(NOTE));
    const reviews = [review(`public-note: PASS sha256:${n.digest}`, OLD)];
    expect(classifyPublicNoteGate(n, reviews, HEAD).ok).toBe(false);
    expect(classifyPublicNoteGate(n, reviews, HEAD, [OLD]).ok).toBe(true);
  });

  it("ship/show/exempt paths: the line on an older head is carried only when the range-diff probe proves a pure rebase", () => {
    const n = note(bodyWith(NOTE));
    const reviews = [review(`public-note: PASS sha256:${n.digest}`, OLD)];
    const probed: string[] = [];
    const pure = (sha: string) => {
      probed.push(sha);
      return { accepted: true, reason: "pure rebase" };
    };
    expect(classifyPublicNoteGate(n, reviews, HEAD, [], pure).ok).toBe(true);
    expect(probed).toEqual([OLD]);
    const rework = classifyPublicNoteGate(n, reviews, HEAD, [], () => ({
      accepted: false,
      reason: "git range-diff shows 1/2 commit(s) differing",
    }));
    expect(rework.ok).toBe(false);
    expect(rework.reason).toContain("not carried by a pure rebase");
    expect(rework.reason).toContain("1/2 commit(s) differing");
  });

  it("a carried line still has to match the digest recomputed at the new head", () => {
    const reviewed = note(bodyWith(NOTE));
    const edited = note(bodyWith(NOTE.replace("на главной", "в каталоге")));
    const res = classifyPublicNoteGate(
      edited,
      [review(`public-note: PASS sha256:${reviewed.digest}`, OLD)],
      HEAD,
      [],
      () => ({ accepted: true, reason: "pure rebase" }),
    );
    expect(res.reason).toContain("digest mismatch");
  });

  it("an unreadable shot → RED naming the read failure, not «missing» or «not publishable»", () => {
    const n = computePublicNoteDigest({
      body: bodyWith(NOTE),
      prNumber: 7,
      readShot: () => {
        throw new Error("gh api contents x failed: HTTP 502");
      },
    });
    const res = classifyPublicNoteGate(n, [], HEAD);
    expect(res.ok).toBe(false);
    expect(res.reason).toContain("cannot read named shot");
    expect(res.reason).toContain("HTTP 502");
    expect(res.reason).not.toContain("not publishable");
  });

  it("latest Mode (a) verdict REQUEST_CHANGES → RED even with an older PASS line", () => {
    const n = note(bodyWith(NOTE));
    const res = classifyPublicNoteGate(
      n,
      [
        review(`public-note: PASS sha256:${n.digest}`),
        {
          ...review("", HEAD, "REQUEST_CHANGES"),
          submitted_at: "2026-12-10T11:00:00Z",
        },
      ],
      HEAD,
    );
    expect(res.ok).toBe(false);
  });

  it("malformed note or a missing shot → RED naming the reason", () => {
    const bad = classifyPublicNoteGate(
      note(bodyWith("Сайт: где-то\nТекст.\npublic-shot: public-a-after.png")),
      [],
      HEAD,
    );
    expect(bad.ok).toBe(false);
    expect(bad.reason).toContain("Сайт:");
    const missing = classifyPublicNoteGate(
      note(bodyWith(NOTE), null),
      [],
      HEAD,
    );
    expect(missing.reason).toContain(
      ".github/ui-evidence/7/public-home-webinar-after.png",
    );
  });
});
