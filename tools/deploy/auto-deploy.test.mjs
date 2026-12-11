import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DECIDE_STEP,
  DRIVER_STEP,
  NOTICE_STEP,
  POLICY_QUOTE,
  ROLLBACK_DISPATCH_STEP,
  buildAutoDeployNotice,
  decideAutoDeploy,
  deployHold,
  parseArgs,
  parseDeployRunTitle,
  readAutoDeployFacts,
  releaseRunEvent,
  runAutoDeployNotice,
} from "./auto-deploy.mjs";
import { migrationGuard } from "./migration-guard.mjs";

/**
 * #4651 — the AUTO_DEPLOY trigger (release-cycle spec §10.12 item 3, skill
 * run-prod-deploy): the candidate rule, the dispatch guard (a), the hold after a
 * release that went wrong or any rollback (b) and the notice.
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

const decide = (over = {}) =>
  decideAutoDeploy({
    sha: SHA,
    candidate: { sha: SHA, relation: "ahead", unreadable: null },
    ...history([run(1, "release", { sha: LIVE }), JOBS.green]),
    ...over,
  });

const RESUME = [/фикс или ревёрт/, /вручную/, /продолжится сам/];

describe("decideAutoDeploy — the candidate", () => {
  it("dispatches this run's SHA when it is the releasable lane candidate", async () => {
    const d = await decide();
    assert.equal(d.action, "dispatch");
    assert.equal(d.sha, SHA);
  });

  it("dispatches nothing when the candidate is another SHA — a newer stage run decides", async () => {
    for (const candidate of [
      { sha: OLD, relation: "ahead", unreadable: null },
      { sha: null, relation: null, unreadable: null },
    ]) {
      const d = await decide({ candidate });
      assert.equal(d.action, "none", JSON.stringify(candidate));
    }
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
  it("holds while any deploy-prod run is unfinished, in any mode", async () => {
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
    for (const kind of ["preSwap", "preflightFailed", "driverNeverStarted"]) {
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

describe("releaseRunEvent and parseDeployRunTitle", () => {
  it("a green release, a pre-flight refusal and a pre-swap decision are no event", () => {
    for (const kind of [
      "green",
      "preflightFailed",
      "preSwap",
      "driverNeverStarted",
    ])
      assert.equal(releaseRunEvent(JOBS[kind]), null, kind);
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
      const pathArg = args[1];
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
      if (pathArg.startsWith("repos/o/r/actions/runs/7/jobs"))
        return JOBS.green.map((j) => JSON.stringify(j)).join("\n");
      throw new Error(`unexpected gh ${pathArg}`);
    };
    const f = await readAutoDeployFacts("o/r", { spawn });
    assert.deepEqual(f.candidate.sha, SHA);
    assert.equal(f.candidate.relation, "ahead");
    assert.equal(f.deployRuns.length, 1);
    assert.equal(f.deployRuns[0].conclusion, "success");
    assert.deepEqual(await f.readJobs(7), JOBS.green);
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
    assert.deepEqual(parseArgs(["decide", "--sha", SHA]), {
      command: "decide",
      flags: { sha: SHA },
    });
    assert.match(parseArgs(["decide", "--sha", "abc"]).error, /full 40-hex/);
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
