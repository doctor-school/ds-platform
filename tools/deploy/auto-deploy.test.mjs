import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DECIDE_STEP,
  DRIVER_STEP,
  NOT_STARTED_STEP,
  NOTICE_STEP,
  POLICY_QUOTE,
  ROLLBACK_DISPATCH_STEP,
  WAKE_JOB,
  awaitDispatchedRun,
  buildAutoDeployNotice,
  buildRefusalNotice,
  decideAutoDeploy,
  deployHold,
  parseArgs,
  parseDeployRunTitle,
  readAutoDeployFacts,
  readCiVerdict,
  refusedStep,
  releaseRunEvent,
  runAutoDeployNotice,
  settleWakingRun,
  wakeOf,
} from "./auto-deploy.mjs";
import { migrationGuard } from "./migration-guard.mjs";

/**
 * #4651, #4761 — the AUTO_DEPLOY trigger (release-cycle spec §10.12 item 3, skill
 * run-prod-deploy): the candidate rule, its CI verdict, the dispatch guard (a), the
 * hold after a release that went wrong or any rollback (b), the one-notice and
 * no-loop rules, and the notices.
 */
const SHA = "a".repeat(40);
const LIVE = "b".repeat(40);
const OLD = "c".repeat(40);

/** A completed deploy-prod run; a larger id is a newer run. */
const run = (
  id,
  mode,
  { auto = false, sha = SHA, conclusion = "success" } = {},
) => ({
  id,
  status: "completed",
  conclusion,
  display_title: `Deploy prod ${mode}${auto ? " auto" : ""} ${sha}`,
  html_url: `https://example.test/run/${id}`,
  created_at: `2026-12-10T00:00:${String(id).padStart(2, "0")}Z`,
  run_started_at: `2026-12-10T00:00:${String(id).padStart(2, "0")}Z`,
});

const job = (name, conclusion, steps = []) => ({
  name,
  conclusion,
  steps: steps.map(([n, c]) => ({ name: n, conclusion: c })),
});
const deployJob = (conclusion, driver = "success") =>
  job("deploy", conclusion, [
    ["Check the SHA", "success"],
    [DRIVER_STEP, driver],
  ]);
const autoRollback = (conclusion, decide, dispatch, notice) =>
  job("auto-rollback", conclusion, [
    ["Run actions/checkout", decide === "skipped" ? "failure" : "success"],
    [DECIDE_STEP, decide],
    [ROLLBACK_DISPATCH_STEP, dispatch],
    [NOTICE_STEP, notice],
  ]);
const SKIPPED_ROLLBACK = job("auto-rollback", "skipped");

/** The jobs of each kind of release run. */
const JOBS = {
  green: [deployJob("success"), job("bake", "success"), SKIPPED_ROLLBACK],
  preflightFailed: [
    job("preflight", "failure"),
    job("deploy", "skipped"),
    job("bake", "skipped"),
    SKIPPED_ROLLBACK,
  ],
  preSwap: [
    deployJob("failure"),
    job("bake", "skipped"),
    autoRollback("success", "success", "skipped", "skipped"),
  ],
  rolledBack: [
    deployJob("failure"),
    job("bake", "skipped"),
    autoRollback("success", "success", "success", "success"),
  ],
  notify: [
    deployJob("failure"),
    job("bake", "skipped"),
    autoRollback("success", "success", "skipped", "success"),
  ],
  bakeRedNotify: [
    deployJob("success"),
    job("bake", "success"),
    autoRollback("success", "success", "skipped", "success"),
  ],
  // #5267: the first machine lost its path, the second one saw a healthy window.
  secondGreen: [
    deployJob("success"),
    job("bake", "success"),
    job("bake-again", "success"),
    SKIPPED_ROLLBACK,
  ],
  oneMachine: [
    deployJob("success"),
    job("bake", "success"),
    job("bake-again", "skipped"),
    SKIPPED_ROLLBACK,
  ],
  unconfirmed: [
    deployJob("success"),
    job("bake", "success"),
    job("bake-again", "success"),
    autoRollback("success", "success", "skipped", "success"),
  ],
  dispatchFailed: [
    deployJob("failure"),
    job("bake", "skipped"),
    autoRollback("failure", "success", "failure", "success"),
  ],
  failedBeforeDecide: [
    deployJob("failure"),
    job("bake", "skipped"),
    autoRollback("failure", "skipped", "skipped", "skipped"),
  ],
  crashedInDecide: [
    deployJob("failure"),
    job("bake", "skipped"),
    autoRollback("failure", "failure", "skipped", "skipped"),
  ],
  unobserved: [deployJob("failure"), job("bake", "skipped"), SKIPPED_ROLLBACK],
  driverNeverStarted: [
    deployJob("failure", "skipped"),
    job("bake", "skipped"),
    SKIPPED_ROLLBACK,
  ],
  // #4099 — live shape of runs 50784711429 (the box refused: one failed registry read)
  // and 49992614952 (ssh: connect … Connection timed out): the same steps in both.
  driverRefused: [
    { ...job("preflight", "success"), runner_id: 7, run_attempt: 1 },
    {
      ...job("deploy", "failure", [
        ["Download images-<sha>.json from the recorded run", "success"],
        ["Deliver the certified PostgreSQL artifact to ds-api-prod", "skipped"],
        [DRIVER_STEP, "failure"],
        ["Poll the driver until it is terminal", "skipped"],
        ["Remove the ssh key", "success"],
        ["Release cut and the Deployment record", "skipped"],
      ]),
      runner_id: 7,
      run_attempt: 1,
    },
    job("refusal-notice", "skipped"),
    job("wake-auto-deploy", "success"),
    job("digest", "skipped"),
    SKIPPED_ROLLBACK,
    job("bake", "skipped"),
    job("public-post", "skipped"),
  ],
  // #4099: the start call was lost, and the poll found that the box started nothing.
  lostNotStarted: [
    job("deploy", "failure", [
      [DRIVER_STEP, "success"],
      ["Poll the driver until it is terminal", "success"],
      [NOT_STARTED_STEP, "failure"],
    ]),
    job("bake", "skipped"),
    SKIPPED_ROLLBACK,
  ],
  // Live shape of run 49301700498: cancelled before any job got a runner.
  cancelledBeforeStart: [
    { ...job("preflight", "cancelled"), runner_id: 0, run_attempt: 1 },
    { ...job("deploy", "cancelled"), runner_id: null, run_attempt: 1 },
    job("bake", "cancelled"),
    job("public-post", "skipped"),
    job("digest", "skipped"),
    job("auto-rollback", "cancelled"),
  ],
  cancelledBeforeDriver: [
    { ...deployJob("cancelled", "skipped"), runner_id: 7, run_attempt: 1 },
    job("bake", "cancelled"),
    job("auto-rollback", "cancelled"),
  ],
};

/** Runs (any order) with their jobs; the reader counts its reads. */
const history = (...entries) => {
  const reads = [];
  const jobsOf = new Map(entries.map(([r, j]) => [r.id, j ?? []]));
  return {
    deployRuns: entries.map(([r]) => r),
    readJobs: async (id) => {
      reads.push(id);
      return jobsOf.get(id);
    },
    reads,
  };
};

