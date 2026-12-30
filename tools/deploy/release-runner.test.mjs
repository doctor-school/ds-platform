// tools/deploy/release-runner.test.mjs — the release workflow's runner entry
// (#3158; spec 2026-10-16-release-pipeline-off-workstation §3 item 3). `node --test`
// (pnpm test:tools).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { POLICY_QUOTE } from "./auto-deploy.mjs";
import { buildDeploymentPayload } from "./deployment-record.mjs";
import { IMAGE_REGISTRY, RECORDED_IMAGE_NAMES } from "./lib/registry.mjs";
import { retryingFetch } from "./lib/retrying-fetch.mjs";
import {
  PREFLIGHT_ORDER,
  REDEPLOY_PREFLIGHT_ORDER,
  ROLLBACK_PREFLIGHT_ORDER,
  buildRollbackNotice,
  liveProdShaViaGh,
  FAILURE_REASON_MAX,
  parseRunnerArgs,
  releaseFailure,
  releaseStatusLine,
  preflightChecks,
  redeployPreflightChecks,
  refusalOutput,
  reportRecord,
  rollbackNeedsParser,
  rollbackPreflightChecks,
  rollbackVerdict,
  runPreflight,
  runRecord,
  runRedeployRecord,
  runRollbackNotice,
  runRollbackRecord,
  stageSuiteProblem,
  successRecordExistsViaGh,
  unservedViaRegistry,
} from "./release-runner.mjs";

const SHA = "a".repeat(40);
const PREV = "b".repeat(40);

describe("parseRunnerArgs", () => {
  it("reads preflight --sha", () => {
    assert.deepEqual(parseRunnerArgs(["preflight", "--sha", SHA]), {
      command: "preflight",
      sha: SHA,
    });
  });

  it("reads record --sha --state --previous-sha", () => {
    assert.deepEqual(
      parseRunnerArgs([
        "record",
        "--sha",
        SHA,
        "--state",
        "failed",
        "--previous-sha",
        PREV,
      ]),
      {
        command: "record",
        sha: SHA,
        state: "failed",
        previousSha: PREV,
        failure: null,
      },
    );
  });

  it("reads record --state unknown (the runner lost contact with the driver)", () => {
    assert.equal(
      parseRunnerArgs(["record", "--sha", SHA, "--state", "unknown"]).state,
      "unknown",
    );
  });

  it("an empty --previous-sha means no basis (the box reported none)", () => {
    assert.equal(
      parseRunnerArgs([
        "record",
        "--sha",
        SHA,
        "--state",
        "succeeded",
        "--previous-sha",
        "",
      ]).previousSha,
      null,
    );
  });

  it("refuses a short or non-hex sha, an unknown command and an unknown state", () => {
    assert.match(
      parseRunnerArgs(["preflight", "--sha", "abc"]).error,
      /full 40-hex/,
    );
    assert.match(parseRunnerArgs(["deploy", "--sha", SHA]).error, /command/);
    assert.match(
      parseRunnerArgs(["record", "--sha", SHA, "--state", "success"]).error,
      /succeeded\|failed\|unknown/,
    );
    assert.match(
      parseRunnerArgs([
        "record",
        "--sha",
        SHA,
        "--state",
        "failed",
        "--previous-sha",
        "zz",
      ]).error,
      /previous-sha/,
    );
  });

  it("has no escape-hatch flag: any unknown flag is refused", () => {
    for (const flag of [
      "--skip-ci-check",
      "--release-gate-exempt",
      "--skip-rehearsal",
      "--allow-live-broadcast",
      "--ref",
    ]) {
      assert.match(
        parseRunnerArgs(["preflight", "--sha", SHA, flag, "x"]).error,
        /unknown argument/,
        flag,
      );
    }
  });
});

describe("stageSuiteProblem", () => {
  const combined = (statuses) => ({ state: "pending", statuses });

  it("passes only a success `stage-suite` status", () => {
    assert.equal(
      stageSuiteProblem(
        combined([
          { context: "stage-suite", state: "success", description: "1 passed" },
        ]),
      ),
      null,
    );
  });

  it("refuses a missing check", () => {
    assert.match(
      stageSuiteProblem(combined([{ context: "other", state: "success" }])),
      /no `stage-suite` status/,
    );
    assert.match(stageSuiteProblem({}), /no `stage-suite` status/);
  });

  it("refuses a pending or red check, naming its state and description", () => {
    assert.match(
      stageSuiteProblem(
        combined([
          { context: "stage-suite", state: "failure", description: "3 failed" },
        ]),
      ),
      /`stage-suite` is failure: 3 failed/,
    );
    assert.match(
      stageSuiteProblem(
        combined([{ context: "stage-suite", state: "pending" }]),
      ),
      /is pending/,
    );
  });
});

describe("refusalOutput", () => {
  it("4761: hands on the gate and its reason as one bounded output line", () => {
    const out = refusalOutput({
      failed: "ci",
      reason: `CI still running\nsha=evil\n${"x".repeat(900)}`,
    });
    assert.match(out, /^refusal=ci: CI still running sha=evil x+…\n$/);
    assert.ok(out.length <= "refusal=".length + 301);
  });
});

describe("runPreflight", () => {
  const passing = (order, extra = {}) =>
    order.map((name) => ({
      name,
      run: async () => ({ line: `${name} ok`, ...(extra[name] ?? {}) }),
    }));

  it("the default checks run in the spec order", () => {
    const names = preflightChecks({ sha: SHA, repo: "o/r" }).map((c) => c.name);
    assert.deepEqual(names, PREFLIGHT_ORDER);
    assert.deepEqual(PREFLIGHT_ORDER, [
      "sha-in-main",
      "stage-suite",
      "ci",
      "release-gate",
      "migrations",
      "live-broadcast",
      "recorded-images",
      "registry-images",
    ]);
  });

  describe("migrations — the guard over the release gate's range (#4649)", () => {
    const BASIS = "c".repeat(40);
    const clearGate = async () => ({
      blockers: [],
      openBatched: [],
      openRequires: [],
      basisSha: BASIS,
    });
    const REGISTER = "apps/api/migration-review.json";
    // `register` is the register's text committed at SHA; the working tree is never read.
    const gitWith =
      (files, register = null) =>
      (args) => {
        if (args[0] === "diff") {
          assert.deepEqual(args.slice(3, 5), [BASIS, SHA]);
          return Object.keys(files)
            .map((f) => `A\tapps/api/drizzle/${f}`)
            .join("\n");
        }
        if (args[0] === "ls-tree") {
          assert.deepEqual(args, [
            "ls-tree",
            "--name-only",
            SHA,
            "--",
            REGISTER,
          ]);
          return register === null ? "" : `${REGISTER}\n`;
        }
        if (args[1] === `${SHA}:${REGISTER}`) return register;
        return files[args[1].split("/").at(-1)];
      };
    const run = async (opts) => {
      const checks = preflightChecks({
        sha: SHA,
        repo: "o/r",
        probeGate: clearGate,
        ...opts,
      });
      const out = {};
      for (const name of ["release-gate", "migrations"]) {
        try {
          out[name] = await checks.find((c) => c.name === name).run();
        } catch (e) {
          out[name] = e;
        }
      }
      return out;
    };
    const drop = { "0090_drop_legacy.sql": 'ALTER TABLE "p" DROP COLUMN "x";' };

    it("a non-contracting range passes and names the range", async () => {
      const out = await run({
        ownerQuote: "",
        git: gitWith({ "0090_t.sql": 'CREATE TABLE "t" ("id" int);' }),
      });
      assert.match(out.migrations.line, /1 migration\(s\) non-contracting/);
      assert.match(
        out.migrations.line,
        new RegExp(`${BASIS.slice(0, 12)}\\.\\.${SHA.slice(0, 12)}`),
      );
    });

    it("a held migration without a register entry at the target refuses — even when the quote names it", async () => {
      const out = await run({
        ownerQuote: "го в прод, 0090_drop_legacy ок",
        git: gitWith(drop),
      });
      assert.ok(out.migrations instanceof Error);
      assert.match(
        out.migrations.message,
        /0090_drop_legacy\.sql: .*DROP COLUMN/,
      );
      assert.match(out.migrations.message, /migration-review\.json/);
      assert.doesNotMatch(out.migrations.message, /owner_quote/);
    });

    it("the register entry committed at the target releases it, whatever the quote", async () => {
      const out = await run({
        ownerQuote: "Выпускай",
        git: gitWith(
          drop,
          JSON.stringify({
            "0090_drop_legacy.sql": {
              verdict: "rollback-unsafe",
              reason: "the old code still selects legacy",
            },
          }),
        ),
      });
      assert.match(
        out.migrations.line,
        /0090_drop_legacy\.sql: rollback-unsafe — the old code still selects legacy/,
      );
    });

    it("refuses when the release gate anchored no deployed SHA", async () => {
      const checks = preflightChecks({
        sha: SHA,
        repo: "o/r",
        git: gitWith(drop),
      });
      await assert.rejects(
        checks.find((c) => c.name === "migrations").run(),
        /no deployed SHA from the release gate/,
      );
    });
  });

  describe("rehearsal — rehearse_rollback is an operator's app-only release (#4694)", () => {
    const BASIS = "c".repeat(40);
    const clearGate = async () => ({
      blockers: [],
      openBatched: [],
      openRequires: [],
      basisSha: BASIS,
    });
    const gitWith = (files) => (args) => {
      if (args[0] === "diff") {
        assert.deepEqual(args.slice(3, 5), [BASIS, SHA]);
        return Object.keys(files)
          .map((f) => `A\tapps/api/drizzle/${f}`)
          .join("\n");
      }
      return files[args[1].split("/").at(-1)];
    };
    const rehearsal = async (opts) => {
      const checks = preflightChecks({
        sha: SHA,
        repo: "o/r",
        probeGate: clearGate,
        rehearse: true,
        ownerQuote: "го в прод, репетиция автоотката",
        git: gitWith({}),
        ...opts,
      });
      await checks.find((c) => c.name === "release-gate").run();
      return checks.find((c) => c.name === "rehearsal").run();
    };

    it("a rehearsal adds its check right after the migration guard; an ordinary release does not", () => {
      const names = (rehearse) =>
        preflightChecks({ sha: SHA, repo: "o/r", rehearse }).map((c) => c.name);
      assert.deepEqual(names(false), PREFLIGHT_ORDER);
      const at = PREFLIGHT_ORDER.indexOf("migrations") + 1;
      assert.deepEqual(names(true), [
        ...PREFLIGHT_ORDER.slice(0, at),
        "rehearsal",
        ...PREFLIGHT_ORDER.slice(at),
      ]);
    });

    it("an app-only range passes and names the range", async () => {
      const r = await rehearsal({});
      assert.match(r.line, /app-only/);
      assert.match(
        r.line,
        new RegExp(`${BASIS.slice(0, 12)}\\.\\.${SHA.slice(0, 12)}`),
      );
    });

    it("refuses a range carrying any migration file, an additive one too", async () => {
      await assert.rejects(
        rehearsal({
          git: gitWith({ "0090_t.sql": 'CREATE TABLE "t" ("id" int);' }),
        }),
        /0090_t\.sql/,
      );
    });

    it("refuses the auto-deploy trigger's quote — the trigger never rehearses", async () => {
      await assert.rejects(
        rehearsal({ ownerQuote: POLICY_QUOTE }),
        /trigger never rehearses/,
      );
    });

    it("refuses when the release gate anchored no deployed SHA", async () => {
      const checks = preflightChecks({
        sha: SHA,
        repo: "o/r",
        rehearse: true,
        ownerQuote: "го",
        git: gitWith({}),
      });
      await assert.rejects(
        checks.find((c) => c.name === "rehearsal").run(),
        /no deployed SHA from the release gate/,
      );
    });
  });

  it("all checks pass → ok, with the images run id", async () => {
    const lines = [];
    const res = await runPreflight({
      checks: passing(PREFLIGHT_ORDER, {
        "recorded-images": { imagesRunId: 42 },
      }),
      log: (l) => lines.push(l),
    });
    assert.deepEqual(res, { ok: true, imagesRunId: 42 });
    assert.equal(lines.length, PREFLIGHT_ORDER.length);
  });

  it("stops at the first refusal and runs nothing after it", async () => {
    const ran = [];
    const checks = PREFLIGHT_ORDER.map((name) => ({
      name,
      run: async () => {
        ran.push(name);
        if (name === "stage-suite") throw new Error("`stage-suite` is failure");
        return { line: "ok" };
      },
    }));
    const res = await runPreflight({ checks, log: () => {} });
    assert.equal(res.ok, false);
    assert.equal(res.failed, "stage-suite");
    assert.match(res.reason, /stage-suite/);
    assert.deepEqual(ran, ["sha-in-main", "stage-suite"]);
  });

  it("no images run id → refused (fail closed)", async () => {
    const res = await runPreflight({
      checks: passing(PREFLIGHT_ORDER),
      log: () => {},
    });
    assert.equal(res.ok, false);
    assert.equal(res.failed, "recorded-images");
  });
});

