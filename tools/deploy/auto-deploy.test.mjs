import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  POLICY_QUOTE,
  buildAutoDeployNotice,
  decideAutoDeploy,
  parseArgs,
  postRollbackHold,
  readAutoDeployFacts,
  runAutoDeployNotice,
} from "./auto-deploy.mjs";
import { AUTO_ROLLBACK_PREFIX } from "./auto-rollback.mjs";

/**
 * #4651 — the AUTO_DEPLOY trigger (release-cycle spec §10.12 item 3, skill
 * run-prod-deploy): the candidate rule, the dispatch guard (a), the hold after an
 * automatic rollback (b) and the notice.
 */
const SHA = "a".repeat(40);
const LIVE = "b".repeat(40);
const OLD = "c".repeat(40);

const release = (id, ownerQuote, state = "success") => ({
  id,
  sha: SHA,
  payload: { releaseTag: `release-${id}`, notes: "", ownerQuote },
  state,
});
const rollback = (id, reason, state = "success") => ({
  id,
  sha: LIVE,
  payload: { kind: "rollback", ownerQuote: null, reason },
  state,
});
const redeploy = (id) => ({
  id,
  sha: LIVE,
  payload: { kind: "redeploy", ownerQuote: "redeploy разрешаю" },
  state: "success",
});
const AUTO = `${AUTO_ROLLBACK_PREFIX} релиз aaaaaaaaaaaa красный на шаге smoke — x`;

/** Deployments newest first; the reader counts its status reads. */
const facts = (deployments) => {
  const reads = [];
  return {
    deployments,
    readState: async (id) => {
      reads.push(id);
      return deployments.find((d) => d.id === id).state;
    },
    reads,
  };
};

const decide = (over = {}) =>
  decideAutoDeploy({
    sha: SHA,
    candidate: { sha: SHA, relation: "ahead" },
    deployRuns: [],
    ...facts([release(1, "го в прод")]),
    ...over,
  });

describe("decideAutoDeploy — the candidate", () => {
  it("dispatches this run's SHA when it is the releasable lane candidate", async () => {
    const d = await decide();
    assert.equal(d.action, "dispatch");
    assert.equal(d.sha, SHA);
  });

  it("dispatches nothing when the candidate is another SHA — a newer stage run decides", async () => {
    for (const candidate of [
      { sha: OLD, relation: "ahead" },
      { sha: null, relation: null },
    ]) {
      const d = await decide({ candidate });
      assert.equal(d.action, "none", JSON.stringify(candidate));
    }
  });

  it("does nothing when the candidate is already live", async () => {
    const d = await decide({ candidate: { sha: SHA, relation: "live" } });
    assert.equal(d.action, "none");
    assert.match(d.text, /уже в проде/);
  });

  it("holds when the candidate cannot be placed ahead of production", async () => {
    for (const relation of ["behind", "unknown"]) {
      const d = await decide({ candidate: { sha: SHA, relation } });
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
            status,
            display_title: `Deploy prod rollback ${LIVE}`,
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
    const d = await decide({
      deployRuns: [{ status: "completed", display_title: "x", html_url: "u" }],
    });
    assert.equal(d.action, "dispatch");
  });
});

describe("decideAutoDeploy — (b) no re-release after an automatic rollback", () => {
  it("holds after an automatic rollback, saying how auto-deploy resumes", async () => {
    const d = await decide(
      facts([rollback(3, AUTO), release(2, POLICY_QUOTE), release(1, "го")]),
    );
    assert.equal(d.action, "hold");
    assert.match(d.text, /автооткат/);
    assert.match(d.text, /фикс или ревёрт/);
    assert.match(d.text, /вручную/);
    assert.match(d.text, /продолжится сам/);
  });

  it("still holds after a later release the trigger dispatched, success or not", async () => {
    for (const state of ["success", "failure"]) {
      const d = await decide(
        facts([
          release(5, POLICY_QUOTE, state),
          redeploy(4),
          rollback(3, AUTO),
          release(2, POLICY_QUOTE),
        ]),
      );
      assert.equal(d.action, "hold", state);
    }
  });

  it("a failed automatic rollback holds too", async () => {
    const d = await decide(facts([rollback(3, AUTO, "failure")]));
    assert.equal(d.action, "hold");
  });

  it("clears after a manual release succeeded after the rollback", async () => {
    const d = await decide(
      facts([
        release(5, POLICY_QUOTE),
        release(4, "го в прод — фикс #4700"),
        rollback(3, AUTO),
      ]),
    );
    assert.equal(d.action, "dispatch");
  });

  it("a failed manual release does not clear it", async () => {
    const d = await decide(
      facts([
        release(4, "го в прод — фикс #4700", "failure"),
        rollback(3, AUTO),
      ]),
    );
    assert.equal(d.action, "hold");
  });

  it("a manual rollback (not automatic) does not hold", async () => {
    const d = await decide(
      facts([rollback(3, "откат: регрессия входа"), release(2, POLICY_QUOTE)]),
    );
    assert.equal(d.action, "dispatch");
  });

  it("reads the newest manual release's state only as far as the answer needs", async () => {
    const f = facts([release(3, "го"), rollback(2, AUTO), release(1, "x")]);
    assert.equal(await postRollbackHold(f), null);
    assert.deepEqual(f.reads, [3]);
  });

  it("a payload GitHub returns as a JSON string reads the same", async () => {
    const d = await decide(
      facts([
        {
          ...rollback(3, AUTO),
          payload: JSON.stringify(rollback(3, AUTO).payload),
        },
      ]),
    );
    assert.equal(d.action, "hold");
  });
});

describe("readAutoDeployFacts", () => {
  it("reads the lane candidate, deploy-prod runs and production Deployments through gh", async () => {
    const calls = [];
    const spawn = async (cmd, args) => {
      assert.equal(cmd, "gh");
      const pathArg = args[1];
      calls.push(pathArg);
      if (pathArg.startsWith("repos/o/r/deployments?"))
        return [
          JSON.stringify({ id: 9, sha: LIVE, payload: { ownerQuote: "го" } }),
        ].join("\n");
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
        return JSON.stringify({
          status: "completed",
          display_title: "Deploy prod release x",
          html_url: "u",
        });
      throw new Error(`unexpected gh ${pathArg}`);
    };
    const f = await readAutoDeployFacts("o/r", { spawn });
    assert.deepEqual(f.candidate.sha, SHA);
    assert.equal(f.candidate.relation, "ahead");
    assert.equal(f.deployRuns.length, 1);
    assert.equal(f.deployments[0].id, 9);
    assert.equal(await f.readState(9), "success");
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