/** A CI or stage run of `sha` that ended, by default after every run above. */
const closed = (sha = SHA, at = "2026-12-14T11:16:02Z") => ({
  sha,
  at,
  deployRunId: null,
});
/** The release run `id` that ended, whatever its outcome. */
const released = (id) => ({ sha: null, at: "", deployRunId: id });
const CI = {
  green: { state: "green", red: [], pending: [] },
  pending: { state: "pending", red: [], pending: ["core"] },
  empty: { state: "empty", red: [], pending: [] },
  red: { state: "red", red: ["core=failure"], pending: [] },
  // The board of a commit whose Main candidate run was replaced while it waited.
  replaced: { state: "red", red: ["Main candidate=cancelled"], pending: [] },
};

const decide = (over = {}) => {
  const { deployRuns, ...facts } = {
    wake: closed(),
    readCi: async () => CI.green,
    candidate: { sha: SHA, relation: "ahead", unreadable: null },
    ...history([run(1, "release", { sha: LIVE }), JOBS.green]),
    ...over,
  };
  return decideAutoDeploy({ readRuns: async () => deployRuns, ...facts });
};

const open = (r) => ({ ...r, status: "in_progress", conclusion: null });

const RESUME = [/фикс или ревёрт/, /вручную/, /продолжится сам/];

describe("decideAutoDeploy — the candidate", () => {
  it("dispatches the releasable lane candidate, whichever commit's event woke it", async () => {
    for (const wake of [closed(SHA), closed(OLD), released(1), wakeOf(null)]) {
      const d = await decide({ wake });
      assert.equal(d.action, "dispatch", JSON.stringify(wake));
      assert.equal(d.sha, SHA);
      assert.equal(d.notify, false);
    }
  });

  it("does nothing without a candidate", async () => {
    const d = await decide({
      candidate: { sha: null, relation: null, unreadable: null },
    });
    assert.equal(d.action, "none");
  });

  it("holds, with a notice, when a newer SHA's stage-suite cannot be read", async () => {
    const d = await decide({
      candidate: {
        sha: null,
        relation: null,
        unreadable: { sha: OLD, message: "HTTP 502" },
      },
    });
    assert.equal(d.action, "hold");
    assert.match(d.text, /cccccccccccc/);
    assert.match(d.text, /HTTP 502/);
    assert.equal(d.notify, true);
  });

  it("does nothing when the candidate is already live", async () => {
    const d = await decide({
      candidate: { sha: SHA, relation: "live", unreadable: null },
    });
    assert.equal(d.action, "none");
    assert.match(d.text, /уже в проде/);
  });

  it("holds when the candidate cannot be placed ahead of production", async () => {
    for (const relation of ["behind", "unknown"]) {
      const d = await decide({
        candidate: { sha: SHA, relation, unreadable: null },
      });
      assert.equal(d.action, "hold", relation);
    }
  });
});

describe("decideAutoDeploy — (a) the dispatch guard", () => {
  it("holds while a rollback is unfinished, in any status", async () => {
    for (const status of [
      "queued",
      "pending",
      "waiting",
      "in_progress",
      "requested",
    ]) {
      const d = await decide({
        deployRuns: [
          {
            ...run(2, "rollback", { sha: LIVE }),
            status,
            conclusion: null,
            html_url: "https://example.test/run/1",
          },
        ],
      });
      assert.equal(d.action, "hold", status);
      assert.match(d.text, /deploy-prod/);
      assert.match(d.text, /https:\/\/example\.test\/run\/1/);
    }
  });

  it("waits in silence for a release of another SHA, whose end decides again", async () => {
    const d = await decide({
      deployRuns: [open(run(2, "release", { sha: OLD }))],
    });
    assert.deepEqual([d.action, d.notify], ["none", false]);
  });

  it("holds, with a notice, behind a redeploy: its end wakes nothing", async () => {
    const d = await decide({
      deployRuns: [open(run(2, "redeploy", { sha: LIVE }))],
    });
    assert.deepEqual([d.action, d.notify], ["hold", true]);
    assert.match(d.text, /auto-deploy\.yml/);
  });

  it("holds for a pending rollback behind a running release, the candidate's own included, and for a run of no readable mode", async () => {
    for (const sha of [SHA, OLD]) {
      const d = await decide({
        deployRuns: [
          open(run(2, "release", { auto: true, sha })),
          open(run(3, "rollback", { sha: LIVE })),
        ],
      });
      assert.equal(d.action, "hold", sha);
      assert.match(d.text, /run\/3/);
    }
    const d = await decide({
      deployRuns: [
        { ...open(run(2, "release")), display_title: "Deploy prod" },
      ],
    });
    assert.equal(d.action, "hold");
  });

  it("finished runs do not hold", async () => {
    const d = await decide();
    assert.equal(d.action, "dispatch");
  });
});