describe("runRecord", () => {
  const make = () => {
    const calls = [];
    return {
      calls,
      cut: (args) => {
        calls.push(["cut", args]);
        return { cut: true, tag: "release-2026.10.21-1" };
      },
      record: async (args) => {
        calls.push(["record", args]);
        return { ok: true, deploymentId: 9 };
      },
      recordedLive: async (sha) => {
        calls.push(["lookup", sha]);
        return false;
      },
      log: () => {},
    };
  };

  it("succeeded: the release cut first, then the success record with the quote and the basis", async () => {
    const deps = make();
    const res = await runRecord({
      sha: SHA,
      state: "succeeded",
      previousSha: PREV,
      ownerQuote: "катим",
      ...deps,
    });
    assert.equal(res.ok, true);
    assert.equal(res.recorded, "new");
    assert.deepEqual(
      deps.calls.map(([k]) => k),
      ["lookup", "cut", "record"],
    );
    assert.equal(deps.calls[0][1], SHA);
    assert.equal(deps.calls[1][1].targetSha, SHA);
    assert.deepEqual(
      { ...deps.calls[2][1], log: undefined, healthUrl: undefined },
      {
        prevSha: PREV,
        sha: SHA,
        state: "success",
        releaseTag: "release-2026.10.21-1",
        ownerQuote: "катим",
        failure: null,
        log: undefined,
        healthUrl: undefined,
      },
    );
  });

  it("succeeded with a failed cut: the record is untagged, never another SHA's newest tag (#3656)", async () => {
    const deps = make();
    deps.cut = (args) => {
      deps.calls.push(["cut", args]);
      return {
        cut: false,
        failed: true,
        reason: "release create refused (HTTP 403)",
      };
    };
    const lines = [];
    deps.log = (l) => lines.push(l);
    const res = await runRecord({
      sha: SHA,
      state: "succeeded",
      previousSha: PREV,
      ownerQuote: "катим",
      ...deps,
    });
    assert.equal(res.ok, true, "the cut alone never fails the step");
    assert.equal(deps.calls[2][1].releaseTag, null);
    assert.ok(lines.some((l) => /release NOT cut/.test(l)));
  });

  it("succeeded on an already-released SHA: the record names the tag at that SHA", async () => {
    const deps = make();
    deps.cut = () => ({
      cut: false,
      tag: "release-2026.10.20-1",
      reason: "deployed SHA already released (empty range)",
    });
    await runRecord({
      sha: SHA,
      state: "succeeded",
      previousSha: PREV,
      ownerQuote: "катим",
      ...deps,
    });
    assert.equal(deps.calls[1][1].releaseTag, "release-2026.10.20-1");
  });

  it("succeeded with a throwing cut: the record is untagged", async () => {
    const deps = make();
    deps.cut = () => {
      throw new Error("boom");
    };
    await runRecord({
      sha: SHA,
      state: "succeeded",
      previousSha: PREV,
      ownerQuote: "катим",
      ...deps,
    });
    assert.equal(deps.calls[1][1].releaseTag, null);
  });

  it("failed: no release cut, a failure record with the quote", async () => {
    const deps = make();
    await runRecord({
      sha: SHA,
      state: "failed",
      previousSha: null,
      ownerQuote: "катим",
      ...deps,
    });
    assert.deepEqual(
      deps.calls.map(([k]) => k),
      ["record"],
    );
    assert.equal(deps.calls[0][1].state, "failure");
    assert.equal(deps.calls[0][1].ownerQuote, "катим");
    assert.equal(deps.calls[0][1].releaseTag, null);
  });

  it("unknown (lost contact): no cut, no lookup, an `error` record with the quote", async () => {
    const deps = make();
    const res = await runRecord({
      sha: SHA,
      state: "unknown",
      previousSha: PREV,
      ownerQuote: "катим",
      ...deps,
    });
    assert.equal(res.recorded, "new");
    assert.deepEqual(
      deps.calls.map(([k]) => k),
      ["record"],
    );
    assert.equal(deps.calls[0][1].state, "error");
    assert.equal(deps.calls[0][1].ownerQuote, "катим");
    assert.equal(deps.calls[0][1].prevSha, PREV);
  });

  it("succeeded with the SHA's success already the newest record: no cut, no second record", async () => {
    const deps = make();
    const lines = [];
    deps.log = (l) => lines.push(l);
    deps.recordedLive = async (sha) => {
      deps.calls.push(["lookup", sha]);
      return true;
    };
    const res = await runRecord({
      sha: SHA,
      state: "succeeded",
      previousSha: PREV,
      ownerQuote: "катим",
      ...deps,
    });
    assert.deepEqual(res, { ok: true, recorded: "existing" });
    assert.deepEqual(
      deps.calls.map(([k]) => k),
      ["lookup"],
    );
    assert.ok(lines.some((l) => l.startsWith("↷ already recorded")));
  });

  // The production Deployments newest first, each `{id, sha, statuses}`; the fake
  // answers both the per-SHA list and the environment-wide list.
  const productionGh = (deployments) => (args) => {
    const p = args[1];
    const list = /^repos\/[^/]+\/[^/]+\/deployments\?/;
    if (list.test(p)) {
      const sha = /[?&]sha=([0-9a-f]+)/.exec(p)?.[1];
      return JSON.stringify(
        deployments
          .filter((d) => !sha || d.sha === sha)
          .map(({ id, sha: s }) => ({ id, sha: s })),
      );
    }
    const id = Number(p.split("/")[4]);
    return JSON.stringify(deployments.find((d) => d.id === id)?.statuses ?? []);
  };
  const NEWER = "c".repeat(40);
  const recordDeps = () => {
    const deps = make();
    delete deps.recordedLive;
    return deps;
  };

  it("re-releasing the SHA a rollback rolled off: a new record and cut (the newest success is the rollback target)", async () => {
    const deps = recordDeps();
    deps.gh = productionGh([
      { id: 3, sha: PREV, statuses: [{ state: "success" }] },
      { id: 2, sha: SHA, statuses: [{ state: "success" }] },
      {
        id: 1,
        sha: PREV,
        statuses: [{ state: "inactive" }, { state: "success" }],
      },
    ]);
    const res = await runRecord({
      sha: SHA,
      state: "succeeded",
      previousSha: PREV,
      ownerQuote: "катим",
      ...deps,
    });
    assert.equal(res.recorded, "new");
    assert.deepEqual(
      deps.calls.map(([k]) => k),
      ["cut", "record"],
    );
  });

  it("re-dispatching the SHA whose success is the newest production record: existing, no cut, no record", async () => {
    const deps = recordDeps();
    deps.gh = productionGh([
      { id: 2, sha: SHA, statuses: [{ state: "success" }] },
      {
        id: 1,
        sha: PREV,
        statuses: [{ state: "inactive" }, { state: "success" }],
      },
    ]);
    const res = await runRecord({
      sha: SHA,
      state: "succeeded",
      previousSha: PREV,
      ownerQuote: "катим",
      ...deps,
    });
    assert.deepEqual(res, { ok: true, recorded: "existing" });
    assert.equal(deps.calls.length, 0);
  });

  it("re-dispatching after a lost-contact `error` record of the SHA: a new record (an `error` is no success)", async () => {
    const deps = recordDeps();
    deps.gh = productionGh([
      { id: 2, sha: SHA, statuses: [{ state: "error" }] },
      { id: 1, sha: PREV, statuses: [{ state: "success" }] },
    ]);
    const res = await runRecord({
      sha: SHA,
      state: "succeeded",
      previousSha: PREV,
      ownerQuote: "катим",
      ...deps,
    });
    assert.equal(res.recorded, "new");
  });

  it("re-releasing a SHA a newer release superseded: a new record and cut", async () => {
    const deps = recordDeps();
    deps.gh = productionGh([
      { id: 3, sha: NEWER, statuses: [{ state: "success" }] },
      {
        id: 2,
        sha: SHA,
        statuses: [{ state: "inactive" }, { state: "success" }],
      },
    ]);
    const res = await runRecord({
      sha: SHA,
      state: "succeeded",
      previousSha: NEWER,
      ownerQuote: "катим",
      ...deps,
    });
    assert.equal(res.recorded, "new");
    assert.deepEqual(
      deps.calls.map(([k]) => k),
      ["cut", "record"],
    );
  });

  it("succeeded after a lost-contact `error` record: records success and cuts (the re-dispatch recovery)", async () => {
    const deps = make();
    const res = await runRecord({
      sha: SHA,
      state: "succeeded",
      previousSha: PREV,
      ownerQuote: "катим",
      ...deps,
    });
    assert.equal(res.recorded, "new");
    assert.deepEqual(
      deps.calls.map(([k]) => k),
      ["lookup", "cut", "record"],
    );
    assert.equal(deps.calls[2][1].state, "success");
  });

  it("refuses a blank quote before writing anything", async () => {
    const deps = make();
    await assert.rejects(
      runRecord({
        sha: SHA,
        state: "succeeded",
        previousSha: PREV,
        ownerQuote: " \n\t",
        ...deps,
      }),
      /owner_quote/,
    );
    assert.equal(deps.calls.length, 0);
  });

  it("a record that could not be written is reported, not thrown", async () => {
    const deps = make();
    deps.record = async () => ({ ok: false, error: "HTTP 422" });
    const res = await runRecord({
      sha: SHA,
      state: "failed",
      previousSha: null,
      ownerQuote: "q",
      ...deps,
    });
    assert.deepEqual(res, { ok: false, error: "HTTP 422", recorded: "new" });
  });
});

