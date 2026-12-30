// tools/ci/post-release-digest.test.mjs — tests for the release range of the digest
// and the public posts (Issue #5266: the range starts from the SHA production ran
// before the release, read from the production Deployments). `node --test`
// (pnpm test:tools).
//
// There is NO feature-spec behind these ids: #5266 is an engineering-task
// (AGENTS.md §3.8), so the `EARS-N` titles follow the tools/** house convention
// (ADR-0006 §4 numbering style) and reference no spec clause.

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { releasedPrNumbers } from "../deploy/release-notes.mjs";
import {
  buildReleaseNotesArgs,
  previousProductionSha,
  resolveReleaseRange,
  runDigest,
  shouldPost,
} from "./post-release-digest.mjs";

// Every git call is isolated from the developer's global config: a global
// `commit.gpgsign=true` (or an identity-less machine) would otherwise fail these
// temp-repo commits locally while CI stayed green.
const GIT_ISOLATION = [
  "-c",
  "commit.gpgsign=false",
  "-c",
  "tag.gpgsign=false",
  "-c",
  "user.name=t",
  "-c",
  "user.email=t@t",
];

function git(cwd, ...args) {
  const r = spawnSync("git", [...GIT_ISOLATION, ...args], {
    cwd,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, `git ${args.join(" ")} → ${r.stderr}`);
  return (r.stdout || "").trim();
}

const LIVE = ["success"];
const SUPERSEDED = ["inactive", "success"];

/** Records newest first: `[sha, kind, statuses newest first]`. */
const recordsOf = (rows) =>
  rows.map(([sha, kind, states], i) => ({
    id: 1000 - i,
    sha,
    payload: kind === "release" ? { releaseTag: null } : { kind },
    states,
  }));

/** The Deployments API over `records`; `calls` lists the paths asked for. */
function fakeApi(records) {
  const calls = [];
  const api = (apiPath) => {
    calls.push(apiPath);
    const one = /\/deployments\/(\d+)\/statuses\?/.exec(apiPath);
    if (one)
      return records
        .find((r) => r.id === Number(one[1]))
        .states.map((state) => ({ state }));
    assert.match(apiPath, /\/deployments\?environment=production&/);
    const page = Number(/[?&]page=(\d+)/.exec(apiPath)[1]);
    return records
      .slice((page - 1) * 100, page * 100)
      .map(({ id, sha, payload }) => ({ id, sha, payload }));
  };
  return { api, calls };
}

const anchor = (rows, newSha) =>
  previousProductionSha({ newSha, api: fakeApi(recordsOf(rows)).api });

// The production records of 2026-12-30, newest first; 2eba4974e has no tag.
const DAY = [
  ["5edb1b37e", "rollback", LIVE],
  ["980241fd9", "release", SUPERSEDED],
  ["5edb1b37e", "release", SUPERSEDED],
  ["2eba4974e", "release", SUPERSEDED],
  ["974546f8f", "release", SUPERSEDED],
  ["543e7a74e", "release", SUPERSEDED],
];

test("EARS-1: the records of 2026-12-30 give every release the SHA production ran before it", async () => {
  assert.equal(await anchor(DAY, "2eba4974e"), "974546f8f");
  assert.equal(await anchor(DAY, "5edb1b37e"), "2eba4974e");
  assert.equal(await anchor(DAY, "980241fd9"), "5edb1b37e");
});

test("EARS-1.1: the release after the rollback starts from the SHA rolled back to", async () => {
  const next = [["aaaaaaaaa", "release", LIVE], ...DAY];
  assert.equal(await anchor(next, "aaaaaaaaa"), "5edb1b37e");
});

test("EARS-1.2: a re-run gives the same start while the release is the newest record and after later ones", async () => {
  assert.equal(await anchor(DAY.slice(2), "5edb1b37e"), "2eba4974e");
  assert.equal(await anchor(DAY, "5edb1b37e"), "2eba4974e");
});

test("EARS-2: a record that never succeeded is no start; a success turned inactive is", async () => {
  const rows = [
    ["new", "release", LIVE],
    ["failed", "release", ["failure"]],
    ["unknown", "release", ["error"]],
    ["pending", "release", []],
    ["was-live", "release", SUPERSEDED],
  ];
  assert.equal(await anchor(rows, "new"), "was-live");
});

test("EARS-2.1: a redeploy counts as what production ran", async () => {
  const rows = [
    ["new", "release", LIVE],
    ["live", "redeploy", SUPERSEDED],
    ["live", "release", SUPERSEDED],
    ["older", "release", SUPERSEDED],
  ];
  assert.equal(await anchor(rows, "new"), "live");
});

test("EARS-2.2: earlier records of the same SHA are passed over", async () => {
  const rows = [
    ["new", "release", LIVE],
    ["new", "redeploy", SUPERSEDED],
    ["new", "release", ["failure"]],
    ["live", "release", SUPERSEDED],
  ];
  assert.equal(await anchor(rows, "new"), "live");
});

test("EARS-2.3: a SHA released again after its rollback starts from the rollback's SHA", async () => {
  const rows = [
    ["new", "release", LIVE],
    ["base", "rollback", SUPERSEDED],
    ["new", "release", SUPERSEDED],
    ["base", "release", SUPERSEDED],
  ];
  assert.equal(await anchor(rows, "new"), "base");
});

test("EARS-3: a SHA without a successful release record starts from the newest success", async () => {
  assert.equal(await anchor(DAY, "candidate"), "5edb1b37e");
  const failed = [["candidate", "release", ["failure"]], ...DAY];
  assert.equal(await anchor(failed, "candidate"), "5edb1b37e");
});

test("EARS-3.1: no earlier success → null", async () => {
  assert.equal(await anchor([["new", "release", LIVE]], "new"), null);
  assert.equal(await anchor([], "new"), null);
});

test("EARS-4: statuses are read newest first and only as far as the first match", async () => {
  const older = Array.from({ length: 250 }, (_, i) => [
    `old${i}`,
    "release",
    SUPERSEDED,
  ]);
  const { api, calls } = fakeApi(
    recordsOf([["new", "release", LIVE], ...older]),
  );
  assert.equal(await previousProductionSha({ newSha: "new", api }), "old0");
  assert.equal(calls.length, 3, calls.join("\n"));
});

test("EARS-4.1: a release beyond the first page of records is still found", async () => {
  const newer = Array.from({ length: 150 }, (_, i) => [
    `newer${i}`,
    "release",
    SUPERSEDED,
  ]);
  const rows = [
    ...newer,
    ["new", "release", SUPERSEDED],
    ["live", "release", SUPERSEDED],
  ];
  assert.equal(await anchor(rows, "new"), "live");
});

/** A temporary repository: `commit(file, subject)` commits and returns the SHA. */
function withRepo(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-reldigest-"));
  const commit = (file, subject) => {
    fs.writeFileSync(path.join(dir, file), `${file}\n`);
    git(dir, "add", file);
    git(dir, "commit", "-q", "-m", subject);
    return git(dir, "rev-parse", "HEAD");
  };
  git(dir, "init", "-q", "-b", "main");
  return Promise.resolve(run({ dir, commit })).finally(() =>
    fs.rmSync(dir, { recursive: true, force: true }),
  );
}
const noSleep = async () => {};

test("EARS-5: a hotfix released from a side branch announces nothing twice, without any tag", () =>
  withRepo(async ({ dir, commit }) => {
    const base = commit("base.txt", "chore: base (#1)");
    git(dir, "checkout", "-q", "-b", "hotfix");
    const hotfix = commit("fix.txt", "fix: hotfix (#77)");
    git(dir, "checkout", "-q", "main");
    commit("other.txt", "feat: other (#76)");
    commit("fix.txt", "fix: hotfix (#77)");
    const newSha = commit("new.txt", "feat: new (#78)");
    const { api } = fakeApi(
      recordsOf([
        [newSha, "release", LIVE],
        [hotfix, "release", SUPERSEDED],
        [base, "release", SUPERSEDED],
      ]),
    );
    const range = await resolveReleaseRange({
      sha: newSha.slice(0, 12),
      cwd: dir,
      api,
    });
    assert.deepEqual(range, { prevSha: hotfix, newSha });
    assert.deepEqual(releasedPrNumbers({ ...range, cwd: dir }), [76, 78]);
  }));

test("EARS-5.1: no earlier successful record → the repository root", () =>
  withRepo(async ({ dir, commit }) => {
    const root = commit("a.txt", "chore: one (#1)");
    const newSha = commit("b.txt", "feat: two (#2)");
    const { api } = fakeApi(recordsOf([[newSha, "release", LIVE]]));
    assert.deepEqual(
      await resolveReleaseRange({ sha: newSha, cwd: dir, api }),
      {
        prevSha: root,
        newSha,
      },
    );
  }));

test("EARS-6: a failed read is repeated; a lasting one refuses, whatever the tags say", () =>
  withRepo(async ({ dir, commit }) => {
    const live = commit("a.txt", "chore: one (#1)");
    git(dir, "tag", "release-2026.12.30-1");
    const newSha = commit("b.txt", "feat: two (#2)");
    const { api } = fakeApi(
      recordsOf([
        [newSha, "release", LIVE],
        [live, "release", SUPERSEDED],
      ]),
    );
    let failures = 2;
    const flaky = (p) => {
      if (failures-- > 0) throw new Error("HTTP 502");
      return api(p);
    };
    const args = { sha: newSha, cwd: dir, sleep: noSleep };
    assert.equal(
      (await resolveReleaseRange({ ...args, api: flaky })).prevSha,
      live,
    );
    let tries = 0;
    const down = () => {
      tries += 1;
      throw new Error("HTTP 502");
    };
    await assert.rejects(
      resolveReleaseRange({ ...args, api: down }),
      /production Deployments.*HTTP 502/,
    );
    assert.equal(tries, 4);
  }));

test("EARS-6.1: a start or a release that is not in the local history refuses and names the SHA", () =>
  withRepo(async ({ dir, commit }) => {
    const newSha = commit("a.txt", "chore: one (#1)");
    const gone = "d".repeat(40);
    const { api } = fakeApi(
      recordsOf([
        [newSha, "release", LIVE],
        [gone, "release", SUPERSEDED],
      ]),
    );
    await assert.rejects(
      resolveReleaseRange({ sha: newSha, cwd: dir, api }),
      /dddddddddddd is not in the local history/,
    );
    await assert.rejects(
      resolveReleaseRange({ sha: gone, cwd: dir, api }),
      /dddddddddddd is not in the local history/,
    );
  }));

test("EARS-7: the digest posts the resolved range, and without one posts nothing and prints its command", async () => {
  const sha = "a".repeat(40);
  const run = async (resolveRange) => {
    const posted = [];
    const lines = [];
    await runDigest({
      newSha: sha,
      resolveRange,
      post: async (args) => {
        posted.push(args);
        return 0;
      },
      write: (line) => lines.push(line),
    });
    return { posted, out: lines.join("\n") };
  };
  const ok = await run(async () => ({ prevSha: "b".repeat(40), newSha: sha }));
  assert.deepEqual(ok.posted, [buildReleaseNotesArgs("b".repeat(40), sha)]);
  const bad = await run(async () => {
    throw new Error("the production Deployments could not be read: HTTP 502");
  });
  assert.deepEqual(bad.posted, []);
  assert.match(bad.out, /^::warning::.*HTTP 502/m);
  assert.ok(
    bad.out.includes(`gh workflow run release-digest.yml -f sha=${sha}`),
  );
});

test("EARS-8: the deployment guard only fires on a successful production deploy", () => {
  assert.equal(
    shouldPost({ state: "success", environment: "production" }),
    true,
  );
  assert.equal(
    shouldPost({ state: "failure", environment: "production" }),
    false,
  );
  assert.equal(shouldPost({ state: "success", environment: "staging" }), false);
  assert.equal(shouldPost(), false);
});