describe("decideAutoDeploy — (b) a release that went wrong, or any rollback, holds", () => {
  const holds = async (label, ...entries) => {
    const d = await decide(history(...entries));
    assert.equal(d.action, "hold", label);
    for (const re of RESUME) assert.match(d.text, re, label);
    return d;
  };

  it("holds after an automatic rollback the trigger's release dispatched, saying how auto-deploy resumes", async () => {
    const d = await holds(
      "rolled back",
      [run(3, "rollback", { sha: LIVE }), []],
      [
        run(2, "release", { auto: true, conclusion: "failure" }),
        JOBS.rolledBack,
      ],
      [run(1, "release", { sha: LIVE }), JOBS.green],
    );
    assert.match(d.text, /https:\/\/example\.test\/run\/3/);
  });

  it("holds after every outcome of the auto-rollback job, on a trigger or a manual release", async () => {
    for (const kind of [
      "rolledBack",
      "notify",
      "bakeRedNotify",
      "dispatchFailed",
      "failedBeforeDecide",
      "crashedInDecide",
    ]) {
      for (const auto of [true, false]) {
        const conclusion = kind === "bakeRedNotify" ? "success" : "failure";
        const d = await holds(
          `${kind} auto=${auto}`,
          [run(2, "release", { auto, conclusion }), JOBS[kind]],
          [run(1, "release", { sha: LIVE }), JOBS.green],
        );
        assert.match(d.text, /https:\/\/example\.test\/run\/2/, kind);
      }
    }
  });

  it("holds after a release whose driver started and whose outcome nothing recorded", async () => {
    await holds("unobserved", [
      run(2, "release", { conclusion: "cancelled" }),
      JOBS.unobserved,
    ]);
  });

  it("holds after any rollback run — automatic or manual, done, failed or refused", async () => {
    for (const conclusion of ["success", "failure", "cancelled"]) {
      await holds(
        `rollback ${conclusion}`,
        [run(3, "rollback", { sha: LIVE, conclusion }), []],
        [run(2, "release", { auto: true }), JOBS.green],
      );
    }
  });

  it("a pre-swap failure left production untouched and does not hold", async () => {
    for (const kind of [
      "preSwap",
      "preflightFailed",
      "driverNeverStarted",
      "driverRefused",
      "lostNotStarted",
      "cancelledBeforeStart",
      "cancelledBeforeDriver",
    ]) {
      const d = await decide(
        history(
          [
            run(2, "release", { auto: true, conclusion: "failure" }),
            JOBS[kind],
          ],
          [run(1, "release", { sha: LIVE }), JOBS.green],
        ),
      );
      assert.equal(d.action, "dispatch", kind);
    }
  });

  it("still holds after a later release the trigger dispatched, success or not", async () => {
    for (const conclusion of ["success", "failure"]) {
      await holds(
        conclusion,
        [
          run(5, "release", { auto: true, conclusion }),
          conclusion === "success" ? JOBS.green : JOBS.preSwap,
        ],
        [run(4, "redeploy", { sha: LIVE }), []],
        [run(3, "rollback", { sha: LIVE }), []],
        [
          run(2, "release", { auto: true, conclusion: "failure" }),
          JOBS.rolledBack,
        ],
      );
    }
  });

  it("#4694: holds after a rollback rehearsal — the operator's release, its red bake and the rollback it dispatched — until the re-release", async () => {
    // The rehearsal: an operator's release (owner_quote is the owner's word, never
    // POLICY_QUOTE — the pre-flight refuses that), deploy green, the bake forced red,
    // the auto-rollback job dispatched, the rollback run completed.
    const rehearsal = [
      deployJob("success"),
      job("bake", "success"),
      autoRollback("success", "success", "success", "success"),
    ];
    assert.equal(
      parseDeployRunTitle(run(2, "release").display_title).auto,
      false,
    );
    for (const conclusion of ["success", "failure"]) {
      await holds(
        `rollback ${conclusion}`,
        [run(3, "rollback", { sha: LIVE, conclusion }), []],
        [run(2, "release"), rehearsal],
        [run(1, "release", { sha: LIVE }), JOBS.green],
      );
    }
    // Before its rollback run completes, the rehearsal release alone holds too.
    await holds(
      "release only",
      [run(2, "release"), rehearsal],
      [run(1, "release", { sha: LIVE }), JOBS.green],
    );
    // The lead re-releases the same candidate by hand: the trigger resumes.
    const d = await decide(
      history(
        [run(4, "release"), JOBS.green],
        [run(3, "rollback", { sha: LIVE }), []],
        [run(2, "release"), rehearsal],
        [run(1, "release", { sha: LIVE }), JOBS.green],
      ),
    );
    assert.equal(d.action, "dispatch");
  });

  it("clears after a manual release succeeded after the event", async () => {
    const d = await decide(
      history(
        [run(5, "release", { auto: true, sha: OLD }), JOBS.green],
        [run(4, "release", { sha: OLD }), JOBS.green],
        [run(3, "rollback", { sha: LIVE }), []],
        [
          run(2, "release", { auto: true, conclusion: "failure" }),
          JOBS.rolledBack,
        ],
      ),
    );
    assert.equal(d.action, "dispatch");
  });

  it("a run re-run after the operator's success counts at its last start, not at its creation", async () => {
    const rerun = (r) => ({ ...r, run_started_at: "2026-12-10T12:00:00Z" });
    const released = [run(3, "release", { sha: OLD }), JOBS.green];
    const rollback = run(2, "rollback", { sha: LIVE });
    const failed = run(2, "release", { auto: true, conclusion: "failure" });
    const attempts = (...kinds) =>
      kinds.flatMap((kind, i) =>
        JOBS[kind].map((j) => ({ ...j, run_attempt: i + 1 })),
      );
    await holds("rollback re-run", released, [rerun(rollback), []]);
    await holds("release re-run, failed after its swap", released, [
      rerun(failed),
      attempts("preflightFailed", "notify"),
    ]);
    // Accepted, fail-closed: a refused re-run revives a failure already cleared.
    await holds("refused re-run of a cleared failure", released, [
      rerun(failed),
      attempts("notify", "preflightFailed"),
    ]);
    // With no re-run the operator's later success clears both.
    for (const [r, jobs] of [
      [rollback, []],
      [failed, JOBS.notify],
    ]) {
      const d = await decide(history(released, [r, jobs]));
      assert.equal(d.action, "dispatch");
    }
  });

  it("an operator's release clears only what last started before it was created", async () => {
    const rollback = [run(3, "rollback", { sha: LIVE }), []];
    const old = run(2, "release", { sha: OLD });
    // Its digest or wake job re-run after the rollback releases nothing.
    await holds("old release re-run", rollback, [
      { ...old, run_started_at: "2026-12-10T12:00:00Z" },
      JOBS.green.map((j) => ({ ...j, run_attempt: 2 })),
    ]);
    const fix = run(4, "release", { sha: OLD });
    const d = await decide(history([fix, JOBS.green], rollback));
    assert.equal(d.action, "dispatch");
    // Created in the same second: not proven later.
    await holds(
      "same second",
      [{ ...fix, created_at: rollback[0].run_started_at }, JOBS.green],
      rollback,
    );
    // An unread timestamp on either side proves no order.
    for (const key of ["created_at", "run_started_at"]) {
      const blank = (r) => ({ ...r, [key]: undefined });
      await holds(`release ${key}`, [blank(fix), JOBS.green], rollback);
      await holds(
        `rollback ${key}`,
        [fix, JOBS.green],
        [blank(rollback[0]), []],
      );
    }
  });

  it("a manual release does not clear it when it failed, or when its own auto-rollback ran", async () => {
    for (const [conclusion, jobs] of [
      ["failure", JOBS.preSwap],
      ["success", JOBS.bakeRedNotify],
    ]) {
      const d = await decide(
        history(
          [run(4, "release", { sha: OLD, conclusion }), jobs],
          [run(3, "rollback", { sha: LIVE }), []],
        ),
      );
      assert.equal(d.action, "hold", conclusion);
    }
  });

  it("reads a release run's jobs only as far as the answer needs", async () => {
    const h = history(
      [run(3, "release", { sha: OLD }), JOBS.green],
      [run(2, "rollback", { sha: LIVE }), []],
      [run(1, "release", { sha: LIVE }), JOBS.green],
    );
    assert.equal(await deployHold(h), null);
    assert.deepEqual(h.reads, [3]);
  });

  it("skips redeploy runs and runs whose title names no mode and SHA", async () => {
    const d = await decide(
      history(
        [run(3, "redeploy", { sha: LIVE, conclusion: "failure" }), []],
        [{ ...run(2, "rollback"), display_title: "Deploy prod" }, []],
        [run(1, "release", { sha: LIVE }), JOBS.green],
      ),
    );
    assert.equal(d.action, "dispatch");
  });
});