describe("reportRecord", () => {
  it("a written record → exit 0 and recorded=new for the workflow", () => {
    assert.deepEqual(reportRecord({ ok: true, recorded: "new" }), {
      exitCode: 0,
      output: "recorded=new\n",
      message: null,
    });
  });

  it("an already-recorded success → exit 0 and recorded=existing", () => {
    assert.deepEqual(reportRecord({ ok: true, recorded: "existing" }), {
      exitCode: 0,
      output: "recorded=existing\n",
      message: null,
    });
  });

  it("a record that could not be written fails the job with an ::error::", () => {
    const r = reportRecord({ ok: false, error: "HTTP 422", recorded: "new" });
    assert.equal(r.exitCode, 1);
    assert.equal(r.output, null);
    assert.match(
      r.message,
      /^::error::the Deployment record was not written: HTTP 422/,
    );
  });
});

describe("successRecordExistsViaGh", () => {
  const fake = (deployments, statuses) => {
    const calls = [];
    return {
      calls,
      gh: (args) => {
        calls.push(args);
        const p = args[1];
        if (p.startsWith("repos/{owner}/{repo}/deployments?")) {
          return JSON.stringify(deployments);
        }
        const id = Number(p.split("/")[4]);
        return JSON.stringify(statuses[id] ?? []);
      },
    };
  };

  it("asks for this SHA's production Deployments only", async () => {
    const f = fake([], {});
    assert.equal(await successRecordExistsViaGh({ sha: SHA, gh: f.gh }), false);
    assert.equal(f.calls[0][0], "api");
    assert.match(f.calls[0][1], new RegExp(`sha=${SHA}`));
    assert.match(f.calls[0][1], /environment=production/);
  });

  it("true when a Deployment of the SHA carries a success status", async () => {
    const f = fake([{ id: 1 }, { id: 2 }], {
      1: [{ state: "error" }],
      2: [{ state: "success" }, { state: "in_progress" }],
    });
    assert.equal(await successRecordExistsViaGh({ sha: SHA, gh: f.gh }), true);
  });

  it("false when only an `error` (lost contact) or a failure record exists", async () => {
    const f = fake([{ id: 1 }, { id: 2 }], {
      1: [{ state: "error" }],
      2: [{ state: "failure" }],
    });
    assert.equal(await successRecordExistsViaGh({ sha: SHA, gh: f.gh }), false);
  });

  it("a success a later release made inactive still counts as recorded", async () => {
    const f = fake([{ id: 1 }], {
      1: [{ state: "inactive" }, { state: "success" }],
    });
    assert.equal(await successRecordExistsViaGh({ sha: SHA, gh: f.gh }), true);
  });
});

// --- #2987: rollback mode (spec §3 item 3 «Rollback mode», §5 «Prod rollback») ---

describe("parseRunnerArgs — rollback commands", () => {
  it("reads rollback-preflight, rollback-migrations, rollback-record, rollback-notice and rollback-verdict", () => {
    assert.deepEqual(parseRunnerArgs(["rollback-migrations", "--sha", SHA]), {
      command: "rollback-migrations",
      sha: SHA,
    });
    assert.deepEqual(parseRunnerArgs(["rollback-preflight", "--sha", SHA]), {
      command: "rollback-preflight",
      sha: SHA,
    });
    assert.deepEqual(
      parseRunnerArgs([
        "rollback-record",
        "--sha",
        SHA,
        "--state",
        "failed",
        "--from-sha",
        PREV,
      ]),
      {
        command: "rollback-record",
        sha: SHA,
        state: "failed",
        fromSha: PREV,
        why: null,
        start: null,
      },
    );
    assert.deepEqual(
      parseRunnerArgs(["rollback-notice", "--sha", SHA, "--state", "unknown"]),
      { command: "rollback-notice", sha: SHA, state: "unknown", why: null },
    );
    assert.deepEqual(parseRunnerArgs(["rollback-verdict", "--sha", SHA]), {
      command: "rollback-verdict",
      sha: SHA,
      since: null,
    });
  });

  it("an empty --from-sha means none; a bad one is refused", () => {
    const base = ["rollback-record", "--sha", SHA, "--state", "succeeded"];
    assert.equal(parseRunnerArgs([...base, "--from-sha", ""]).fromSha, null);
    assert.match(
      parseRunnerArgs([...base, "--from-sha", "zz"]).error,
      /from-sha/,
    );
  });

  it("has no escape hatch in rollback mode either", () => {
    for (const flag of ["--skip-ci-check", "--previous-sha", "--ref"]) {
      assert.match(
        parseRunnerArgs(["rollback-preflight", "--sha", SHA, flag, "x"]).error,
        /unknown argument/,
        flag,
      );
    }
  });
});

describe("3219: the rollback's real outcome after lost contact", () => {
  const LIVE = "d".repeat(40);
  const reply = (active, rc, record) =>
    JSON.stringify({
      rollback: record && { kind: "rollback", sha: SHA, from: LIVE, ...record },
      driver: { unit: "u", active, rc, previousSha: null },
    });

  it("reads --why on rollback-record / rollback-notice, --start on rollback-record, --since on rollback-verdict", () => {
    const rec = parseRunnerArgs([
      "rollback-record",
      "--sha",
      SHA,
      "--state",
      "unknown",
      "--why",
      "timeout",
      "--start",
      "ssh-lost",
    ]);
    assert.equal(rec.why, "timeout");
    assert.equal(rec.start, "ssh-lost");
    for (const why of ["lost-contact", "timeout", "not-started"]) {
      assert.equal(
        parseRunnerArgs([
          "rollback-notice",
          "--sha",
          SHA,
          "--state",
          "unknown",
          "--why",
          why,
        ]).why,
        why,
      );
    }
    assert.equal(
      parseRunnerArgs([
        "rollback-notice",
        "--sha",
        SHA,
        "--state",
        "unknown",
        "--why",
        "",
      ]).why,
      null,
    );
    assert.match(
      parseRunnerArgs([
        "rollback-notice",
        "--sha",
        SHA,
        "--state",
        "unknown",
        "--why",
        "nope",
      ]).error,
      /--why must be/,
    );
    assert.match(
      parseRunnerArgs([
        "rollback-record",
        "--sha",
        SHA,
        "--state",
        "succeeded",
        "--start",
        "nope",
      ]).error,
      /--start must be/,
    );
    assert.equal(
      parseRunnerArgs([
        "rollback-verdict",
        "--sha",
        SHA,
        "--since",
        "1761600000",
      ]).since,
      1761600000,
    );
    assert.match(
      parseRunnerArgs(["rollback-verdict", "--sha", SHA, "--since", "soon"])
        .error,
      /--since must be/,
    );
  });

  it("no record and a finished or absent unit is `absent`, still a failure verdict", () => {
    for (const active of ["absent", "inactive"]) {
      const v = rollbackVerdict(reply(active, null, null), SHA);
      assert.equal(v.absent, true, active);
      assert.equal(v.terminal, "failed", active);
    }
    assert.equal(
      rollbackVerdict(reply("active", null, null), SHA).absent,
      false,
    );
    const ran = rollbackVerdict(
      reply("inactive", 0, { state: "succeeded" }),
      SHA,
    );
    assert.equal(ran.absent, false);
  });

  it("--since: a record that ended before this run's start call is an earlier attempt, read as absent", () => {
    const since = Date.parse("2026-10-28T10:00:00Z") / 1000;
    const stale = reply("inactive", 1, {
      state: "failed",
      startedAt: "2026-10-28T08:00:00Z",
      endedAt: "2026-10-28T08:05:00Z",
    });
    const v = rollbackVerdict(stale, SHA, { since });
    assert.equal(v.absent, true);
    assert.equal(v.terminal, "failed");
    // An attempt ending after the call (or within the 120-s clock margin) is this run's.
    const fresh = reply("inactive", 0, {
      state: "succeeded",
      startedAt: "2026-10-28T09:59:00Z",
      endedAt: "2026-10-28T10:03:00Z",
    });
    assert.equal(rollbackVerdict(fresh, SHA, { since }).terminal, "succeeded");
    assert.equal(rollbackVerdict(fresh, SHA, { since }).absent, false);
    // A running unit is polled whatever its record's age.
    const attached = reply("active", null, {
      state: "running",
      startedAt: "2026-10-28T08:00:00Z",
      endedAt: null,
    });
    assert.equal(rollbackVerdict(attached, SHA, { since }).terminal, null);
  });

  it("--since: an earlier attempt's `succeeded` record while the target is live is a recovered success, not absent", () => {
    const since = Date.parse("2026-10-28T10:00:00Z") / 1000;
    const doc = (live) =>
      JSON.stringify({
        rollback: {
          kind: "rollback",
          sha: SHA,
          from: LIVE,
          state: "succeeded",
          startedAt: "2026-10-28T08:00:00Z",
          endedAt: "2026-10-28T08:05:00Z",
        },
        driver: { unit: "u", active: "inactive", rc: 0, previousSha: null },
        live,
      });
    const v = rollbackVerdict(doc(SHA), SHA, { since });
    assert.equal(v.terminal, "succeeded");
    assert.equal(v.recovered, true);
    assert.equal(v.absent, false);
    assert.equal(v.from, LIVE);
    // Another live SHA, or an old driver that names none: still absent.
    for (const live of [PREV, undefined]) {
      const other = rollbackVerdict(doc(live), SHA, { since });
      assert.equal(other.absent, true, String(live));
      assert.equal(other.recovered, false, String(live));
    }
    // A fresh success is this run's own, never `recovered`.
    assert.equal(rollbackVerdict(doc(SHA), SHA).recovered, false);
  });

  it("the record and the notice tell lost contact, the time-out and a start that never ran apart", () => {
    const descriptions = new Set();
    const notices = new Set();
    for (const why of ["lost-contact", "timeout", "not-started"]) {
      const { status } = buildDeploymentPayload({
        sha: SHA,
        notesText: "",
        healthUrl: "https://api.example/v1/health",
        state: "error",
        rollback: { reason: "x", unknownReason: why },
      });
      descriptions.add(status.description);
      notices.add(
        buildRollbackNotice({ sha: SHA, state: "unknown", reason: "x", why }),
      );
    }
    assert.equal(descriptions.size, 3);
    assert.equal(notices.size, 3);
    const lost = buildDeploymentPayload({
      sha: SHA,
      notesText: "",
      healthUrl: "https://api.example/v1/health",
      state: "error",
      rollback: { reason: "x" },
    });
    assert.match(lost.status.description, /lost contact with the driver/);
    const unseen = buildDeploymentPayload({
      sha: SHA,
      notesText: "",
      healthUrl: "https://api.example/v1/health",
      state: "error",
      rollback: { reason: "x", unknownReason: "not-started" },
    });
    assert.match(
      unseen.status.description,
      /no rollback of this run appeared within 6 min$/,
    );
    assert.match(
      buildRollbackNotice({
        sha: SHA,
        state: "unknown",
        reason: "x",
        why: "timeout",
      }),
      /30 минут/,
    );
    assert.match(
      buildRollbackNotice({
        sha: SHA,
        state: "unknown",
        reason: "x",
        why: "not-started",
      }),
      /за 6 минут откат на прод-сервере не появился/,
    );
  });

  it("a success read after a re-run says it was recovered", async () => {
    const calls = [];
    await runRollbackRecord({
      sha: SHA,
      state: "succeeded",
      fromSha: LIVE,
      reason: "x",
      start: "already-succeeded",
      create: (a) => (calls.push(a), { ok: true, deploymentId: 1 }),
      log: () => {},
    });
    assert.deepEqual(calls[0].rollback, {
      reason: "x",
      from: LIVE,
      unknownReason: null,
      recovered: true,
    });
    const { status } = buildDeploymentPayload({
      sha: SHA,
      notesText: "",
      healthUrl: "https://api.example/v1/health",
      state: "success",
      rollback: calls[0].rollback,
    });
    assert.match(status.description, /recovered by a re-run/);
  });
});

describe("rollbackPreflightChecks", () => {
  const LIVE = "d".repeat(40);
  const OTHER = "c".repeat(40);
  const rel = (tag, target, extra = {}) => ({
    tag_name: tag,
    target_commitish: target,
    draft: false,
    ...extra,
  });
  const world = (over = {}) => {
    const w = {
      reason: "smoke red after release-2026.10.21-1",
      releases: [
        rel("release-2026.10.21-1", LIVE),
        rel("release-2026.10.20-2", SHA),
        rel("release-2026.10.20-1", OTHER),
      ],
      deployments: [
        { id: 2, sha: LIVE },
        { id: 1, sha: SHA },
      ],
      statuses: { 2: [{ state: "success" }] },
      compare: "behind",
      unserved: async () => [],
      images: async () => ({
        ref: "main",
        images: { api: "reg/api@sha256:1" },
        run: { url: "https://example.test/run/7", databaseId: 7 },
      }),
      calls: [],
      ...over,
    };
    w.gh = (args) => {
      w.calls.push(args);
      const p = args[1];
      if (p.includes("/releases")) return JSON.stringify(w.releases);
      if (p.includes("/compare/")) return JSON.stringify({ status: w.compare });
      if (p.includes("/statuses")) {
        return JSON.stringify(w.statuses[Number(p.split("/")[4])] ?? []);
      }
      if (p.includes("/deployments")) return JSON.stringify(w.deployments);
      throw new Error(`unexpected gh ${p}`);
    };
    return w;
  };
  const preflight = (w) =>
    runPreflight({
      checks: rollbackPreflightChecks({
        sha: SHA,
        repo: "o/r",
        reason: w.reason,
        gh: w.gh,
        isAncestor: () => false,
        classified: async () => [],
        resolveImages: w.images,
        unserved: w.unserved,
      }),
      log: () => {},
    });

  it("checks the reason, a recent release, behind live, the migrations and the manifest — no stage-suite, gate or broadcast", () => {
    assert.deepEqual(ROLLBACK_PREFLIGHT_ORDER, [
      "reason",
      "recent-release",
      "behind-live",
      "migrations",
      "recorded-images",
      "registry-images",
    ]);
    const names = rollbackPreflightChecks({ sha: SHA, repo: "o/r" }).map(
      (c) => c.name,
    );
    assert.deepEqual(names, [...ROLLBACK_PREFLIGHT_ORDER]);
    for (const banned of [
      "stage-suite",
      "release-gate",
      "live-broadcast",
      "ci",
    ])
      assert.equal(names.includes(banned), false, banned);
  });

  it("passes a recent release behind the live SHA with its manifest", async () => {
    const w = world();
    assert.deepEqual(await preflight(w), { ok: true, imagesRunId: 7 });
    assert.ok(
      w.calls.some((a) => a[1] === `repos/o/r/compare/${LIVE}...${SHA}`),
      "compares <live>...<sha>",
    );
  });

  it("refuses an empty or whitespace-only reason before anything is asked", async () => {
    for (const reason of ["", "   \n\t", undefined]) {
      const w = world({ reason });
      const res = await preflight(w);
      assert.equal(res.ok, false);
      assert.equal(res.failed, "reason");
      assert.equal(w.calls.length, 0);
    }
  });

  it("refuses a SHA that is not the target of one of the latest 3 release-* Releases", async () => {
    const w = world({
      releases: [
        rel("release-2026.10.21-1", LIVE),
        rel("release-2026.10.20-2", OTHER),
        rel("release-2026.10.20-1", OTHER),
        rel("release-2026.10.19-1", SHA),
      ],
    });
    const res = await preflight(w);
    assert.equal(res.failed, "recent-release");
    assert.match(res.reason, /latest 3 release-\* Releases/);
  });

  it("orders Releases by date and sequence, skips drafts and non-release tags", async () => {
    const w = world({
      releases: [
        rel("release-2026.10.19-1", SHA),
        rel("release-2026.10.21-1", LIVE),
        rel("release-2026.10.20-10", OTHER),
        rel("release-2026.10.20-9", OTHER),
        rel("release-2026.10.22-1", OTHER, { draft: true }),
        rel("v1.2.3", OTHER),
      ],
    });
    assert.equal((await preflight(w)).failed, "recent-release");
    w.releases.splice(3, 1); // without -9 the SHA's release is the third
    assert.equal((await preflight(w)).ok, true);
  });

  for (const status of ["ahead", "diverged"]) {
    it(`refuses a target whose compare with the live SHA is ${status}`, async () => {
      const res = await preflight(world({ compare: status }));
      assert.equal(res.failed, "behind-live");
      assert.match(res.reason, new RegExp(status));
    });
  }

  it("4650: admits the last successful release itself — a release that failed after its swap leaves it the recorded live SHA while the box runs the failed one", async () => {
    const w = world({ compare: "identical" });
    const lines = [];
    const res = await runPreflight({
      checks: rollbackPreflightChecks({
        sha: SHA,
        repo: "o/r",
        reason: w.reason,
        gh: w.gh,
        isAncestor: () => false,
        classified: async () => [],
        resolveImages: w.images,
        unserved: w.unserved,
      }),
      log: (l) => lines.push(l),
    });
    assert.deepEqual(res, { ok: true, imagesRunId: 7 });
    assert.ok(
      lines.some((l) =>
        /last successful release .* box's running SHA decides/.test(l),
      ),
      lines.join("\n"),
    );
  });

  it("4650: a missing compare status is still refused", async () => {
    const res = await preflight(world({ compare: undefined }));
    assert.equal(res.failed, "behind-live");
  });

  it("the live SHA is the latest production Deployment with a success status", async () => {
    const w = world({
      deployments: [
        { id: 3, sha: OTHER },
        { id: 2, sha: LIVE },
      ],
      statuses: {
        3: [{ state: "failure" }],
        2: [{ state: "inactive" }, { state: "success" }],
      },
    });
    assert.equal(await liveProdShaViaGh({ repo: "o/r", gh: w.gh }), LIVE);
  });

  it("refuses when no successful production Deployment names the live SHA", async () => {
    const res = await preflight(world({ deployments: [] }));
    assert.equal(res.failed, "behind-live");
    assert.match(res.reason, /live prod SHA is unknown/);
  });

  it("refuses when no images-<sha>.json is recorded", async () => {
    const res = await preflight(
      world({
        images: async () => {
          throw new Error("no runtime-images run recorded images for this SHA");
        },
      }),
    );
    assert.equal(res.failed, "recorded-images");
  });
});