describe("decideAutoDeploy — the candidate's CI (#4761)", () => {
  it("waits in silence while CI runs or has not reported", async () => {
    for (const state of ["pending", "empty"]) {
      const d = await decide({ readCi: async () => CI[state] });
      assert.equal(d.action, "none", state);
      assert.equal(d.notify, false, state);
    }
  });

  it("red CI holds, with a notice only when the waking run is the candidate's", async () => {
    const own = await decide({ readCi: async () => CI.red });
    assert.equal(own.action, "hold");
    assert.equal(own.notify, true);
    assert.match(own.text, /core=failure/);
    for (const wake of [closed(OLD), released(1), wakeOf(null)]) {
      const d = await decide({ readCi: async () => CI.red, wake });
      assert.equal(d.action, "hold");
      assert.equal(d.notify, false, JSON.stringify(wake));
    }
  });

  it("a cancelled run is named as cancelled, not as a code failure, and its re-run releases", async () => {
    const red = (...names) => ({ state: "red", red: names, pending: [] });
    const d = await decide({
      readCi: async () => red("CI=cancelled", "core=cancelled"),
    });
    assert.deepEqual([d.action, d.notify], ["hold", true]);
    assert.match(d.text, /отменён/);
    // A re-run would replace the newest commit's waiting run (#5127).
    assert.match(
      d.text,
      /Main candidate.*идёт или ждёт, ничего не перезапускайте.*если такого нет, перезапустите/,
    );
    assert.match(d.text, /не ошибка кода/);
    assert.match(d.text, /перезапустите/);
    assert.doesNotMatch(d.text, /красный/);
    // A failure cancels its siblings: that board is red.
    const mixed = await decide({
      readCi: async () => red("core=failure", "api-e2e=cancelled"),
    });
    assert.match(mixed.text, /красный/);
    // A flake's re-run replaces the newest commit's waiting run too (#5127).
    assert.match(mixed.text, /только если не ждёт более новый коммит/);
    assert.equal((await decide()).action, "dispatch");
  });

  it("red CI is announced even while another release runs — its end will not repeat it", async () => {
    const d = await decide({
      readCi: async () => CI.red,
      deployRuns: [open(run(2, "release", { sha: OLD }))],
    });
    assert.equal(d.action, "hold");
    assert.equal(d.notify, true);
  });

  it("unreadable CI holds, always with a notice", async () => {
    const d = await decide({
      wake: closed(OLD),
      readCi: async () => {
        throw new Error("HTTP 502");
      },
    });
    assert.equal(d.action, "hold");
    assert.equal(d.notify, true);
    assert.match(d.text, /HTTP 502/);
  });
});

describe("decideAutoDeploy — the deploy-prod runs are read after CI (#4761)", () => {
  /** The decision on runs that change while the CI verdict is being waited for. */
  const meanwhile = (...entries) => {
    let h = history([run(1, "release", { sha: LIVE }), JOBS.green]);
    return decide({
      readCi: async () => {
        h = history(...entries, [run(1, "release", { sha: LIVE }), JOBS.green]);
        return CI.green;
      },
      readRuns: async () => h.deployRuns,
      readJobs: (id) => h.readJobs(id),
    });
  };

  it("a rollback started meanwhile holds, still running or already over", async () => {
    const rollback = run(2, "rollback", { sha: LIVE });
    for (const r of [open(rollback), rollback])
      assert.equal((await meanwhile([r, []])).action, "hold", r.status);
  });

  it("a release that failed after its swap meanwhile holds", async () => {
    const d = await meanwhile([
      run(2, "release", { sha: OLD, conclusion: "failure" }),
      JOBS.rolledBack,
    ]);
    assert.equal(d.action, "hold");
  });

  it("a release of the candidate started or refused meanwhile is not repeated", async () => {
    const later = {
      ...run(2, "release", { conclusion: "failure" }),
      created_at: "2026-12-14T11:17:00Z",
      run_started_at: "2026-12-14T11:17:00Z",
    };
    for (const r of [open(later), later])
      assert.equal(
        (await meanwhile([r, JOBS.preflightFailed])).action,
        "none",
        r.status,
      );
  });

  it("the dispatch names the newest run it judged", async () => {
    const d = await meanwhile([run(8, "release", { sha: OLD }), JOBS.green]);
    assert.deepEqual([d.action, d.lastRun], ["dispatch", 8]);
  });
});

describe("decideAutoDeploy — no loop, one notice (#4761)", () => {
  it("a candidate with a release run behind it is released again only after a newer CI or stage run of it", async () => {
    const h = history(
      [
        run(2, "release", { auto: true, conclusion: "failure" }),
        JOBS.preflightFailed,
      ],
      [run(1, "release", { sha: LIVE }), JOBS.green],
    );
    for (const wake of [
      closed(OLD),
      released(1),
      wakeOf(null),
      closed(SHA, "2026-12-10T00:00:01Z"),
      closed(SHA, ""),
    ]) {
      const d = await decide({ ...h, wake });
      assert.equal(d.action, "none", JSON.stringify(wake));
      assert.equal(d.notify, false);
    }
    assert.equal((await decide({ ...h, wake: closed() })).action, "dispatch");
  });

  it("a red gating workflow re-run to green after the refused release wakes the trigger and releases again (2026-12-14, 9395b4aa0)", async () => {
    // GitHub's own facts: the re-run keeps the created_at of its first attempt, which
    // is older than the refused release.
    const wake = wakeOf({
      workflow: { path: ".github/workflows/public-feed-entry.yml" },
      workflow_run: {
        head_sha: SHA,
        event: "push",
        conclusion: "success",
        run_attempt: 2,
        created_at: "2026-12-14T11:34:25Z",
        run_started_at: "2026-12-14T12:46:27Z",
        updated_at: "2026-12-14T12:49:04Z",
      },
    });
    const refused = {
      ...run(2, "release", { auto: true, conclusion: "failure" }),
      created_at: "2026-12-14T12:44:00Z",
      run_started_at: "2026-12-14T12:44:00Z",
    };
    const d = await decide({
      ...history(
        [refused, JOBS.preflightFailed],
        [run(1, "release", { sha: LIVE }), JOBS.green],
      ),
      wake,
    });
    assert.equal(d.action, "dispatch");
  });

  it("a re-run of the release itself counts from its last attempt, not from its creation", async () => {
    const rerun = {
      ...run(2, "release", { auto: true, conclusion: "failure" }),
      created_at: "2026-12-14T11:00:00Z",
      run_started_at: "2026-12-14T12:00:00Z",
    };
    const h = history([rerun, JOBS.preflightFailed]);
    for (const [at, action] of [
      ["2026-12-14T11:30:00Z", "none"],
      ["2026-12-14T12:30:00Z", "dispatch"],
    ])
      assert.equal(
        (await decide({ ...h, wake: closed(SHA, at) })).action,
        action,
      );
  });

  it("a release that succeeded but is not yet read as live is never dispatched again by its own end", async () => {
    const d = await decide({
      ...history([run(2, "release", { auto: true }), JOBS.green]),
      wake: released(2),
    });
    assert.equal(d.action, "none");
  });

  it("the hold after a rollback is announced by a release's end and by the candidate's runs, not by other wake-ups", async () => {
    const failed = [
      run(2, "release", { auto: true, sha: OLD, conclusion: "failure" }),
      JOBS.rolledBack,
    ];
    const rollback = run(3, "rollback", { sha: LIVE });
    for (const h of [
      history(failed),
      history([open(rollback), []], failed),
      history([rollback, []], failed),
    ])
      for (const [wake, notify] of [
        [released(2), true],
        [closed(SHA), true],
        [closed(OLD), false],
        [wakeOf(null), false],
      ]) {
        const d = await decide({ ...h, wake });
        assert.equal(d.action, "hold");
        assert.equal(d.notify, notify, JSON.stringify(wake));
      }
  });
});

/**
 * #4761 — the events of one release lane in any order, each decided on the state
 * GitHub would show at that moment; a dispatch becomes an open run of the candidate.
 */