// #5088: a rollback started by hand stops before a migration the older release cannot
// run on. Real git history, the production Deployment records canned.
describe("rollback pre-flight — migrations (#5088)", () => {
  const REGISTER = "apps/api/migration-review.json";
  const DROP = 'ALTER TABLE "p" DROP COLUMN "x";';
  const entry = (verdict) => ({
    verdict,
    reason: "the previous release still selects the dropped column",
    ...(verdict === "destroys-data"
      ? { ownerQuote: "удаляй", ownerQuoteSource: "chat 2026-12-01" }
      : {}),
  });

  /** A linear history; each step is the files it writes (null deletes). */
  const history = (t, ...steps) => {
    const dir = mkdtempSync(join(tmpdir(), "rollback-migrations-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const git = (...args) => {
      const r = spawnSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args],
        { cwd: dir, encoding: "utf8" },
      );
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim();
    };
    git("init", "-q");
    mkdirSync(join(dir, "apps/api/drizzle"), { recursive: true });
    const shas = steps.map((files, i) => {
      for (const [f, text] of Object.entries({ "app.txt": `${i}`, ...files })) {
        if (text === null) rmSync(join(dir, f));
        else
          writeFileSync(
            join(dir, f),
            typeof text === "string" ? text : JSON.stringify(text),
          );
      }
      git("add", "-A");
      git("commit", "-q", "-m", `step ${i}`);
      return git("rev-parse", "HEAD");
    });
    return { dir, shas, git };
  };
  const mig = (name) => `apps/api/drizzle/${name}.sql`;

  /**
   * `records` newest first: `{sha, state, from?}`. The recorded live SHA is the newest
   * `success`, as on GitHub.
   */
  const world = ({ dir, sha, records, ...over }) => {
    const deployments = records.map((r, i) => ({
      id: i + 1,
      sha: r.sha,
      payload: {
        state: r.state,
        ...(r.from ? { kind: "rollback", from: r.from } : {}),
        ...(r.phase ? { failure: { phase: r.phase, reason: "x" } } : {}),
      },
    }));
    const live = records.find((r) => r.state === "success")?.sha;
    return {
      sha,
      repo: "o/r",
      reason: "login down",
      cwd: dir,
      gh: (args) => {
        const p = args[1];
        if (p.includes("/releases"))
          return JSON.stringify([
            { tag_name: "release-2026.12.29-1", target_commitish: sha },
          ]);
        if (p.includes("/compare/"))
          return JSON.stringify({
            status: live === sha ? "identical" : "behind",
          });
        if (p.includes("/statuses"))
          return JSON.stringify([
            { state: records[Number(p.split("/")[4]) - 1].state },
          ]);
        if (p.includes("/deployments")) return JSON.stringify(deployments);
        throw new Error(`unexpected gh ${p}`);
      },
      resolveImages: async () => ({
        ref: "main",
        images: { api: "reg/api@sha256:1" },
        run: { url: "https://example.test/run/7", databaseId: 7 },
      }),
      unserved: async () => [],
      ...over,
    };
  };
  const preflight = async (w) => {
    const lines = [];
    const res = await runPreflight({
      checks: rollbackPreflightChecks(w),
      log: (l) => lines.push(l),
    });
    const line = lines.find((l) => l.startsWith("✓ migrations: ")) ?? null;
    return { ...res, line };
  };
  const held = (res, ...patterns) => {
    assert.equal(res.ok, false, res.line);
    assert.equal(res.failed, "migrations");
    for (const p of patterns) assert.match(res.reason, p);
    assert.match(res.reason, /ask the owner/);
    assert.match(res.reason, /owner_quote/);
    assert.equal(res.reason.includes("\n"), false, "one line");
  };
  const ok = (sha) => ({ sha, state: "success" });

  it("an additive range passes", async (t) => {
    const { dir, shas } = history(
      t,
      {},
      { [mig("0001_t")]: 'CREATE TABLE "t" ("id" int);' },
    );
    const res = await preflight(
      world({ dir, sha: shas[0], records: [ok(shas[1]), ok(shas[0])] }),
    );
    assert.equal(res.ok, true, res.reason);
    assert.match(res.line, /1 migration/);
  });

  it("a held migration with a `safe` entry passes", async (t) => {
    const { dir, shas } = history(
      t,
      {},
      {
        [mig("0001_drop")]: DROP,
        [REGISTER]: { "0001_drop.sql": entry("safe") },
      },
    );
    const res = await preflight(
      world({ dir, sha: shas[0], records: [ok(shas[1]), ok(shas[0])] }),
    );
    assert.equal(res.ok, true, res.reason);
  });

  // `safe` is judged against the release live when the migration shipped, no older one.
  describe("a `safe` entry two releases back", () => {
    const steps = [
      {},
      {},
      {
        [mig("0001_drop")]: DROP,
        [REGISTER]: { "0001_drop.sql": entry("safe") },
      },
      {},
    ];
    const FAR = [
      /0001_drop\.sql \(`safe` was judged for the release directly before it, not for this older target — the previous release/,
    ];

    it("holds for the target two back and passes for the release directly before", async (t) => {
      const { dir, shas } = history(t, ...steps);
      const [far, before, carrier, newer] = shas;
      const records = [ok(newer), ok(carrier), ok(before), ok(far)];
      held(await preflight(world({ dir, sha: far, records })), ...FAR);
      const near = await preflight(world({ dir, sha: before, records }));
      assert.equal(near.ok, true, near.reason);
      const word = await preflight(
        world({ dir, sha: far, records, ownerQuote: "откатывай" }),
      );
      assert.equal(word.ok, true, word.reason);
    });

    it("a failed or unknown release between them is no basis of a verdict: still a pass", async (t) => {
      const { dir, shas } = history(t, ...steps);
      const [target, between, carrier] = shas;
      const run = (record) =>
        preflight(
          world({
            dir,
            sha: target,
            records: [
              { sha: carrier, state: "failure", phase: "smoke" },
              { sha: between, ...record },
              ok(target),
            ],
          }),
        );
      for (const record of [
        { state: "failure", phase: "rehearse" },
        { state: "failure", phase: "smoke" },
        { state: "error" },
      ]) {
        const res = await run(record);
        assert.equal(res.ok, true, res.reason);
      }
      held(await run({ state: "success" }), ...FAR);
    });

    it("judges each file by its own first carrier: the next release's passes, the one after it holds", async (t) => {
      const { dir, shas } = history(
        t,
        {},
        {
          [mig("0001_drop")]: DROP,
          [REGISTER]: { "0001_drop.sql": entry("safe") },
        },
        {
          [mig("0002_drop")]: DROP,
          [REGISTER]: {
            "0001_drop.sql": entry("safe"),
            "0002_drop.sql": entry("safe"),
          },
        },
      );
      const [target, next, newest] = shas;
      const one = await preflight(
        world({ dir, sha: target, records: [ok(next), ok(target)] }),
      );
      assert.equal(one.ok, true, one.reason);
      const two = await preflight(
        world({
          dir,
          sha: target,
          records: [ok(newest), ok(next), ok(target)],
        }),
      );
      held(two, /0002_drop\.sql/);
      assert.doesNotMatch(two.reason, /0001_drop/);
    });

    it("an additive range two back passes", async (t) => {
      const { dir, shas } = history(
        t,
        {},
        {},
        { [mig("0001_t")]: 'CREATE TABLE "t" ("id" int);' },
      );
      const res = await preflight(
        world({
          dir,
          sha: shas[0],
          records: [ok(shas[2]), ok(shas[1]), ok(shas[0])],
        }),
      );
      assert.equal(res.ok, true, res.reason);
    });

    it("a rollback to the target makes it live again; a failed one does not", async (t) => {
      const { dir, shas } = history(t, ...steps);
      const [target, between, carrier] = shas;
      const run = (state) =>
        preflight(
          world({
            dir,
            sha: target,
            records: [
              ok(carrier),
              { sha: target, state, from: between },
              ok(between),
              ok(target),
            ],
          }),
        );
      const back = await run("success");
      assert.equal(back.ok, true, back.reason);
      held(await run("failure"), ...FAR);
      held(await run("error"), ...FAR);
    });
  });

  for (const verdict of ["rollback-unsafe", "destroys-data"]) {
    it(`a ${verdict} migration holds, naming the file and the verdict`, async (t) => {
      const { dir, shas } = history(
        t,
        {},
        {
          [mig("0001_drop")]: DROP,
          [REGISTER]: { "0001_drop.sql": entry(verdict) },
        },
      );
      const res = await preflight(
        world({ dir, sha: shas[0], records: [ok(shas[1]), ok(shas[0])] }),
      );
      held(res, /0001_drop\.sql/, new RegExp(verdict));
    });
  }

  it("a held migration without a valid entry holds, and every held file is named", async (t) => {
    const { dir, shas } = history(
      t,
      {},
      {
        [mig("0001_drop")]: DROP,
        [mig("0002_drop")]: DROP,
        [REGISTER]: { "0002_drop.sql": { verdict: "safe", reason: "ok" } },
      },
    );
    const res = await preflight(
      world({ dir, sha: shas[0], records: [ok(shas[1]), ok(shas[0])] }),
    );
    held(res, /0001_drop\.sql/, /0002_drop\.sql/, /DROP COLUMN/);
  });

  it("an edited or deleted shipped file holds", async (t) => {
    const table = 'CREATE TABLE "t" ("id" int);';
    const { dir, shas } = history(
      t,
      {
        [mig("0001_t")]: table,
        [mig("0002_u")]: 'CREATE TABLE "u" ("id" int);',
      },
      { [mig("0001_t")]: `${table}\n-- edited`, [mig("0002_u")]: null },
    );
    const res = await preflight(
      world({ dir, sha: shas[0], records: [ok(shas[1]), ok(shas[0])] }),
    );
    held(res, /0001_t\.sql \(.*modified/, /0002_u\.sql \(.*deleted/);
  });

  for (const state of ["failure", "error"]) {
    it(`a ${state} release above the recorded live SHA holds: its migrations may be applied`, async (t) => {
      const { dir, shas } = history(
        t,
        {},
        {},
        {
          [mig("0001_drop")]: DROP,
          [REGISTER]: { "0001_drop.sql": entry("rollback-unsafe") },
        },
      );
      const [target, live, broken] = shas;
      const records = [{ sha: broken, state }, ok(live), ok(target)];
      held(
        await preflight(world({ dir, sha: target, records })),
        /0001_drop\.sql/,
      );
      // The same with the target = the recorded live SHA (the usual target then).
      held(
        await preflight(world({ dir, sha: live, records })),
        /0001_drop\.sql/,
      );
    });
  }

  it("a release rolled off earlier holds: the database still carries its migrations", async (t) => {
    const { dir, shas } = history(
      t,
      {},
      {},
      {
        [mig("0001_drop")]: DROP,
        [REGISTER]: { "0001_drop.sql": entry("rollback-unsafe") },
      },
    );
    const [target, middle, rolledOff] = shas;
    const back = { sha: middle, state: "success", from: rolledOff };
    held(
      await preflight(
        world({
          dir,
          sha: target,
          records: [back, ok(rolledOff), ok(middle), ok(target)],
        }),
      ),
      /0001_drop\.sql/,
    );
    // The rolled-off release left no record of its own: the rollback's names it.
    held(
      await preflight(
        world({ dir, sha: target, records: [back, ok(middle), ok(target)] }),
      ),
      /0001_drop\.sql/,
    );
    // The target's newest record is not its first: what shipped in between counts.
    held(
      await preflight(
        world({
          dir,
          sha: target,
          records: [
            ok(middle),
            { sha: target, state: "success", from: rolledOff },
            ok(rolledOff),
            ok(target),
          ],
        }),
      ),
      /0001_drop\.sql/,
    );
  });

  it("an older release that ran after the target adds nothing to the range", async (t) => {
    const { dir, shas } = history(
      t,
      {},
      { [mig("0001_t")]: 'CREATE TABLE "t" ("id" int);' },
      {},
    );
    const [older, target, live] = shas;
    const res = await preflight(
      world({
        dir,
        sha: target,
        records: [
          ok(live),
          { sha: older, state: "success", from: target },
          ok(target),
          ok(older),
        ],
      }),
    );
    assert.equal(res.ok, true, res.reason);
  });

  it("a range that cannot be read holds", async (t) => {
    const { dir, shas } = history(t, {}, {});
    const [target, live] = shas;
    const records = [ok(live), ok(target)];
    // A commit the checkout does not hold.
    held(
      await preflight(
        world({
          dir,
          sha: target,
          records: [{ sha: "f".repeat(40), state: "failure" }, ...records],
        }),
      ),
      /ffffffffffff/,
    );
    // No record of the target: where its range starts is unknown.
    held(
      await preflight(world({ dir, sha: target, records: [ok(live)] })),
      /no production Deployment record/,
    );
  });

  it("an app-only range passes without a parser; a range with migrations the parser cannot read holds", async (t) => {
    const { dir, shas } = history(
      t,
      {},
      {},
      { [mig("0001_t")]: 'CREATE TABLE "t" ("id" int);' },
    );
    const [target, app, withMigration] = shas;
    const classify = async () => {
      throw new Error("Cannot find package '@libpg-query/parser'");
    };
    const appOnly = world({ dir, sha: target, records: [ok(app), ok(target)] });
    const res = await preflight({ ...appOnly, classify });
    assert.equal(res.ok, true, res.reason);
    assert.match(res.line, /no migration in the recorded releases since/);
    assert.equal(await rollbackNeedsParser(appOnly), false);

    const migrated = world({
      dir,
      sha: target,
      records: [ok(withMigration), ok(target)],
    });
    held(
      await preflight({ ...migrated, classify }),
      /0001_t\.sql \(.*libpg-query/,
    );
    assert.equal(await rollbackNeedsParser(migrated), true);
    // An unread range asks for the parser: the pre-flight decides it again.
    assert.equal(
      await rollbackNeedsParser({
        ...appOnly,
        gh: () => {
          throw new Error("HTTP 502");
        },
      }),
      true,
    );
  });

  describe("the owner's word", () => {
    const heldWorld = (t, over) => {
      const { dir, shas } = history(
        t,
        {},
        {
          [mig("0001_drop")]: DROP,
          [REGISTER]: { "0001_drop.sql": entry("destroys-data") },
        },
      );
      return world({
        dir,
        sha: shas[0],
        records: [ok(shas[1]), ok(shas[0])],
        ...over,
      });
    };

    it("releases the check, and the line says so", async (t) => {
      const res = await preflight(heldWorld(t, { ownerQuote: "откатывай" }));
      assert.equal(res.ok, true, res.reason);
      assert.match(res.line, /owner's word/);
      assert.match(res.line, /0001_drop\.sql \(destroys-data/);
    });

    it("releases an unreadable range too", async (t) => {
      const w = heldWorld(t, { ownerQuote: "откатывай" });
      const gh = w.gh;
      w.gh = (args) =>
        args[1].includes("deployments?") && args[1].includes("per_page=100")
          ? "not json"
          : gh(args);
      const res = await preflight(w);
      assert.equal(res.ok, true, res.reason);
      assert.match(res.line, /owner's word/);
    });

    it("releases no other check", async (t) => {
      const ownerQuote = "откатывай";
      const refused = async (over) =>
        (await preflight(heldWorld(t, { ownerQuote, ...over }))).failed;
      assert.equal(await refused({ reason: " " }), "reason");
      const noRelease = heldWorld(t, { ownerQuote });
      const gh = noRelease.gh;
      assert.equal(
        (
          await preflight({
            ...noRelease,
            gh: (a) => (a[1].includes("/releases") ? "[]" : gh(a)),
          })
        ).failed,
        "recent-release",
      );
      assert.equal(
        (
          await preflight({
            ...noRelease,
            gh: (a) =>
              a[1].includes("/compare/") ? '{"status":"ahead"}' : gh(a),
          })
        ).failed,
        "behind-live",
      );
      assert.equal(
        await refused({
          resolveImages: async () => {
            throw new Error("none recorded");
          },
        }),
        "recorded-images",
      );
      assert.equal(
        await refused({
          unserved: async () => [{ name: "api", problem: "404" }],
        }),
        "registry-images",
      );
    });

    it("a blank word and the trigger's policy quote release nothing", async (t) => {
      for (const ownerQuote of [
        undefined,
        "",
        " \n\t",
        POLICY_QUOTE,
        ` ${POLICY_QUOTE}\n`,
      ])
        held(await preflight(heldWorld(t, { ownerQuote })), /destroys-data/);
    });
  });
});

describe("rollbackVerdict", () => {
  const LIVE = "d".repeat(40);
  const reply = (active, rc, state, extra = {}) =>
    JSON.stringify({
      rollback:
        state === null
          ? null
          : { kind: "rollback", sha: SHA, state, from: LIVE, ...extra },
      driver: { unit: "u", active, rc, previousSha: null },
    });

  it("running while the unit runs", () => {
    for (const active of ["active", "activating"]) {
      const v = rollbackVerdict(reply(active, null, "running"), SHA);
      assert.equal(v.terminal, null, active);
      assert.equal(v.line, `driver=${active} rc=- state=running`);
    }
  });

  it("succeeded only for an rc-0 finished unit whose record says succeeded", () => {
    const v = rollbackVerdict(reply("inactive", 0, "succeeded"), SHA);
    assert.equal(v.terminal, "succeeded");
    assert.equal(v.from, LIVE);
  });

  it("a dead or failed unit whose record still says running is a failure", () => {
    for (const [active, rc] of [
      ["failed", 137],
      ["inactive", 0],
      ["absent", null],
    ]) {
      assert.equal(
        rollbackVerdict(reply(active, rc, "running"), SHA).terminal,
        "failed",
        active,
      );
    }
  });

  it("a red unit or record is a failure; no record and no unit is a failure", () => {
    assert.equal(
      rollbackVerdict(reply("failed", 1, "failed"), SHA).terminal,
      "failed",
    );
    assert.equal(
      rollbackVerdict(reply("inactive", 0, "failed"), SHA).terminal,
      "failed",
    );
    assert.equal(
      rollbackVerdict(reply("absent", null, null), SHA).terminal,
      "failed",
    );
  });

  it("an unreadable reply or another SHA's record is not a verdict", () => {
    assert.equal(rollbackVerdict("{nope", SHA).terminal, null);
    assert.equal(rollbackVerdict("{nope", SHA).line, "unreadable reply");
    const other = rollbackVerdict(
      reply("inactive", 0, "succeeded", { sha: PREV }),
      SHA,
    );
    assert.equal(other.terminal, null);
    assert.equal(other.line, "unreadable reply");
  });
});

describe("runRollbackRecord", () => {
  const make = () => {
    const calls = [];
    return {
      calls,
      create: (args) => {
        calls.push(args);
        return { ok: true, deploymentId: 11 };
      },
      log: () => {},
    };
  };

  for (const [state, deploymentState] of [
    ["succeeded", "success"],
    ["failed", "failure"],
    ["unknown", "error"],
  ]) {
    it(`${state}: ONE ${deploymentState} record, no release cut, the reason attached`, async () => {
      const deps = make();
      const res = await runRollbackRecord({
        sha: SHA,
        state,
        fromSha: PREV,
        reason: "login down",
        ...deps,
      });
      assert.deepEqual(res, { ok: true, deploymentId: 11, recorded: "new" });
      assert.equal(deps.calls.length, 1);
      const [args] = deps.calls;
      assert.equal(args.state, deploymentState);
      assert.equal(args.releaseTag, null);
      assert.equal(args.notesText, "");
      assert.deepEqual(args.rollback, {
        reason: "login down",
        from: PREV,
        unknownReason: null,
        recovered: false,
      });
    });
  }

  it("refuses a blank reason before writing anything", async () => {
    const deps = make();
    await assert.rejects(
      runRollbackRecord({
        sha: SHA,
        state: "succeeded",
        reason: "  ",
        ...deps,
      }),
      /reason is empty/,
    );
    assert.equal(deps.calls.length, 0);
  });
});

describe("runRollbackRecord — the owner's word that released a held migration (#5088)", () => {
  const recorded = async (ownerQuote) => {
    let args;
    await runRollbackRecord({
      sha: SHA,
      state: "succeeded",
      reason: "login down",
      ownerQuote,
      create: (a) => ((args = a), { ok: true, deploymentId: 1 }),
      log: () => {},
    });
    return buildDeploymentPayload({
      ...args,
      nowIso: "2026-12-30T00:00:00.000Z",
    }).deployment;
  };

  it("is kept verbatim in the record's payload", async () => {
    const d = await recorded("откатывай, данные не нужны");
    assert.equal(d.payload.ownerQuote, "откатывай, данные не нужны");
    assert.equal(d.payload.kind, "rollback");
    assert.equal(d.description, `rollback to ${SHA.slice(0, 12)} — login down`);
  });

  it("a blank word or the trigger's policy quote is recorded as no word", async () => {
    for (const q of [undefined, "", " \n", POLICY_QUOTE])
      assert.equal((await recorded(q)).payload.ownerQuote, null, String(q));
  });
});

describe("buildDeploymentPayload — rollback", () => {
  const base = {
    sha: SHA,
    releaseTag: null,
    notesText: "",
    healthUrl: "https://api.example/v1/health",
    nowIso: "2026-10-22T00:00:00.000Z",
  };

  it("describes the record `rollback to <sha12> — <reason>` and keeps the reason in the payload", () => {
    const { deployment, status } = buildDeploymentPayload({
      ...base,
      state: "success",
      rollback: { reason: "логин не работает 🔥", from: PREV },
    });
    assert.equal(
      deployment.description,
      `rollback to ${SHA.slice(0, 12)} — логин не работает `,
    );
    assert.equal(deployment.payload.kind, "rollback");
    assert.equal(deployment.payload.reason, "логин не работает 🔥");
    assert.equal(deployment.payload.from, PREV);
    assert.equal(deployment.payload.ownerQuote, null);
    assert.equal(status.state, "success");
    assert.equal(status.description, `rollback to ${SHA.slice(0, 12)}`);
  });

  it("a failed or lost-contact rollback says so in its status", () => {
    const failed = buildDeploymentPayload({
      ...base,
      state: "failure",
      rollback: { reason: "x" },
    });
    assert.equal(
      failed.deployment.description,
      `rollback to ${SHA.slice(0, 12)} — x`,
    );
    assert.match(failed.status.description, /^rollback failed @ /);
    const unknown = buildDeploymentPayload({
      ...base,
      state: "error",
      rollback: { reason: "x" },
    });
    assert.match(unknown.status.description, /^rollback verdict unknown @ /);
  });

  it("stays within GitHub's 140-char description cap", () => {
    const { deployment } = buildDeploymentPayload({
      ...base,
      state: "success",
      rollback: { reason: "r".repeat(400) },
    });
    assert.equal(deployment.description.length, 140);
  });
});

describe("rollback notice", () => {
  it("is «откат прода на <sha12>: <reason>» with the outcome", () => {
    const text = buildRollbackNotice({
      sha: SHA,
      state: "succeeded",
      reason: "smoke red",
    });
    assert.equal(
      text.split("\n")[0],
      `откат прода на ${SHA.slice(0, 12)}: smoke red`,
    );
    assert.notEqual(
      buildRollbackNotice({ sha: SHA, state: "failed", reason: "x" }),
      buildRollbackNotice({ sha: SHA, state: "succeeded", reason: "x" }),
    );
  });

  it("posts it through the digest's Mattermost helper; no webhook skips green", async () => {
    const posted = [];
    const post = async (args) => posted.push(args);
    await runRollbackNotice({
      sha: SHA,
      state: "failed",
      reason: "x",
      webhook: "https://mm.example/hooks/1",
      post,
      log: () => {},
    });
    assert.equal(posted.length, 1);
    assert.equal(posted[0].webhook, "https://mm.example/hooks/1");
    assert.match(posted[0].text, /^откат прода на /);
    await runRollbackNotice({
      sha: SHA,
      state: "failed",
      reason: "x",
      webhook: "",
      post,
      log: () => {},
    });
    assert.equal(posted.length, 1);
  });
});

// --- #3354: redeploy mode -------------------------------------------------------

describe("parseRunnerArgs — redeploy commands", () => {
  it("reads redeploy-preflight and redeploy-record", () => {
    assert.deepEqual(parseRunnerArgs(["redeploy-preflight", "--sha", SHA]), {
      command: "redeploy-preflight",
      sha: SHA,
    });
    assert.deepEqual(
      parseRunnerArgs(["redeploy-record", "--sha", SHA, "--state", "unknown"]),
      { command: "redeploy-record", sha: SHA, state: "unknown", failure: null },
    );
  });

  it("has no escape hatch: a basis, a reason or any other flag is refused", () => {
    for (const flag of ["--previous-sha", "--from-sha", "--ref", "--force"]) {
      assert.match(
        parseRunnerArgs([
          "redeploy-record",
          "--sha",
          SHA,
          "--state",
          "succeeded",
          flag,
          PREV,
        ]).error,
        /unknown argument/,
        flag,
      );
    }
    assert.match(
      parseRunnerArgs(["redeploy-preflight", "--sha", SHA, "--state", "x"])
        .error,
      /unknown argument/,
    );
  });
});

describe("redeployPreflightChecks", () => {
  const world = (over = {}) => {
    const w = {
      ownerQuote: "перезапусти прод с капчей",
      deployments: [{ id: 5, sha: SHA }],
      statuses: { 5: [{ state: "inactive" }, { state: "success" }] },
      unserved: async () => [],
      images: async () => ({
        ref: "main",
        images: { api: "reg/api@sha256:1" },
        run: { url: "https://example.test/run/9", databaseId: 9 },
      }),
      calls: [],
      ...over,
    };
    w.gh = (args) => {
      w.calls.push(args);
      const p = args[1];
      if (p.includes("/statuses")) {
        return JSON.stringify(w.statuses[Number(p.split("/")[4])] ?? []);
      }
      if (p.includes("/deployments")) return JSON.stringify(w.deployments);
      throw new Error(`unexpected gh ${p}`);
    };
    return w;
  };
  const preflight = (w) =>
    runPreflight({
      checks: redeployPreflightChecks({
        sha: SHA,
        repo: "o/r",
        ownerQuote: w.ownerQuote,
        gh: w.gh,
        isAncestor: () => false,
        classified: async () => [],
        resolveImages: w.images,
        unserved: w.unserved,
      }),
      log: () => {},
    });

  it("checks the quote, that the SHA was released, and the manifest — no stage-suite, CI, gate or broadcast", () => {
    assert.deepEqual(REDEPLOY_PREFLIGHT_ORDER, [
      "owner-quote",
      "released",
      "recorded-images",
      "registry-images",
    ]);
    const names = redeployPreflightChecks({ sha: SHA, repo: "o/r" }).map(
      (c) => c.name,
    );
    assert.deepEqual(names, [...REDEPLOY_PREFLIGHT_ORDER]);
  });

  it("passes a SHA with a success production Deployment and its manifest", async () => {
    const w = world();
    assert.deepEqual(await preflight(w), { ok: true, imagesRunId: 9 });
    assert.ok(
      w.calls.some((a) =>
        a[1].includes(`deployments?sha=${SHA}&environment=production`),
      ),
      "asks for this SHA's production Deployments",
    );
  });

  it("refuses a blank owner quote before anything is asked", async () => {
    const w = world({ ownerQuote: " \n " });
    const res = await preflight(w);
    assert.equal(res.ok, false);
    assert.equal(res.failed, "owner-quote");
    assert.equal(w.calls.length, 0);
  });

  it("refuses a SHA that was never released (only failure / error records)", async () => {
    const w = world({ statuses: { 5: [{ state: "failure" }] } });
    const res = await preflight(w);
    assert.equal(res.failed, "released");
    assert.match(res.reason, /no success production Deployment/);
    assert.match(res.reason, /mode: release/);
  });
});

describe("runRedeployRecord", () => {
  const make = () => {
    const calls = [];
    return {
      calls,
      create: (args) => {
        calls.push(args);
        return { ok: true, deploymentId: 21 };
      },
      log: () => {},
    };
  };

  for (const [state, deploymentState] of [
    ["succeeded", "success"],
    ["failed", "failure"],
    ["unknown", "error"],
  ]) {
    it(`${state}: a new ${deploymentState} record with the quote, no release cut`, async () => {
      const deps = make();
      const res = await runRedeployRecord({
        sha: SHA,
        state,
        ownerQuote: "перезапусти",
        ...deps,
      });
      assert.deepEqual(res, { ok: true, deploymentId: 21, recorded: "new" });
      assert.equal(deps.calls.length, 1);
      const [args] = deps.calls;
      assert.equal(args.state, deploymentState);
      assert.equal(args.releaseTag, null);
      assert.equal(args.notesText, "");
      assert.equal(args.ownerQuote, "перезапусти");
      assert.equal(args.redeploy, true);
    });
  }

  it("writes a record even when a success Deployment of the SHA exists (one per run)", async () => {
    const deps = make();
    await runRedeployRecord({
      sha: SHA,
      state: "succeeded",
      ownerQuote: "q",
      ...deps,
    });
    await runRedeployRecord({
      sha: SHA,
      state: "succeeded",
      ownerQuote: "q",
      ...deps,
    });
    assert.equal(deps.calls.length, 2);
  });

  it("refuses a blank quote before writing anything", async () => {
    const deps = make();
    await assert.rejects(
      runRedeployRecord({
        sha: SHA,
        state: "succeeded",
        ownerQuote: "",
        ...deps,
      }),
      /owner_quote is empty/,
    );
    assert.equal(deps.calls.length, 0);
  });
});

describe("buildDeploymentPayload — redeploy", () => {
  const base = {
    sha: SHA,
    releaseTag: null,
    notesText: "",
    healthUrl: "https://api.example/v1/health",
    nowIso: "2026-10-27T00:00:00.000Z",
    redeploy: true,
  };

  it("describes the record `redeploy @ <sha12> — «<quote>»`, kind redeploy, the quote in the payload", () => {
    const { deployment, status } = buildDeploymentPayload({
      ...base,
      state: "success",
      ownerQuote: "капча ON",
    });
    assert.equal(
      deployment.description,
      `redeploy @ ${SHA.slice(0, 12)} — «капча ON»`,
    );
    assert.equal(deployment.ref, SHA);
    assert.equal(deployment.environment, "production");
    assert.equal(deployment.payload.kind, "redeploy");
    assert.equal(deployment.payload.ownerQuote, "капча ON");
    assert.equal(deployment.payload.releaseTag, null);
    assert.equal(deployment.payload.notes, "");
    assert.equal(status.state, "success");
    assert.equal(status.description, `redeploy @ ${SHA.slice(0, 12)}`);
  });

  it("a failed or lost-contact redeploy says so in its status", () => {
    const failed = buildDeploymentPayload({
      ...base,
      state: "failure",
      ownerQuote: "q",
    });
    assert.match(failed.status.description, /^redeploy failed @ /);
    assert.match(failed.deployment.description, /^failed redeploy @ /);
    const unknown = buildDeploymentPayload({
      ...base,
      state: "error",
      ownerQuote: "q",
    });
    assert.match(unknown.status.description, /^redeploy verdict unknown @ /);
  });
});

// #3439: a failed release's status names the phase it stopped in and a one-line
// reason, from the box driver's own note — not the step ds-release recorded last.
describe("3439: the failing phase and reason", () => {
  const SHA = "a".repeat(40);
  const reply = (failure, over = {}) =>
    JSON.stringify({
      release: { step: "prune", state: "failed" },
      unitAlive: false,
      driver: {
        unit: "u",
        active: "failed",
        rc: 1,
        previousSha: null,
        failure,
      },
      ...over,
    });

  it("the status line names a red smoke's phase and failing probes, not the last recorded step", () => {
    assert.equal(
      releaseStatusLine(
        reply({
          phase: "smoke",
          reason:
            "prod smoke RED (exit 1): failed probes api /v1/health — the new build is unhealthy",
        }),
      ),
      "driver=failed rc=1 step=prune state=failed phase=smoke reason=prod smoke RED (exit 1): failed probes api /v1/health — the new build is unhealthy",
    );
  });

  it("an early refusal with no recorded step still names its phase", () => {
    assert.equal(
      releaseStatusLine(
        reply(
          { phase: "postgres-verify", reason: "POSTGRES_PASSWORD is not set" },
          { release: null },
        ),
      ),
      "driver=failed rc=1 step=- state=- phase=postgres-verify reason=POSTGRES_PASSWORD is not set",
    );
  });

  it("no note (a running unit, an older driver) keeps the line it always was; garbage is unreadable", () => {
    assert.equal(
      releaseStatusLine(
        JSON.stringify({
          release: { step: "migrate", state: "running" },
          driver: { active: "active", rc: null },
        }),
      ),
      "driver=active rc=- step=migrate state=running",
    );
    assert.equal(
      releaseStatusLine(reply(null)),
      "driver=failed rc=1 step=prune state=failed",
    );
    assert.equal(releaseStatusLine("not json"), null);
    assert.equal(releaseStatusLine("null"), null);
  });

  it("bounds the note again on this side of the public log", () => {
    assert.equal(releaseFailure({ phase: "Smoke;rm", reason: "" }), null);
    assert.deepEqual(
      releaseFailure({ phase: "idp", reason: "a\u0007b\r\nc" }),
      { phase: "idp", reason: "a b c" },
    );
    const long = releaseFailure({ phase: null, reason: "x".repeat(400) });
    assert.equal(long.reason.length, FAILURE_REASON_MAX);
    assert.match(long.reason, /…$/);
    assert.equal(releaseFailure("smoke"), null);
  });

  it("record and redeploy-record take --failed-phase / --failed-reason, empty meaning none", () => {
    assert.deepEqual(
      parseRunnerArgs([
        "record",
        "--sha",
        SHA,
        "--state",
        "failed",
        "--previous-sha",
        "",
        "--failed-phase",
        "smoke",
        "--failed-reason",
        "prod smoke RED (exit 1)",
      ]).failure,
      { phase: "smoke", reason: "prod smoke RED (exit 1)" },
    );
    assert.equal(
      parseRunnerArgs([
        "redeploy-record",
        "--sha",
        SHA,
        "--state",
        "failed",
        "--failed-phase",
        "",
        "--failed-reason",
        "",
      ]).failure,
      null,
    );
    assert.deepEqual(parseRunnerArgs(["release-status", "--sha", SHA]), {
      command: "release-status",
      sha: SHA,
    });
    assert.match(
      parseRunnerArgs(["release-status", "--sha", SHA, "--failed-phase", "x"])
        .error,
      /unknown argument/,
    );
  });

  it("the failure Deployment record's status description names the phase and reason", async () => {
    const failure = {
      phase: "smoke",
      reason: "prod smoke RED (exit 1): failed probes api /v1/health",
    };
    const { status, deployment } = buildDeploymentPayload({
      sha: SHA,
      releaseTag: null,
      notesText: "",
      healthUrl: "https://api.example/v1/health",
      nowIso: "2026-10-29T00:00:00Z",
      state: "failure",
      ownerQuote: "катим",
      failure,
    });
    assert.equal(
      status.description,
      `release failed @ ${SHA.slice(0, 12)} in smoke: prod smoke RED (exit 1): failed probes api /v1/health`,
    );
    assert.deepEqual(deployment.payload.failure, failure);
    const redeploy = buildDeploymentPayload({
      sha: SHA,
      releaseTag: null,
      notesText: "",
      healthUrl: "h",
      nowIso: "n",
      state: "failure",
      ownerQuote: "q",
      redeploy: true,
      failure: { phase: "up", reason: null },
    });
    assert.equal(
      redeploy.status.description,
      `redeploy failed @ ${SHA.slice(0, 12)} in up`,
    );
    const ok = buildDeploymentPayload({
      sha: SHA,
      releaseTag: null,
      notesText: "x",
      healthUrl: "h",
      nowIso: "n",
      state: "success",
      failure,
    });
    assert.equal(
      ok.deployment.payload.failure,
      undefined,
      "a success carries no note",
    );

    const calls = [];
    await runRecord({
      sha: SHA,
      state: "failed",
      previousSha: null,
      ownerQuote: "катим",
      failure,
      cut: () => assert.fail("no cut on failure"),
      record: async (args) => (calls.push(args), { ok: true, deploymentId: 1 }),
      log: () => {},
    });
    assert.deepEqual(calls[0].failure, failure);
    const created = [];
    await runRedeployRecord({
      sha: SHA,
      state: "failed",
      ownerQuote: "q",
      failure,
      create: (args) => (created.push(args), { ok: true, deploymentId: 2 }),
      log: () => {},
    });
    assert.deepEqual(created[0].failure, failure);
  });
});

// --- #3654: the registry still serves the recorded images ----------------------

describe("registry-images pre-flight check (#3654)", () => {
  const IMAGES = { api: "reg/api@sha256:1", admin: "reg/admin@sha256:2" };
  const resolveImages = async () => ({
    ref: "main",
    images: IMAGES,
    run: { url: "https://example.test/run/7", databaseId: 7 },
  });
  const run = async (factory, unserved, extra = {}) => {
    const seen = [];
    const checks = factory({
      sha: SHA,
      repo: "o/r",
      resolveImages,
      unserved: async (args) => {
        seen.push(args);
        return unserved(args);
      },
      ...extra,
    }).filter((c) => ["recorded-images", "registry-images"].includes(c.name));
    const res = await runPreflight({ checks, log: () => {} });
    return { res, seen };
  };
  const factories = {
    release: preflightChecks,
    rollback: rollbackPreflightChecks,
    redeploy: redeployPreflightChecks,
  };

  for (const [mode, factory] of Object.entries(factories)) {
    it(`${mode}: refuses a target whose recorded digests the registry no longer serves, naming them`, async () => {
      const { res, seen } = await run(factory, async () => [
        {
          name: "admin",
          problem: "the registry serves no admin:aaaaaaaaaaaa manifest",
        },
        {
          name: "portal",
          problem: "the registry serves no portal:aaaaaaaaaaaa manifest",
        },
      ]);
      assert.equal(res.ok, false);
      assert.equal(res.failed, "registry-images");
      assert.match(res.reason, /no longer serves .*admin, portal/);
      assert.match(res.reason, /serves no admin:aaaaaaaaaaaa manifest/);
      assert.deepEqual(seen, [{ images: IMAGES, sha: SHA }]);
    });

    it(`${mode}: passes when the registry serves every recorded digest`, async () => {
      const { res } = await run(factory, async () => []);
      assert.deepEqual(res, { ok: true, imagesRunId: 7 });
    });
  }

  // #4844: a blip to the registry is asked again; the registry's answer is not.
  it("repeats a dropped registry read, and a missing image stays a refusal on the first answer", async () => {
    const digest = `sha256:${"1".repeat(64)}`;
    const images = Object.fromEntries(
      RECORDED_IMAGE_NAMES.map((n) => [n, `${IMAGE_REGISTRY}/${n}@${digest}`]),
    );
    const saved = process.env.REGISTRY_PULL_TOKEN;
    process.env.REGISTRY_PULL_TOKEN = "pull-only";
    const read = async (answer) => {
      let requests = 0;
      const missing = await unservedViaRegistry({
        images,
        sha: SHA,
        fetchImpl: retryingFetch({
          fetchImpl: async () => answer((requests += 1)),
          sleep: async () => {},
        }),
      });
      return { missing, requests };
    };
    const served = () =>
      new Response(null, { headers: { "docker-content-digest": digest } });
    try {
      const blip = await read((n) => {
        if (n === 1) throw new TypeError("fetch failed");
        return served();
      });
      assert.deepEqual(blip.missing, []);
      assert.equal(blip.requests, RECORDED_IMAGE_NAMES.length + 1);

      const pruned = await read(() => new Response(null, { status: 404 }));
      assert.equal(pruned.missing.length, RECORDED_IMAGE_NAMES.length);
      assert.equal(pruned.requests, RECORDED_IMAGE_NAMES.length);

      await assert.rejects(
        read(() => {
          throw new TypeError("fetch failed");
        }),
        /network or server failure, not a refusal/,
      );
    } finally {
      if (saved === undefined) delete process.env.REGISTRY_PULL_TOKEN;
      else process.env.REGISTRY_PULL_TOKEN = saved;
    }
  });

  it("refuses without the pull-only REGISTRY_PULL_TOKEN — the check cannot run", async () => {
    const saved = process.env.REGISTRY_PULL_TOKEN;
    delete process.env.REGISTRY_PULL_TOKEN;
    try {
      const checks = preflightChecks({
        sha: SHA,
        repo: "o/r",
        resolveImages,
      }).filter((c) => ["recorded-images", "registry-images"].includes(c.name));
      const res = await runPreflight({ checks, log: () => {} });
      assert.equal(res.ok, false);
      assert.equal(res.failed, "registry-images");
      assert.match(res.reason, /REGISTRY_PULL_TOKEN is not set/);
    } finally {
      if (saved !== undefined) process.env.REGISTRY_PULL_TOKEN = saved;
    }
  });
});