describe("the lane, event by event (#4761)", () => {
  const lane = () => {
    const s = {
      candidate: LIVE,
      live: LIVE,
      ci: {},
      runs: [[run(1, "release", { sha: LIVE }), JOBS.green]],
      clock: 10,
      dispatched: [],
      notices: 0,
    };
    const at = () => `2026-12-10T00:00:${++s.clock}Z`;
    const wakeUp = async (wake) => {
      const d = await decideAutoDeploy({
        candidate: {
          sha: s.candidate,
          relation: s.candidate === s.live ? "live" : "ahead",
          unreadable: null,
        },
        wake,
        readCi: async () => CI[s.ci[s.candidate] ?? "empty"],
        readRuns: async () => s.runs.map(([r]) => r),
        readJobs: history(...s.runs).readJobs,
      });
      if (d.notify) s.notices++;
      if (d.action === "dispatch") {
        s.dispatched.push(d.sha);
        const r = run(++s.clock, "release", { auto: true, sha: d.sha });
        s.runs.push([open(r), []]);
      }
      return d;
    };
    return {
      s,
      ci: (sha, state) => {
        s.ci[sha] = state;
        return wakeUp(closed(sha, at()));
      },
      stage: (sha) => {
        s.candidate = sha;
        return wakeUp(closed(sha, at()));
      },
      /** The running release ends, whatever its outcome, and wakes the trigger. */
      end: async (kind) => {
        const last = s.runs.at(-1);
        const ok = kind === "green";
        last[0] = {
          ...last[0],
          status: "completed",
          conclusion: ok ? "success" : "failure",
        };
        last[1] = JOBS[kind];
        if (ok) s.live = parseDeployRunTitle(last[0].display_title).sha;
        return wakeUp(released(last[0].id));
      },
    };
  };

  it("the stage suite first, CI last: waits, then CI's end dispatches (the 2026-12-14 incident)", async () => {
    const l = lane();
    l.s.ci[SHA] = "pending";
    assert.equal((await l.stage(SHA)).action, "none");
    await l.ci(SHA, "green");
    assert.deepEqual([l.s.dispatched, l.s.notices], [[SHA], 0]);
  });

  it("CI first, the stage suite last: one dispatch", async () => {
    const l = lane();
    assert.equal((await l.ci(SHA, "green")).action, "none");
    await l.stage(SHA);
    assert.deepEqual(l.s.dispatched, [SHA]);
  });

  it("CI red: one notice and no dispatch, whatever else ends; the green re-run dispatches", async () => {
    const l = lane();
    l.s.ci[SHA] = "pending";
    await l.stage(SHA);
    await l.ci(SHA, "red");
    await l.ci(OLD, "green");
    await l.ci(OLD, "red");
    assert.deepEqual([l.s.dispatched, l.s.notices], [[], 1]);
    await l.ci(SHA, "green");
    assert.deepEqual([l.s.dispatched, l.s.notices], [[SHA], 1]);
  });

  it("two close events: one dispatch, while the release runs and after it was refused", async () => {
    const l = lane();
    l.s.ci[SHA] = "green";
    await l.stage(SHA);
    await l.ci(SHA, "green");
    assert.deepEqual(l.s.dispatched, [SHA]);
    assert.equal((await l.end("preflightFailed")).action, "none");
    await l.ci(OLD, "green");
    assert.deepEqual([l.s.dispatched, l.s.notices], [[SHA], 0]);
  });

  it("A refused: its end never dispatches A again, and its own notice is the pre-flight's", async () => {
    const l = lane();
    l.s.ci[SHA] = "green";
    await l.stage(SHA);
    assert.equal((await l.end("preflightFailed")).action, "none");
    assert.deepEqual([l.s.dispatched, l.s.notices], [[SHA], 0]);
  });

  it("A failed after its pre-flight and before its swap: its end announces it once and never dispatches A again", async () => {
    for (const kind of [
      "driverNeverStarted",
      "driverRefused",
      "lostNotStarted",
      "preSwap",
      "cancelledBeforeDriver",
    ]) {
      const l = lane();
      l.s.ci[SHA] = "green";
      await l.stage(SHA);
      const d = await l.end(kind);
      assert.deepEqual([d.action, d.notify], ["hold", true], kind);
      assert.match(d.text, /до замены/);
      assert.match(d.text, /example\.test\/run/);
      await l.ci(OLD, "green");
      assert.deepEqual([l.s.dispatched, l.s.notices], [[SHA], 1], kind);
    }
  });

  it("an operator's release that failed before its swap is not announced by the trigger", async () => {
    const d = await decide({
      ...history([run(2, "release", { conclusion: "failure" }), JOBS.preSwap]),
      wake: released(2),
    });
    assert.deepEqual([d.action, d.notify], ["none", false]);
  });

  it("B turns green while A runs, A never reaches its swap: A's end dispatches B once, and B's own refusal nothing", async () => {
    for (const kind of [
      "preflightFailed",
      "driverNeverStarted",
      "driverRefused",
      "preSwap",
    ]) {
      const l = lane();
      l.s.ci[OLD] = "green";
      await l.stage(OLD);
      l.s.ci[SHA] = "green";
      assert.equal((await l.stage(SHA)).action, "none", kind);
      assert.equal((await l.end(kind)).action, "dispatch", kind);
      assert.equal((await l.end("preflightFailed")).action, "none", kind);
      assert.deepEqual([l.s.dispatched, l.s.notices], [[OLD, SHA], 0], kind);
    }
  });

  it("B turns green while A runs, A fails after its swap: A's end holds B with one notice", async () => {
    for (const kind of ["rolledBack", "notify", "unobserved"]) {
      const l = lane();
      l.s.ci[OLD] = "green";
      await l.stage(OLD);
      l.s.ci[SHA] = "green";
      await l.stage(SHA);
      const d = await l.end(kind);
      assert.deepEqual([d.action, d.notify], ["hold", true], kind);
      await l.ci(OLD, "green");
      assert.deepEqual([l.s.dispatched, l.s.notices], [[OLD], 1], kind);
    }
  });

  it("B turns green while A is being released: A's healthy end dispatches B, and B's end stops", async () => {
    const l = lane();
    l.s.ci[OLD] = "green";
    await l.stage(OLD);
    l.s.ci[SHA] = "pending";
    await l.stage(SHA);
    assert.equal((await l.ci(SHA, "green")).action, "none");
    await l.end("green");
    assert.deepEqual(l.s.dispatched, [OLD, SHA]);
    assert.equal((await l.end("green")).action, "none");
    assert.deepEqual([l.s.dispatched, l.s.notices], [[OLD, SHA], 0]);
  });

  it("5127: frequent merges: a replaced commit ends in silence, and each commit the stage passed is judged by the CI of its own run", async () => {
    const l = lane();
    const [A, B, C, D] = ["a", "b", "c", "d"].map((c) => c.repeat(40));
    // B and C wait behind A and are replaced: cancelled with no job and no stage-suite,
    // while no candidate exists, while A is one, and while A's release runs.
    const replaced = async (sha) => {
      const d = await l.ci(sha, "replaced");
      assert.deepEqual([d.action, d.notify], ["none", false]);
    };
    await replaced(B);
    l.s.ci[A] = "pending";
    l.s.candidate = A;
    await replaced(C);
    assert.deepEqual(l.s.dispatched, []);
    // The whole run of A ends: stage and CI are both of A.
    await l.ci(A, "green");
    await replaced(B);
    l.s.ci[D] = "pending";
    await l.stage(D);
    await l.end("green");
    await l.ci(D, "green");
    assert.deepEqual([l.s.dispatched, l.s.notices], [[A, D], 0]);
  });

  it("a release that failed after its swap holds every later commit", async () => {
    const l = lane();
    l.s.ci[OLD] = "green";
    await l.stage(OLD);
    await l.end("rolledBack");
    l.s.ci[SHA] = "green";
    const d = await l.stage(SHA);
    assert.deepEqual([d.action, d.notify], ["hold", true]);
    assert.deepEqual(l.s.dispatched, [OLD]);
  });
});

describe("wakeOf and settleWakingRun (#4761)", () => {
  it("reads the tested SHA: the run's head_sha; a run started by workflow_run tested none", () => {
    const at = "2026-12-14T11:16:02Z";
    const payload = (event) => ({
      workflow_run: { event, head_sha: SHA, updated_at: at },
    });
    // A Main candidate run carries the images, the CI and the stage suite of its head_sha.
    for (const event of ["push", "schedule", "workflow_dispatch"])
      assert.deepEqual(wakeOf(payload(event)), closed(SHA, at), event);
    // It attaches to the `main` head of its moment, as a stage run did before #5127.
    assert.equal(wakeOf(payload("workflow_run")).sha, null);
  });

  it("reads the deploy run id of a dispatch; a hand dispatch names nothing", () => {
    assert.equal(wakeOf({ inputs: { "deploy-run": "42" } }).deployRunId, 42);
    for (const p of [
      null,
      {},
      { inputs: null },
      { inputs: { "deploy-run": "x" } },
    ])
      assert.equal(wakeOf(p).deployRunId, null);
  });

  const r = open(run(7, "release"));
  const jobs = (...entries) =>
    [["deploy", "completed", "success"], ...entries].map(
      ([name, status, conclusion]) => ({ name, status, conclusion }),
    );

  it("the waking run is over once every job but the wake-up has ended", () => {
    const wake = [WAKE_JOB, "in_progress", null];
    const s = settleWakingRun(r, jobs(wake));
    assert.deepEqual([s.status, s.conclusion], ["completed", "success"]);
    const digest = ["digest / digest", "completed", "failure"];
    assert.equal(settleWakingRun(r, jobs(wake, digest)).conclusion, "failure");
  });

  it("a run still at work, or one with no wake-up job, stays open", () => {
    for (const j of [
      [],
      jobs(),
      jobs([WAKE_JOB, "queued", null], ["bake", "in_progress", null]),
    ])
      assert.equal(settleWakingRun(r, j), r);
  });
});

describe("readCiVerdict and awaitDispatchedRun (#4761)", () => {
  const board = (status, conclusion) => ({
    checkRuns: [{ name: "ci", status, conclusion, check_suite_id: 1 }],
    workflowRuns: [{ path: ".github/workflows/ci.yml", check_suite_id: 1 }],
  });

  it("reads a pending board again, a bounded number of times, and a settled one once", async () => {
    const pending = board("in_progress", null);
    const green = board("completed", "success");
    for (const [boards, state, reads] of [
      [[green], "green", 1],
      [[board("completed", "failure")], "red", 1],
      [[pending, green], "green", 2],
      [[pending, pending, pending, pending, green], "pending", 4],
    ]) {
      let n = 0;
      const v = await readCiVerdict({
        sha: SHA,
        repo: "o/r",
        fetchBoard: () => boards[n++],
        sleep: async () => {},
      });
      assert.deepEqual([v.state, n], [state, reads]);
    }
  });

  it("waits for a newer release run of the SHA, through a failed read, and gives up in bounds", async () => {
    const answers = [
      async () => [run(2, "release", { auto: true })],
      async () => {
        throw new Error("HTTP 502");
      },
      async () => [run(3, "release", { sha: OLD }), run(4, "rollback")],
      async () => [run(5, "release", { auto: true })],
    ];
    let n = 0;
    const args = {
      sha: SHA,
      after: 2,
      readRuns: () => answers[n++](),
      sleep: async () => {},
    };
    assert.equal((await awaitDispatchedRun(args)).id, 5);
    n = 0;
    assert.equal(await awaitDispatchedRun({ ...args, polls: 3 }), null);
  });
});

describe("releaseRunEvent and parseDeployRunTitle", () => {
  it("a green release, a pre-flight refusal and a pre-swap decision are no event", () => {
    for (const kind of [
      "green",
      "preflightFailed",
      "preSwap",
      "driverNeverStarted",
      "driverRefused",
      "lostNotStarted",
      "cancelledBeforeStart",
      "cancelledBeforeDriver",
    ])
      assert.equal(releaseRunEvent(JOBS[kind]), null, kind);
  });

  it("a cancelled release is an event unless its jobs prove the driver never started", () => {
    const bare = { ...job("deploy", "cancelled"), run_attempt: 1 };
    for (const [why, deploy] of [
      ["the driver ran", deployJob("cancelled")],
      ["cancelled in the driver step", deployJob("cancelled", "cancelled")],
      ["the driver step has no conclusion", deployJob("cancelled", null)],
      [
        "the poll of a lost start was cancelled",
        job("deploy", "cancelled", [
          [DRIVER_STEP, "success"],
          [NOT_STARTED_STEP, "skipped"],
        ]),
      ],
      ["it had a runner, its steps are unread", { ...bare, runner_id: 7 }],
      ["whether it had a runner is unread", bare],
      [
        "its steps do not name the driver",
        job("deploy", "cancelled", [["Set up job", "success"]]),
      ],
    ])
      for (const ar of [job("auto-rollback", "cancelled"), SKIPPED_ROLLBACK])
        assert.ok(
          releaseRunEvent([deploy, job("bake", "cancelled"), ar]),
          `${why}, auto-rollback ${ar.conclusion}`,
        );
    assert.ok(
      releaseRunEvent([job("auto-rollback", "cancelled")]),
      "no deploy job listed",
    );
  });

  it("every other auto-rollback record, and an unobserved driver, is an event", () => {
    for (const kind of [
      "rolledBack",
      "notify",
      "bakeRedNotify",
      "dispatchFailed",
      "failedBeforeDecide",
      "crashedInDecide",
      "unobserved",
    ])
      assert.ok(releaseRunEvent(JOBS[kind]), kind);
  });

  it("5267: a second machine that did not finish its watch holds like an unfinished bake", async () => {
    for (const kind of ["secondGreen", "oneMachine"])
      assert.equal(releaseRunEvent(JOBS[kind]), null, kind);
    assert.ok(releaseRunEvent(JOBS.unconfirmed));
    for (const ended of ["failure", "cancelled", "timed_out", null]) {
      const lost = (rollback) => [
        deployJob("success"),
        job("bake", "success"),
        job("bake-again", ended),
        rollback,
      ];
      assert.match(releaseRunEvent(lost(SKIPPED_ROLLBACK)), /bake-again/);
      // Not even a decision «none» makes an unfinished watch good.
      assert.ok(
        releaseRunEvent(
          lost(autoRollback("success", "success", "skipped", "skipped")),
        ),
      );
      const d = await decide(
        history([
          run(1, "release", { auto: true, sha: OLD, conclusion: "failure" }),
          lost(SKIPPED_ROLLBACK),
        ]),
      );
      assert.equal(d.action, "hold", String(ended));
    }
  });

  it("5267: the walk over attempts ends only at one whose watch ended well on the last machine", () => {
    const attempt = (n, jobs) => jobs.map((j) => ({ ...j, run_attempt: n }));
    // Attempt 1 went wrong; attempt 2 watched again.
    for (const good of ["secondGreen", "oneMachine"])
      assert.equal(
        releaseRunEvent([
          ...attempt(1, JOBS.unconfirmed),
          ...attempt(2, JOBS[good]),
        ]),
        null,
        good,
      );
    assert.ok(
      releaseRunEvent([
        ...attempt(1, JOBS.unconfirmed),
        ...attempt(2, [
          deployJob("success"),
          job("bake", "success"),
          job("bake-again", "cancelled"),
          SKIPPED_ROLLBACK,
        ]),
      ]),
    );
  });

  it("a re-run is judged by every attempt: one that never reached the driver proves nothing about an earlier one", () => {
    const attempts = (...kinds) =>
      kinds.flatMap((kind, i) =>
        JOBS[kind].map((j) => ({ ...j, run_attempt: i + 1 })),
      );
    const untouched = [
      "preflightFailed",
      "driverNeverStarted",
      "driverRefused",
      "lostNotStarted",
      "cancelledBeforeStart",
      "cancelledBeforeDriver",
      "preSwap",
    ];
    for (const last of untouched) {
      for (const first of ["unobserved", "notify", "rolledBack"]) {
        const jobs = attempts(first, last);
        assert.ok(releaseRunEvent(jobs), `${first}, then ${last}`);
        assert.ok(releaseRunEvent(jobs.reverse()), "in any order");
        assert.ok(releaseRunEvent(attempts(first, last, last)));
      }
      for (const first of [...untouched, "green"])
        assert.equal(releaseRunEvent(attempts(first, last)), null);
      // A re-run that released the SHA answers for what went wrong before it.
      assert.equal(releaseRunEvent(attempts("notify", "green")), null);
    }
    assert.ok(releaseRunEvent(attempts("green", "notify")));
    // `already-succeeded`: the SHA was not baked again, the red bake stands.
    const unbaked = [deployJob("success"), job("bake", "skipped")].map((j) => ({
      ...j,
      run_attempt: 2,
    }));
    assert.ok(releaseRunEvent([...attempts("bakeRedNotify"), ...unbaked]));
    assert.equal(releaseRunEvent([...attempts("green"), ...unbaked]), null);
  });

  it("the waking run and its notice are read from the last attempt", async () => {
    const jobs = [
      { ...job("deploy", "failure"), status: "completed", run_attempt: 1 },
      { ...job("deploy", "success"), status: "completed", run_attempt: 2 },
      { ...job(WAKE_JOB, null), status: "in_progress", run_attempt: 2 },
    ];
    const r = settleWakingRun(open(run(2, "release")), jobs);
    assert.deepEqual([r.status, r.conclusion], ["completed", "success"]);
    const refused = [
      ...JOBS.preSwap.map((j) => ({ ...j, run_attempt: 1 })),
      ...JOBS.preflightFailed.map((j) => ({ ...j, run_attempt: 2 })),
    ];
    const d = await decide({
      ...history([
        run(2, "release", { auto: true, conclusion: "failure" }),
        refused,
      ]),
      wake: released(2),
    });
    assert.deepEqual([d.action, d.notify], ["none", false]);
  });

  it("reads the mode, the trigger's mark and the target SHA from the run title", () => {
    assert.deepEqual(parseDeployRunTitle(`Deploy prod release auto ${SHA}`), {
      mode: "release",
      auto: true,
      sha: SHA,
    });
    assert.deepEqual(parseDeployRunTitle(`Deploy prod rollback ${LIVE}`), {
      mode: "rollback",
      auto: false,
      sha: LIVE,
    });
    assert.equal(parseDeployRunTitle(`Deploy prod release ${SHA}x`), null);
    assert.equal(parseDeployRunTitle(undefined), null);
  });
});

describe("readAutoDeployFacts", () => {
  it("reads the lane candidate, the deploy-prod runs and a run's jobs through gh", async () => {
    const spawn = async (cmd, args) => {
      assert.equal(cmd, "gh");
      const pathArg = args.find((a) => a.startsWith("repos/"));
      if (pathArg.startsWith("repos/o/r/deployments?"))
        return JSON.stringify({ id: 9, sha: LIVE });
      if (pathArg.startsWith("repos/o/r/deployments/9/statuses"))
        return "success\n";
      if (pathArg.startsWith("repos/o/r/commits?sha=main"))
        return [
          JSON.stringify({ sha: SHA, parents: [LIVE] }),
          JSON.stringify({ sha: LIVE, parents: [] }),
        ].join("\n");
      if (pathArg === `repos/o/r/commits/${SHA}/status?per_page=100`)
        return "success\n";
      if (pathArg.startsWith(`repos/o/r/commits/${LIVE}/status`)) return "";
      if (
        pathArg.startsWith("repos/o/r/actions/workflows/deploy-prod.yml/runs")
      )
        return JSON.stringify(run(7, "release", { sha: LIVE }));
      if (pathArg.startsWith("repos/o/r/actions/runs/7/jobs")) {
        // What tells a job that never started from one whose steps are unread.
        assert.match(args.at(-1), /\brunner_id, run_attempt\b/);
        // A re-run: the earlier attempts too, however many pages.
        assert.ok(args.includes("--paginate"));
        assert.match(args.join(" "), /[?&]filter=all\b/);
        return JOBS.green.map((j) => JSON.stringify(j)).join("\n");
      }
      throw new Error(`unexpected gh ${pathArg}`);
    };
    const f = await readAutoDeployFacts("o/r", { spawn });
    const deployRuns = await f.readRuns();
    assert.deepEqual(f.candidate.sha, SHA);
    assert.equal(f.candidate.relation, "ahead");
    assert.equal(deployRuns.length, 1);
    assert.equal(deployRuns[0].conclusion, "success");
    assert.deepEqual(await f.readJobs(7), JOBS.green);
    const d = await decideAutoDeploy({ ...f, readCi: async () => CI.green });
    assert.equal(d.action, "dispatch");
  });

  it("4761: reads the deploy-prod runs once, after the CI verdict", async () => {
    const order = [];
    const spawn = async (_cmd, [, p]) => {
      if (p.includes("/deployments?"))
        return JSON.stringify({ id: 9, sha: LIVE });
      if (p.includes("/deployments/9/")) return "success";
      if (p.includes("/commits?"))
        return [
          JSON.stringify({ sha: SHA, parents: [LIVE] }),
          JSON.stringify({ sha: LIVE, parents: [] }),
        ].join("\n");
      if (p.includes("/status?")) return "success";
      assert.ok(p.includes("/workflows/deploy-prod.yml/runs"), p);
      order.push("runs");
      return JSON.stringify(run(7, "rollback", { sha: LIVE }));
    };
    const readVerdict = async () => {
      order.push("ci");
      return CI.green;
    };
    const d = await decideAutoDeploy(
      await readAutoDeployFacts("o/r", { spawn, readVerdict }),
    );
    assert.equal(d.action, "hold");
    assert.deepEqual(order, ["ci", "runs"]);
  });

  it("4761: the run that woke it no longer holds the lane; any other open run does", async () => {
    let bakeReads = 0;
    const spawn = async (_cmd, [, p]) => {
      if (p.includes("/deployments?"))
        return JSON.stringify({ id: 9, sha: LIVE });
      if (p.includes("/deployments/9/")) return "success";
      if (p.includes("/commits?"))
        return [
          JSON.stringify({ sha: SHA, parents: [LIVE] }),
          JSON.stringify({ sha: LIVE, parents: [] }),
        ].join("\n");
      if (p.includes("/status?")) return "success";
      if (p.includes("/workflows/deploy-prod.yml/runs"))
        return JSON.stringify(open(run(7, "release", { sha: LIVE })));
      return [
        ...JOBS.green.map((j) => ({
          ...j,
          // The first read still lists the ended bake as running.
          status:
            j.name === "bake" && bakeReads++ === 0
              ? "in_progress"
              : "completed",
        })),
        { name: WAKE_JOB, status: "in_progress", conclusion: null },
      ]
        .map((j) => JSON.stringify(j))
        .join("\n");
    };
    for (const [id, action] of [
      [7, "dispatch"],
      [6, "none"],
    ]) {
      const f = await readAutoDeployFacts("o/r", {
        wake: released(id),
        sleep: async () => {},
        spawn,
      });
      const d = await decideAutoDeploy({ ...f, readCi: async () => CI.green });
      assert.equal(d.action, action, String(id));
    }
  });
});

describe("the notice", () => {
  it("a hold names the SHA and the reason", () => {
    const t = buildAutoDeployNotice({ sha: SHA, action: "hold", text: "why" });
    assert.match(t, /^автодеплой: релиз aaaaaaaaaaaa не запущен\nwhy$/);
  });

  it("a failed dispatch asks for a manual release", () => {
    const t = buildAutoDeployNotice({
      sha: SHA,
      action: "dispatch",
      dispatch: "failure",
      text: "",
    });
    assert.match(t, /не запустился/);
  });

  it("4761: a dispatched run that never appeared is not called a failed dispatch; an unread candidate has no SHA", () => {
    const t = buildAutoDeployNotice({
      sha: SHA,
      action: "dispatch",
      dispatch: "success",
      visible: "failure",
    });
    assert.match(t, /не появился/);
    assert.equal(/не запустился/.test(t), false);
    assert.match(
      buildAutoDeployNotice({ sha: "", action: "hold", text: "why" }),
      /^автодеплой: релиз не запущен\nwhy$/,
    );
  });

  it("4761: a refusal names the failed step and its one-line reason, bounded", () => {
    const step = refusedStep([
      {
        name: "preflight",
        conclusion: "failure",
        steps: [
          { name: "Check the SHA", conclusion: "success" },
          { name: "Runner pre-flight", conclusion: "failure" },
          { name: "Rollback pre-flight", conclusion: "skipped" },
        ],
      },
    ]);
    assert.equal(step, "Runner pre-flight");
    const t = buildRefusalNotice({
      sha: SHA,
      step,
      refusal: `ci: CI is RED\n${"x".repeat(900)}`,
      url: "https://example.test/run/1",
    });
    assert.match(
      t,
      /отклонил релиз aaaaaaaaaaaa — Runner pre-flight: ci: CI is RED x/,
    );
    assert.ok(t.length < 700);
    // #5088: a rollback the automatic rollback dispatched, refused by its pre-flight.
    const back = buildRefusalNotice({
      mode: "rollback",
      sha: SHA,
      step: "Rollback pre-flight",
      refusal: "migrations: 0092_x.sql (rollback-unsafe — y)",
      url: "https://example.test/run/2",
    });
    assert.match(
      back,
      /^автооткат прода не начался: pre-flight отклонил откат на aaaaaaaaaaaa — Rollback pre-flight: migrations: 0092_x\.sql/,
    );
    assert.match(back, /решение за владельцем/);
    assert.doesNotMatch(back, /автодеплой|зелёный main/);
    // A lost runner leaves no failed step; unread jobs leave neither.
    assert.equal(
      refusedStep([{ name: "preflight", conclusion: "cancelled", steps: [] }]),
      "pre-flight cancelled",
    );
    assert.equal(refusedStep([]), null);
  });

  it("posts through the webhook; none configured is skipped green", async () => {
    const posted = [];
    const logs = [];
    await runAutoDeployNotice({
      webhook: "https://hook.example.test",
      post: async (a) => posted.push(a),
      log: (l) => logs.push(l),
      sha: SHA,
      action: "hold",
      text: "why",
    });
    assert.equal(posted.length, 1);
    assert.equal(posted[0].webhook, "https://hook.example.test");
    await runAutoDeployNotice({
      webhook: "",
      post: async () => assert.fail("posted"),
      log: (l) => logs.push(l),
      sha: SHA,
      action: "hold",
      text: "why",
    });
    assert.match(logs.at(-1), /not configured/);
  });
});

describe("POLICY_QUOTE and parseArgs", () => {
  it("the quote cites the policy, so the Deployment record does", () => {
    assert.match(POLICY_QUOTE, /continuous deployment/);
    assert.match(POLICY_QUOTE, /§10\.12/);
    assert.match(POLICY_QUOTE, /AUTO_DEPLOY=on/);
  });

  it("the quote releases no migration — the pre-flight holds an unregistered held one the trigger dispatches (#4704)", async () => {
    const dir = fileURLToPath(
      new URL("../../apps/api/drizzle/", import.meta.url),
    );
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql"));
    assert.ok(files.length > 0, "the api migrations are found");
    const file = files.at(-1).replace(/^(\d+)/, (n) => String(Number(n) + 1));
    const res = await migrationGuard({
      list: () => [
        { file, status: "A", sql: `ALTER TABLE "p" DROP COLUMN "x";` },
      ],
      register: () => ({}),
      // The guard takes no quote: a release quote never decides a migration.
      ownerQuote: `${POLICY_QUOTE} ${file}`,
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /migration-review\.json/);
  });

  it("admits each command's flags only and a full SHA", () => {
    assert.deepEqual(parseArgs(["decide", "--event", "e.json"]), {
      command: "decide",
      flags: { event: "e.json" },
    });
    assert.equal(parseArgs(["decide"]).error, undefined);
    assert.match(
      parseArgs(["refusal-notice", "--sha", "abc"]).error,
      /full 40-hex/,
    );
    assert.match(
      parseArgs(["await-run", "--sha", SHA, "--after", ""]).error,
      /run id/,
    );
    assert.equal(
      parseArgs(["notice", "--sha", "", "--action", "hold"]).error,
      undefined,
    );
    assert.match(parseArgs(["decide", "--text", "x"]).error, /does not take/);
    assert.match(parseArgs(["nope"]).error, /unknown command/);
    assert.equal(
      parseArgs([
        "notice",
        "--sha",
        SHA,
        "--action",
        "hold",
        "--text",
        "x",
        "--dispatch",
        "skipped",
      ]).error,
      undefined,
    );
  });
});
