// tools/deploy/prod-local.test.mjs — `prod.mjs --local`, the prod release driver's run
// on ds-api-prod (Issue #3157; tech spec 2026-10-16-release-pipeline-off-workstation-en.md
// §5 «Prod release driver»). The plan is a pure list `deploy()` walks with a cursor that
// refuses any other order, so the plan tests below pin the order the run executes; the
// walk itself is pinned on the source text, as prod-durable.test.mjs pins its wiring.
import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { parse as parseYaml } from "yaml";

import {
  BREAKGLASS_API_PROD,
  DEPLOY_PLAN,
  IDP_CORE_WAIT_S,
  idpCoreScript,
  OPERATOR_ONLY_STEPS,
  REDEPLOY_SKIPPED_STEPS,
  RELEASE_FAILURE_REASON_MAX,
  UNEXPECTED_FAILURE_REASON,
  compareStatus,
  deployPlan,
  descendsFromLiveVerdict,
  fetchTargetTree,
  localProdHosts,
  migrateAndUpScript,
  parseLocalFlags,
  rollbackTargetVerdict,
  planWalker,
  prodScriptOptions,
  prodShipOptions,
  recordPreviousShaScript,
  recordStorageDriverScript,
  storageDriverWord,
  recreateScript,
  releaseFailureNote,
  smokeFailureReason,
} from "./prod.mjs";
import {
  readPostgresTarget,
  readPostgresTargetFromTree,
} from "./postgres-guard.mjs";
import {
  DATA_PROD_HOP_KEY,
  LOCAL_EXECUTOR,
  PROD_LIVE_TREE,
  PROD_READ_PUBKEY,
  PROD_CASE_KEY_DIR,
  prodCaseKeyConvergeScript,
  prodReadKeyConvergeScript,
  RELEASE_DRIVER_BIN,
  RELEASE_STEP_TIMEOUT_MS,
  shipTreeCommand,
  sshBaseArgs,
} from "./lib/remote.mjs";

const BASH =
  process.platform === "win32"
    ? join(process.env.ProgramFiles, "Git", "bin", "bash.exe")
    : "bash";

const SOURCE = readFileSync(join(import.meta.dirname, "prod.mjs"), "utf8");
const deployBody = SOURCE.slice(
  SOURCE.indexOf("async function deploy("),
  SOURCE.indexOf("function cutReleaseAtDeployedSha("),
);
const SHA = "0123456789abcdef0123456789abcdef01234567";

test("3157: the local plan is the operator plan minus the pre-flight, the release cut and the Deployment record", () => {
  assert.deepEqual(
    [...OPERATOR_ONLY_STEPS],
    ["preflight", "release-cut", "deployment-record"],
  );
  assert.deepEqual(deployPlan(), [...DEPLOY_PLAN]);
  assert.deepEqual(
    deployPlan({ local: true }),
    DEPLOY_PLAN.filter((id) => !OPERATOR_ONLY_STEPS.includes(id)),
  );
  for (const id of [
    "test-token",
    "runtime-env",
    "postgres-verify",
    "previous-sha",
    "ship",
    "install",
    "rehearse",
    "data-prod-env",
    "data-prod-up",
    "backup",
    "pull",
    "boot-verify",
    "idp-core",
    "idp",
    "migrate",
    "runtime-configs",
    "verify-running-sha",
    "prune",
    "smoke",
    "finish",
  ]) {
    assert.ok(
      deployPlan({ local: true }).includes(id),
      `the box-local run keeps ${id}`,
    );
  }
});

test("3157: the smoke runs inside the release, before finish, on both paths", () => {
  for (const plan of [deployPlan(), deployPlan({ local: true })]) {
    assert.equal(plan.indexOf("finish"), plan.indexOf("smoke") + 1);
  }
  assert.equal(
    deployPlan({ local: true }).at(-1),
    "finish",
    "nothing runs on the box after finish",
  );
});

test("3157: deploy() walks exactly the plan, in its order", () => {
  const walked = [
    ...deployBody.matchAll(/walk\.(phase|operatorPhase|releasePhase)\("([a-z-]+)"\)/g),
  ];
  assert.deepEqual(
    walked.map((m) => m[2]),
    [...DEPLOY_PLAN],
  );
  for (const [, kind, id] of walked) {
    assert.equal(
      kind === "operatorPhase",
      OPERATOR_ONLY_STEPS.includes(id),
      id,
    );
    assert.equal(
      kind === "releasePhase",
      REDEPLOY_SKIPPED_STEPS.includes(id),
      id,
    );
  }
  assert.match(deployBody, /walk\.done\(\);/);
  // The operator-only phases run only when the walker says so.
  assert.match(
    deployBody,
    /walk\.operatorPhase\("preflight"\)\s*\?\s*await preflight\(hotfixRef\)\s*:\s*await readLocalRelease\(local\.imagesFile\)/,
  );
  assert.match(
    deployBody,
    /if \(walk\.operatorPhase\("release-cut"\)\) \{\s*step\("[^"]*"\);\s*releaseTag = cutReleaseAtDeployedSha\(/,
  );
  assert.match(
    deployBody,
    /if \(walk\.operatorPhase\("deployment-record"\)\) \{\s*step\("[^"]*"\);\s*await recordDeployment\(/,
  );
});

test("3157: the walker refuses a phase out of order, and a run that leaves one out", () => {
  const operator = planWalker();
  assert.equal(operator.operatorPhase("preflight"), true);
  assert.throws(
    () => operator.phase("ship"),
    /test-token was left out before ship/,
  );

  const local = planWalker({ local: true });
  assert.equal(local.operatorPhase("preflight"), false);
  for (const id of deployPlan({ local: true })) {
    if (REDEPLOY_SKIPPED_STEPS.includes(id)) assert.equal(local.releasePhase(id), true, id);
    else local.phase(id);
  }
  assert.equal(local.operatorPhase("release-cut"), false);
  assert.equal(local.operatorPhase("deployment-record"), false);
  local.done();

  const short = planWalker({ local: true });
  short.operatorPhase("preflight");
  short.phase("test-token");
  assert.throws(() => short.done(), /service-set was left out/);
  assert.throws(() => planWalker().phase("preflight"), /operator-only/);
  assert.throws(() => planWalker().operatorPhase("ship"), /runs on every path/);
  const back = planWalker({ local: true });
  back.phase("test-token");
  back.phase("service-set");
  assert.throws(() => back.phase("test-token"), /out of plan order/);
});

test("3157: on the box, api-prod is the local executor and data-prod the VPC hop with the hop key", () => {
  const hosts = localProdHosts();
  assert.equal(hosts.api, LOCAL_EXECUTOR);
  assert.equal(hosts.data, "deploy@192.168.0.10");
  assert.equal(DATA_PROD_HOP_KEY, "/home/deploy/.ssh/data-prod-hop");  // no-hardcoded-path-ok: a fixed path on the prod box (deploy's home), not on this machine
  const args = sshBaseArgs(hosts.data, ["-o", "ConnectTimeout=15"]);
  assert.deepEqual(args, [
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=4",
    "-i",
    DATA_PROD_HOP_KEY,
    "-o",
    "IdentitiesOnly=yes",
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "UserKnownHostsFile=/home/deploy/.ssh/known_hosts",  // no-hardcoded-path-ok: a fixed path on the prod box (deploy's home), not on this machine
    "-o",
    "ConnectTimeout=15",
    "deploy@192.168.0.10",
  ]);
  // The operator's aliases keep their channel byte-identical.
  assert.deepEqual(sshBaseArgs("ds-data-prod"), [
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=4",
    "ds-data-prod",
  ]);
});

test("2987: the break-glass operator path connects to ds-api-prod as breakglass", () => {
  assert.equal(BREAKGLASS_API_PROD, "breakglass@ds-api-prod");
  assert.match(
    SOURCE,
    /let API_PROD = process\.env\.DS_API_PROD_SSH \|\| BREAKGLASS_API_PROD;/,
  );
  // data-prod stays the operator's alias through its ProxyJump.
  assert.match(SOURCE, /let DATA_PROD = process\.env\.DS_DATA_PROD_SSH \|\| "ds-data-prod";/);
});

test("2987: both prod boxes use the fixed tree whatever HOME the writer has; only ds-api-prod ships as root", () => {
  assert.equal(PROD_LIVE_TREE, "/home/deploy/ds-platform");  // no-hardcoded-path-ok: the fixed prod tree on the boxes, not on this machine
  // No `~`- or `$HOME`-relative prod tree is left: the root unit runs with HOME=/root.
  assert.match(SOURCE, /const REMOTE_TREE = PROD_LIVE_TREE;/);
  assert.doesNotMatch(SOURCE, /["`]~\/ds-platform/);
  assert.doesNotMatch(SOURCE, /\$HOME\/ds-platform/);
  assert.match(SOURCE, /releaseInstallScript\(PROD_LIVE_TREE, \{ sha \}\)/);
  const box = prodShipOptions(LOCAL_EXECUTOR, { api: LOCAL_EXECUTOR, localTree: "/srv/tree" });
  assert.deepEqual(box, { liveDir: PROD_LIVE_TREE, asRoot: true, sourceDir: "/srv/tree" });
  const glass = prodShipOptions(BREAKGLASS_API_PROD, { api: BREAKGLASS_API_PROD });
  assert.deepEqual(glass, { liveDir: PROD_LIVE_TREE, asRoot: true });
  const data = prodShipOptions("ds-data-prod", { api: BREAKGLASS_API_PROD });
  assert.deepEqual(data, { liveDir: PROD_LIVE_TREE, asRoot: false });
  // The root-run ship renders the same absolute tree, never `/root/ds-platform`.
  const rootShip = shipTreeCommand(box);
  assert.ok(rootShip.startsWith("sudo -n bash -c "));
  assert.ok(rootShip.includes(`live="${PROD_LIVE_TREE}"`));
  assert.ok(!rootShip.includes("$HOME"));
});

test("2987: break-glass runs every ds-api-prod script as root; data-prod, stage and a --local run as they are", () => {
  assert.deepEqual(prodScriptOptions(BREAKGLASS_API_PROD, { api: BREAKGLASS_API_PROD }), { asRoot: true });
  assert.deepEqual(prodScriptOptions("ds-data-prod", { api: BREAKGLASS_API_PROD }), { asRoot: false });
  assert.deepEqual(prodScriptOptions("ds-stage-1", { api: BREAKGLASS_API_PROD }), { asRoot: false });
  const hosts = localProdHosts();
  assert.deepEqual(prodScriptOptions(hosts.api, { api: hosts.api }), { asRoot: false }, "the unit is root already");
  assert.deepEqual(prodScriptOptions(hosts.data, { api: hosts.api }), { asRoot: false });
  // One transport: the raw primitives are reached only through the two wrappers, and
  // the durable steps poll through the same wrapper.
  assert.equal(SOURCE.match(/\bboxScript\(/g).length, 1);
  assert.equal(SOURCE.match(/\bboxCapture\(/g).length, 1);
  assert.match(SOURCE, /return boxScript\(host, script, \{ \.\.\.options, \.\.\.prodScriptOptions\(host, \{ api: API_PROD \}\) \}\);/);
  assert.match(SOURCE, /return boxCapture\(host, script, \{ \.\.\.options, \.\.\.prodScriptOptions\(host, \{ api: API_PROD \}\) \}\);/);
  assert.match(SOURCE, /retryFailed: RETRY_FAILED,\s*capture: sshCapture,\s*\}\);/);
});

test("3157: a --local run re-points both boxes before its first step, and every data-prod step goes through DATA_PROD", () => {
  assert.match(
    SOURCE,
    /function useLocalHosts\(\) \{\s*const hosts = localProdHosts\(\);\s*API_PROD = hosts\.api;\s*DATA_PROD = hosts\.data;/,
  );
  const main = SOURCE.slice(SOURCE.indexOf("async function main("));
  assert.match(
    main,
    /if \(localUsage\.local\) \{\s*useLocalHosts\(\);\s*if \(localUsage\.local\.rollback\) await rollback\(localUsage\.local\.rollback, localUsage\.local\);\s*else await deploy\(null, localUsage\.local\);/,
  );
  assert.doesNotMatch(
    deployBody,
    /"ds-data-prod"|"ds-api-prod"/,
    "no box alias is named in deploy()",
  );
  // The failure close reaches both boxes through the same transport as every step.
  assert.match(SOURCE, /spawnSync\(\s*\.\.\.boxSpawnArgs\(host, script,/);
});

test("3157: --local takes only --images-file, and no operator flag", () => {
  assert.deepEqual(parseLocalFlags([]), { local: null });
  assert.deepEqual(parseLocalFlags(["--ref", SHA]), { local: null });
  assert.deepEqual(parseLocalFlags(["--local", "--images-file", "-"]), {
    local: { imagesFile: "-" },
  });
  assert.deepEqual(
    parseLocalFlags(["--images-file", "/tmp/m.json", "--local"]),
    {
      local: { imagesFile: "/tmp/m.json" },
    },
  );
  assert.match(parseLocalFlags(["--local"]).error, /go together/);
  assert.match(parseLocalFlags(["--images-file", "-"]).error, /go together/);
  assert.match(
    parseLocalFlags(["--local", "--images-file"]).error,
    /requires a path/,
  );
  for (const extra of [
    ["--ref", SHA],
    ["--skip-ci-check"],
    ["--allow-live-broadcast"],
    ["--release-gate-exempt", "x"],
    ["--skip-rehearsal", "x"],
    ["--postgres-artifacts", "c.json"],
    ["--retry-failed"],
  ]) {
    assert.match(
      parseLocalFlags(["--local", "--images-file", "-", ...extra]).error,
      /takes no other flag/,
      extra.join(" "),
    );
  }
});

test("4100: the data box's storage driver is one fixed word, or unavailable — no other box text", () => {
  for (const [answer, word] of [
    ["PostgreSQL checkpoint written\nstorage driver: overlay2\nlog bound: /pg\n", "overlay2"],
    ["storage driver: overlayfs\n", "overlayfs"],
    ["storage driver: unavailable — permission denied\n", "unavailable"],
    ["storage driver: Overlay2\n", "unavailable"],
    ["storage driver: overlay2 extra\n", "unavailable"],
    ["storage driver: overlay2; rm -rf /\n", "unavailable"],
    [`storage driver: ${"a".repeat(33)}\n`, "unavailable"],
    ["storage driver: \n", "unavailable"],
    ["record: hashVersion 2\n", "unavailable"],
    [undefined, "unavailable"],
  ]) {
    assert.equal(storageDriverWord(answer), word, JSON.stringify(answer));
  }
});

test("4100: the box-local run records the storage driver for status through the installed driver", () => {
  assert.equal(
    recordStorageDriverScript(SHA, "overlay2"),
    `${RELEASE_DRIVER_BIN} record-storage-driver prod ${SHA} overlay2\n`,
  );
  assert.throws(() => recordStorageDriverScript(SHA, "overlay2; id"), /storage driver/);
  const up = deployBody.slice(deployBody.indexOf('walk.releasePhase("data-prod-up")'));
  assert.match(
    up.slice(0, up.indexOf('walk.releasePhase("backup")')),
    /if \(local\) \{[\s\S]*recordStorageDriverScript\(sha, storageDriverWord\(checkpoint\)\)/,
  );
});

test("3157: the box-local run records the previous SHA for status through the installed driver", () => {
  assert.equal(
    recordPreviousShaScript(SHA, "c".repeat(40)),
    `${RELEASE_DRIVER_BIN} record-previous prod ${SHA} ${"c".repeat(40)}\n`,
  );
  assert.equal(
    recordPreviousShaScript(SHA, null),
    `${RELEASE_DRIVER_BIN} record-previous prod ${SHA} none\n`,
  );
  const previous = deployBody.slice(
    deployBody.indexOf('walk.phase("previous-sha")'),
  );
  assert.match(
    previous.slice(0, previous.indexOf('walk.phase("ship")')),
    /if \(local\) \{[\s\S]*recordPreviousShaScript\(sha, prevSha\)/,
  );
});

test("3157: the PostgreSQL target reads the same from the extracted tree as from git", () => {
  const committed = readPostgresTarget("HEAD");
  const tree = mkdtempSync(join(tmpdir(), "ds-pg-tree-"));
  try {
    for (const [path, text] of Object.entries(committed.files)) {
      const file = join(tree, "infra/deploy/compose/data-prod", path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    const fromTree = readPostgresTargetFromTree(committed.sha, tree);
    assert.deepEqual(fromTree, committed);
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
  assert.throws(
    () => readPostgresTargetFromTree(SHA, join(tmpdir(), "ds-no-such-tree")),
    /cannot read the target source tree/,
  );
});

test("3157: a box-local release refuses a SHA that does not descend from the live prod SHA", () => {
  const live = "c".repeat(40);
  for (const status of ["ahead", "identical"]) {
    assert.deepEqual(
      descendsFromLiveVerdict({ live, sha: SHA, status }),
      { ok: true },
      status,
    );
  }
  const downgrade = `${SHA} does not descend from the live prod SHA ${live.slice(0, 12)} — a downgrade is a rollback (deploy-prod.yml with mode: rollback)`;
  for (const status of ["behind", "diverged", null, "", "weird"]) {
    assert.deepEqual(
      descendsFromLiveVerdict({ live, sha: SHA, status }),
      { ok: false, reason: downgrade },
      String(status),
    );
  }
  assert.deepEqual(
    descendsFromLiveVerdict({ live: null, sha: SHA, status: "ahead" }),
    {
      ok: false,
      reason:
        "the live prod SHA is unknown (no running ds-api-prod-api-1) — release it from the workstation path",
    },
  );
});

test("3157: the descent is GitHub's compare <live>...<sha>, unauthenticated, failing closed", async () => {
  const live = "c".repeat(40);
  const calls = [];
  const answer = (response) => async (url, init) => {
    calls.push({ url, init });
    if (response instanceof Error) throw response;
    return response;
  };
  const json = (status, body) => ({
    ok: status === 200,
    status,
    json: async () => body,
  });
  assert.equal(
    await compareStatus(live, SHA, {
      fetchImpl: answer(json(200, { status: "ahead" })),
    }),
    "ahead",
  );
  assert.equal(
    calls[0].url,
    `https://api.github.com/repos/doctor-school/ds-platform/compare/${live}...${SHA}`,
  );
  assert.equal(calls[0].init.headers.Authorization, undefined, "no token");
  assert.equal(
    await compareStatus(live, SHA, { fetchImpl: answer(json(404, {})) }),
    null,
  );
  assert.equal(
    await compareStatus(live, SHA, { fetchImpl: answer(json(200, [])) }),
    null,
  );
  assert.equal(
    await compareStatus(live, SHA, { fetchImpl: answer(new Error("offline")) }),
    null,
  );
});

test("3157: the --local run checks the descent right after its previous-SHA read, before it records or ships", () => {
  const previous = deployBody.slice(
    deployBody.indexOf('walk.phase("previous-sha")'),
  );
  const phase = previous.slice(0, previous.indexOf('walk.phase("ship")'));
  const guard = phase.search(
    /descendsFromLiveVerdict\(\{\s*live: prevSha,\s*sha,/,
  );
  const read = phase.indexOf("await readLiveProdSha()");
  assert.match(
    SOURCE,
    /async function readLiveProdSha\(\) \{[^}]*docker inspect ds-api-prod-api-1/,
  );
  const record = phase.indexOf("recordPreviousShaScript(sha, prevSha)");
  assert.ok(
    read > 0 && read < guard && guard < record,
    "read → guard → record",
  );
  assert.match(
    phase.slice(guard),
    /if \(!descent\.ok\) die\(descent\.reason, \{ authored: true \}\);/,
  );
});

// The release driver runs `prod.mjs --local` (and `slot.mjs --local` for stage-main)
// from a bare codeload tree of the target commit: no `pnpm install`, so no
// node_modules (infra/deploy/bin/release-driver `cmd_run`). Every module in their
// static import closure must therefore resolve from node: built-ins and the tree.
test("3157: the box-local entries load from a bare tree of the commit, without node_modules", () => {
  const repo = join(import.meta.dirname, "../..");
  const tree = mkdtempSync(join(tmpdir(), "ds-bare-tree-"));
  try {
    const archive = spawnSync("git", ["archive", "--format=tar", "HEAD"], {
      cwd: repo,
      maxBuffer: 1 << 30,
    });
    assert.equal(archive.status, 0, String(archive.stderr));
    const untar = spawnSync("tar", ["-x", "-C", tree], {
      input: archive.stdout,
    });
    assert.equal(untar.status, 0, String(untar.stderr));
    for (const entry of ["tools/deploy/prod.mjs", "tools/staging/slot.mjs"]) {
      const url = pathToFileURL(join(tree, entry)).href;
      const run = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", `await import(${JSON.stringify(url)});`],
        { cwd: tree, encoding: "utf8" },
      );
      assert.equal(
        run.status,
        0,
        `${entry} does not load from a bare tree:
${run.stderr}`,
      );
    }
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
});

// #4721: the box-side rollback runs prod.mjs through INSTALLED_TREE_DIR, a symlink
// to trees/<sha> (lib/remote.mjs installedTreeLines). Node resolves the main
// module's import.meta.url through the link but leaves process.argv[1] as given, so
// a run-only-when-invoked-directly guard that compares the two paths skips main()
// and exits 0 having done nothing — a rollback recorded `succeeded` with no swap.
test("4721: prod.mjs invoked through a symlinked tree runs main()", () => {
  const repo = join(import.meta.dirname, "../..");
  const base = mkdtempSync(join(tmpdir(), "ds-linked-tree-"));
  try {
    const link = join(base, "tree");
    symlinkSync(repo, link, "junction");
    const run = spawnSync(
      process.execPath,
      [
        join(link, "tools/deploy/prod.mjs"),
        "--local",
        "--rollback",
        "not-a-sha",
        "--images-file",
        "-",
      ],
      { cwd: base, encoding: "utf8", input: "" },
    );
    assert.notEqual(run.status, 0, "main() never ran: the usage error is not reported");
    assert.match(run.stderr + run.stdout, /full 40-hex/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("2987: --local admits --rollback <sha> as its one mode flag", () => {
  assert.deepEqual(
    parseLocalFlags(["--local", "--rollback", SHA, "--images-file", "-"]),
    {
      local: { imagesFile: "-", rollback: SHA },
    },
  );
  assert.match(
    parseLocalFlags(["--local", "--images-file", "-", "--rollback"]).error,
    /full 40-hex/,
  );
  assert.match(
    parseLocalFlags([
      "--local",
      "--images-file",
      "-",
      "--rollback",
      SHA.slice(0, 12),
    ]).error,
    /full 40-hex/,
  );
  assert.match(
    parseLocalFlags([
      "--local",
      "--images-file",
      "-",
      "--rollback",
      SHA,
      "--ref",
      SHA,
    ]).error,
    /takes no other flag/,
  );
  assert.match(
    parseLocalFlags([
      "--local",
      "--images-file",
      "-",
      "--rollback",
      SHA,
      "--rollback",
      SHA,
    ]).error,
    /takes no other flag/,
  );
});

test("2987: the box-side rollback moves production only backwards (compare <live>...<sha> = behind)", () => {
  const live = "d".repeat(40);
  assert.deepEqual(
    rollbackTargetVerdict({ live, sha: SHA, status: "behind" }),
    { ok: true },
  );
  for (const status of ["ahead", "identical", "diverged", null]) {
    const v = rollbackTargetVerdict({ live, sha: SHA, status });
    assert.equal(v.ok, false, String(status));
    assert.match(v.reason, /not behind the live prod SHA dddddddddddd/);
  }
  assert.match(
    rollbackTargetVerdict({ live: null, sha: SHA, status: null }).reason,
    /unknown/,
  );
});

test("2987: the target tree is fetched from codeload into a directory of its own; a failed fetch is no tree", async () => {
  const base = mkdtempSync(join(tmpdir(), "ds-target-tree-"));
  try {
    const failed = await fetchTargetTree(SHA, {
      dir: join(base, "a"),
      fetchImpl: async () => ({ ok: false, status: 404 }),
    });
    assert.equal(failed, null, "an HTTP error");
    const thrown = await fetchTargetTree(SHA, {
      dir: join(base, "b"),
      fetchImpl: async () => {
        throw new Error("network");
      },
    });
    assert.equal(thrown, null, "a network error");
    let asked;
    const notTar = await fetchTargetTree(SHA, {
      dir: join(base, "c"),
      fetchImpl: async (url) => {
        asked = url;
        return {
          ok: true,
          arrayBuffer: async () =>
            Buffer.from("not a tarball"),
        };
      },
    });
    assert.equal(notTar, null, "an archive tar cannot read");
    assert.equal(
      asked,
      `https://codeload.github.com/doctor-school/ds-platform/tar.gz/${SHA}`,
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test(
  "2987: a fetched tarball is extracted with its top directory stripped",
  { skip: spawnSync("tar", ["--version"]).status !== 0 && "no tar" },
  async () => {
    const base = mkdtempSync(join(tmpdir(), "ds-target-tree-"));
    try {
      const src = join(base, "src", `ds-platform-${SHA}`, "apps/api/drizzle");
      mkdirSync(src, { recursive: true });
      writeFileSync(join(src, "0036_speaker_cutover.sql"), "-- cutover");
      const archive = join(base, "t.tar.gz");
      const tar = spawnSync("tar", [
        "czf",
        archive,
        "-C",
        join(base, "src"),
        `ds-platform-${SHA}`,
      ]);
      if (tar.status !== 0) return;
      const bytes = readFileSync(archive);
      const dir = await fetchTargetTree(SHA, {
        dir: join(base, "tree"),
        fetchImpl: async () => ({
          ok: true,
          arrayBuffer: async () =>
            bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.length,
            ),
        }),
      });
      assert.equal(dir, join(base, "tree"));
      assert.equal(
        readFileSync(
          join(dir, "apps/api/drizzle/0036_speaker_cutover.sql"),
          "utf8",
        ),
        "-- cutover",
      );
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  },
);

// --- #3313: ds-data-prod only through its verbs ----------------------------------------
import {
  DATA_READ_VERBS,
  DATA_VERBS,
  RELEASE_GATE_VERBS,
  DATA_REFUSED_EXIT,
  createDataProdClient,
  dataVerbCommand,
  BOX_ERROR_DETAIL_MAX_BYTES,
  boxErrorDetail,
  runBoxCommand,
  servesDataVerbs,
} from "./lib/data-prod.mjs";
import {
  REDEPLOY_CHECK_CONNECT_TIMEOUT,
  dataBoxUnitCheck,
  dataProdEnvPayload,
  dataProdExcept,
} from "./prod.mjs";
import { BOX_ENTRYPOINTS } from "./lib/remote.mjs";

const SHA_3313 = "0123456789abcdef0123456789abcdef01234567";
const CAPABILITIES = JSON.stringify({ role: "data", verbs: DATA_VERBS });

test("3313: a data-prod request is the ssh command itself, or the same request through sudo -n", () => {
  assert.equal(dataVerbCommand(`ship ${SHA_3313}`, "forced"), `ship ${SHA_3313}`);
  assert.equal(
    dataVerbCommand(`finish ${SHA_3313} failed`, "sudo"),
    `sudo -n env SSH_ORIGINAL_COMMAND='finish ${SHA_3313} failed' /usr/local/bin/ds-deploy-entrypoint`,
  );
  assert.equal(dataVerbCommand(`status prod ${SHA_3313}`, "forced"), `status prod ${SHA_3313}`);
  for (const bad of ["ship x'; id", "ship  x", "upload-report x", "release prod x", "check\nid", ""]) {
    assert.throws(() => dataVerbCommand(bad, "forced"), bad);
  }
  assert.throws(() => dataVerbCommand("capabilities", "shell"), /unknown data-prod command form/);
});

test("3313: only the data box's full capabilities answer counts", () => {
  assert.equal(servesDataVerbs(CAPABILITIES), true);
  assert.equal(servesDataVerbs(JSON.stringify({ role: "prod", verbs: DATA_VERBS })), false);
  assert.equal(servesDataVerbs(JSON.stringify({ role: "data", verbs: ["capabilities"] })), false);
  assert.equal(servesDataVerbs("bash: capabilities: command not found"), false);
});

function fakeDataProd(answers) {
  const calls = [];
  const run = async (host, command, options) => {
    calls.push({ host, command, input: options?.input, sshOptions: options?.sshOptions });
    const answer = answers(command, calls.length);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { calls, run };
}

test("3313: the hop's forced command answers, and every verb goes bare", async () => {
  const fake = fakeDataProd((command) => (command === "capabilities" ? CAPABILITIES : "ok"));
  const client = createDataProdClient({ host: "deploy@vpc", form: "forced", run: fake.run });
  assert.equal(await client.call(["postgres-checkpoint"], { input: "{}" }), "ok");
  await client.call(["install", SHA_3313]);
  assert.deepEqual(
    fake.calls.map((c) => c.command),
    ["capabilities", "postgres-checkpoint", `install ${SHA_3313}`],
  );
  assert.equal(fake.calls[1].input, "{}");
  assert.equal(client.knownCommand(["finish", SHA_3313, "failed"]), `finish ${SHA_3313} failed`);
});

test("3320: the workstation's breakglass shell login runs the same verbs through sudo -n, never the forced form", async () => {
  const fake = fakeDataProd((command) => {
    if (command === "capabilities") return assert.fail("the forced form is not asked from a shell login");
    if (command.includes("SSH_ORIGINAL_COMMAND='capabilities'")) return CAPABILITIES;
    return "ok";
  });
  const client = createDataProdClient({ host: "ds-data-prod", form: "sudo", run: fake.run });
  assert.equal(client.knownCommand(["finish", SHA_3313, "failed"]), null, "nothing known before the probe");
  await client.call(["backup-info"]);
  assert.deepEqual(
    fake.calls.map((c) => c.command),
    [
      "sudo -n env SSH_ORIGINAL_COMMAND='capabilities' /usr/local/bin/ds-deploy-entrypoint",
      "sudo -n env SSH_ORIGINAL_COMMAND='backup-info' /usr/local/bin/ds-deploy-entrypoint",
    ],
  );
});

test("3320: a --local run whose forced command does not answer refuses — no sudo attempt, no install", async () => {
  const fake = fakeDataProd((command) => (command === "capabilities" ? new Error("exited 2") : CAPABILITIES));
  const client = createDataProdClient({ host: "deploy@vpc", form: "forced", run: fake.run, log: () => {} });
  await assert.rejects(client.call(["check"]), /serves no data-prod verbs through the forced command/);
  await assert.rejects(client.converge(SHA_3313), /serves no data-prod verbs through the forced command/);
  assert.deepEqual(
    fake.calls.map((c) => c.command),
    ["capabilities", "capabilities"],
    "only the forced form is asked; no other command reaches the box",
  );
  assert.equal(client.knownCommand(["finish", SHA_3313, "failed"]), null);
});

test("3320: a client takes exactly one known command form", () => {
  for (const form of [undefined, "shell", "detect"]) {
    assert.throws(() => createDataProdClient({ host: "deploy@vpc", form }), /unknown data-prod command form/);
  }
});

// --- #3320: the release converges ds-data-prod itself -------------------------------
// The box proves the converge: every release runs the `converge <sha>` verb (the
// installed harden-ssh.sh --role data --from-release, which prints `nothing to change`
// once done), so a converge that stopped after the hop line went behind the forced
// command is finished by the next release instead of being read as converged.
const CONVERGE_FORCED = `converge ${SHA_3313}`;

test("3320: the forced command answering is not proof: an interrupted converge is finished by the next release", async () => {
  // Interrupted state: the hop line is already forced, deploy still holds the
  // cloud-init rule and its groups. Only the box can tell; the release asks it.
  let narrowed = false;
  const fake = fakeDataProd((command) => {
    if (command === CONVERGE_FORCED) {
      narrowed = true;
      return "harden-ssh: remove deploy's rule from /etc/sudoers.d/90-cloud-init-users";
    }
    if (command === "capabilities") return CAPABILITIES;
    if (command.includes("'capabilities'")) return new Error("exited 2");
    return "ok";
  });
  const lines = [];
  const client = createDataProdClient({ host: "deploy@vpc", form: "forced", run: fake.run, log: (l) => lines.push(l) });
  await client.converge(SHA_3313);
  assert.equal(narrowed, true, "the converge verb ran through the forced command");
  const commands = fake.calls.map((c) => c.command);
  assert.deepEqual(commands, ["capabilities", CONVERGE_FORCED, "capabilities"]);
  assert.doesNotMatch(lines.join("\n"), /already converged/);
  assert.match(lines.join("\n"), /converge .*harden-ssh\.sh --role data --from-release, through the forced command/);
  assert.match(lines.join("\n"), /converged: capabilities answers through the forced command/);
});

test("3320: a converged box runs the converge verb on every release and goes on when it changes nothing", async () => {
  const fake = fakeDataProd((command) => {
    if (command === CONVERGE_FORCED) return "harden-ssh: nothing to change";
    return command === "capabilities" ? CAPABILITIES : new Error("exited 2");
  });
  const client = createDataProdClient({ host: "deploy@vpc", form: "forced", run: fake.run, log: () => {} });
  await client.converge(SHA_3313);
  assert.deepEqual(fake.calls.map((c) => c.command), ["capabilities", CONVERGE_FORCED, "capabilities"]);
  assert.equal(client.knownCommand(["data-env"]), "data-env");
});

test("3320: the breakglass sudo form never converges ds-data-prod", async () => {
  const fake = fakeDataProd(() => CAPABILITIES);
  const client = createDataProdClient({ host: "ds-data-prod", form: "sudo", run: fake.run, log: () => {} });
  await assert.rejects(client.converge(SHA_3313), /only the hop's forced command converges/);
  assert.deepEqual(fake.calls, [], "nothing reaches the box");
});

test("3320: a failed converge, or one after which the forced command does not answer, fails the run", async () => {
  const refused = fakeDataProd((command) => {
    if (command === CONVERGE_FORCED) return new Error("converge on deploy@vpc exited 1: harden-ssh: no user breakglass");
    return command === "capabilities" ? CAPABILITIES : "ok";
  });
  const a = createDataProdClient({ host: "deploy@vpc", form: "forced", run: refused.run, log: () => {} });
  await assert.rejects(a.converge(SHA_3313), /no user breakglass/);
  assert.equal(a.knownCommand(["finish", SHA_3313, "failed"]), `finish ${SHA_3313} failed`, "finish … failed still lands");
  assert.equal(await a.call(["finish", SHA_3313, "failed"]), "ok");
  let converged = false;
  const unchanged = fakeDataProd((command) => {
    if (command === CONVERGE_FORCED) {
      converged = true;
      return "";
    }
    return command === "capabilities" && !converged ? CAPABILITIES : new Error("exited 255");
  });
  const b = createDataProdClient({ host: "deploy@vpc", form: "forced", run: unchanged.run, log: () => {} });
  await assert.rejects(b.converge(SHA_3313), /the forced command does not answer after the converge/);
  await assert.rejects(b.call(["data-env"]), /the forced command does not answer after the converge/, "no verb runs after it");
  assert.equal(b.knownCommand(["finish", SHA_3313, "failed"]), null);
});

test("3320: a failed converge after which the forced command does not answer leaves no verb to run", async () => {
  let ran = false;
  const fake = fakeDataProd((command) => {
    if (command === CONVERGE_FORCED) {
      ran = true;
      return new Error("converge on deploy@vpc exited 1");
    }
    return command === "capabilities" && !ran ? CAPABILITIES : new Error("exited 255");
  });
  const client = createDataProdClient({ host: "deploy@vpc", form: "forced", run: fake.run, log: () => {} });
  await assert.rejects(client.converge(SHA_3313), /converge on deploy@vpc exited 1/);
  assert.equal(client.knownCommand(["finish", SHA_3313, "failed"]), null);
  await assert.rejects(client.call(["check"]), /the forced command does not answer after the failed converge/);
});

test("3320: the probe requires every data verb, the converge verb included", () => {
  assert.ok(DATA_VERBS.includes("converge"));
  const before = DATA_VERBS.filter((v) => v !== "converge");
  assert.equal(servesDataVerbs(JSON.stringify({ role: "data", verbs: before })), false);
});

test("3320: the data install places harden-ssh.sh root-owned beside the entrypoints", () => {
  assert.ok(
    BOX_ENTRYPOINTS.some(({ dest, path }) => dest === "/usr/local/lib/ds-platform/harden-ssh.sh" && path === "infra/deploy/bin/harden-ssh.sh"),
  );
});

test("3320: the --local release converges ds-data-prod after its install and before any data-prod state change", () => {
  const source = readFileSync(join(import.meta.dirname, "prod.mjs"), "utf8");
  const install = source.indexOf('await dataProd().call(["install", sha]);');
  const converge = source.indexOf("if (local) await dataProd().converge(sha);");
  const env = source.indexOf('if (walk.releasePhase("data-prod-env")) {');
  assert.ok(install > 0 && converge > install && env > converge, "install → converge → data-prod-env");
});

test("3646: the --local release converges the read key on ds-api-prod right after the data converge, before any data-prod state change", () => {
  const source = readFileSync(join(import.meta.dirname, "prod.mjs"), "utf8");
  const converge = source.indexOf("if (local) await dataProd().converge(sha);");
  const read = source.indexOf(
    'if (local) await sshScript(API_PROD, prodReadKeyConvergeScript(), { label: "converge the read key" });',
  );
  const env = source.indexOf('if (walk.releasePhase("data-prod-env")) {');
  assert.ok(converge > 0 && read > converge && env > read, "data converge → read-key converge → data-prod-env");
});

test("3646: the read-key converge runs the root-owned harden-ssh.sh --role prod --from-release, and installs nothing while the tree carries no read key", () => {
  assert.equal(PROD_READ_PUBKEY, "/usr/local/lib/ds-platform/tree/infra/deploy/keys/prod-read.pub");
  assert.equal(
    prodReadKeyConvergeScript(),
    [
      `if sudo test -f ${PROD_READ_PUBKEY}; then`,
      "  sudo /usr/local/lib/ds-platform/harden-ssh.sh --role prod --from-release",
      "else",
      `  echo "harden-ssh: ${PROD_READ_PUBKEY} is absent (no read key committed yet): no read line installed"`,
      "fi",
    ].join("\n"),
  );
  for (const [present, want] of [
    [false, /no read line installed/],
    [true, /harden-ssh-called --role prod --from-release/],
  ]) {
    const script = prodReadKeyConvergeScript()
      .replaceAll("sudo test -f", present ? "true" : "false")
      .replace("sudo /usr/local/lib/ds-platform/harden-ssh.sh", "echo harden-ssh-called");
    const r = spawnSync("bash", ["-c", script], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, want);
  }
});

test("4330: the --local release generates the case-reference key on ds-api-prod right after the read-key converge", () => {
  const source = readFileSync(join(import.meta.dirname, "prod.mjs"), "utf8");
  const read = source.indexOf(
    'if (local) await sshScript(API_PROD, prodReadKeyConvergeScript(), { label: "converge the read key" });',
  );
  const caseKey = source.indexOf(
    'if (local) await sshScript(API_PROD, prodCaseKeyConvergeScript(), { label: "converge the case-reference key" });',
  );
  const env = source.indexOf('if (walk.releasePhase("data-prod-env")) {');
  assert.ok(read > 0 && caseKey > read && env > caseKey, "read-key converge → case-key converge → data-prod-env");
});

test("4330: the case-key converge generates the pair root-side once (key 0600, certificate CN ds-api-prod-case-reference), keeps it after, and never fails the release", () => {
  assert.equal(PROD_CASE_KEY_DIR, "/etc/ds-platform/prod-case");
  const work = mkdtempSync(join(tmpdir(), "case-key-"));
  try {
    const dir = join(work, "prod-case").replaceAll("\\", "/");
    // As root on the box; here `sudo` is the caller and install takes no owner.
    const script = (opts) =>
      prodCaseKeyConvergeScript(opts).replaceAll("sudo ", "").replaceAll("-o root -g root ", "");
    // Git Bash would rewrite the `/CN=…` subject as a path.
    const env = { ...process.env, MSYS_NO_PATHCONV: "1" };
    const first = spawnSync("bash", ["-c", script({ dir })], { encoding: "utf8", env });
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /case-reference key: generated/);
    const cert = readFileSync(join(work, "prod-case", "cert.pem"), "utf8");
    assert.match(cert, /^-----BEGIN CERTIFICATE-----/);
    assert.match(readFileSync(join(work, "prod-case", "key.pem"), "utf8"), /PRIVATE KEY/);
    const subject = spawnSync("openssl", ["x509", "-in", join(work, "prod-case", "cert.pem"), "-noout", "-subject"], { encoding: "utf8" });
    assert.match(subject.stdout, /CN ?= ?ds-api-prod-case-reference/);
    if (process.platform !== "win32") assert.equal(statSync(join(work, "prod-case", "key.pem")).mode & 0o777, 0o600);
    const second = spawnSync("bash", ["-c", script({ dir })], { encoding: "utf8", env });
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /case-reference key: present/);
    assert.equal(readFileSync(join(work, "prod-case", "cert.pem"), "utf8"), cert, "an existing pair is kept");
    // openssl failing leaves no half pair and the release goes on.
    const broken = spawnSync("bash", ["-c", script({ dir: `${dir}-2` }).replace("openssl req", "false")], { encoding: "utf8", env });
    assert.equal(broken.status, 0, broken.stderr);
    assert.match(broken.stdout, /WARNING case-reference key/);
    assert.ok(!existsSync(join(work, "prod-case-2", "key.pem")));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("3646: the release probe does not require the read verbs, so a box from before them takes the release that installs them", () => {
  assert.deepEqual(DATA_READ_VERBS, ["read-schema", "read-observe", "read-case", "read-sql", "rehearse", "rehearse-restore", "rehearsal-status", "recovery-bundle", "recovery-check", "recovery-put", "recovery-latest", "read-host-state", "read-secret-journal", "repo2-tunnel-drill"]);
  for (const verb of DATA_READ_VERBS) assert.ok(!DATA_VERBS.includes(verb), verb);
  assert.equal(servesDataVerbs(JSON.stringify({ role: "data", verbs: DATA_VERBS })), true);
});

test("3648: the release gate reaches the rehearsal verbs it calls; the capabilities probe still does not require them", async () => {
  assert.deepEqual([...RELEASE_GATE_VERBS], ["rehearse", "rehearsal-status"]);
  for (const verb of RELEASE_GATE_VERBS) assert.ok(DATA_READ_VERBS.includes(verb), verb);
  assert.equal(dataVerbCommand(`rehearse ${SHA_3313}`, "forced"), `rehearse ${SHA_3313}`);
  assert.equal(
    dataVerbCommand(`rehearsal-status ${SHA_3313}`, "sudo"),
    `sudo -n env SSH_ORIGINAL_COMMAND='rehearsal-status ${SHA_3313}' /usr/local/bin/ds-deploy-entrypoint`,
  );
  // rehearse-restore stays a read-path verb only: the release never measures the headroom.
  assert.throws(() => dataVerbCommand(`rehearse-restore ${SHA_3313}`, "forced"), /serves no rehearse-restore verb/);
  assert.throws(() => dataVerbCommand("read-schema", "forced"), /serves no read-schema verb/);
  assert.equal(servesDataVerbs(JSON.stringify({ role: "data", verbs: DATA_VERBS })), true);
});

test("3313: prod.mjs reaches ds-data-prod only through its verbs — no script, no shell form", () => {
  const source = readFileSync(join(import.meta.dirname, "prod.mjs"), "utf8");
  assert.doesNotMatch(source, /(sshScript|sshCapture|boxStep)\(\s*DATA_PROD\b/);
  assert.doesNotMatch(source, /shipTree\(sha, DATA_PROD\)/);
  assert.doesNotMatch(source, /postgresProbeScript\(/);
  const check = readFileSync(join(import.meta.dirname, "postgres-artifact-check.mjs"), "utf8");
  assert.match(check, /createDataProdClient\(/, "the operator check uses the data verbs");
  assert.doesNotMatch(check, /bash|spawnSync|capture/, "the operator check keeps no shell transport");
  for (const verb of ["postgres-checkpoint", "install", "data-env", "backup-info", "rollback-floor", "finish", "check", "supersede"]) {
    assert.ok(source.includes(`dataProd().call(["${verb}"`), verb);
  }
  assert.match(source, /dataProd\(\)\.command\(\["ship", sha\]\)/);
  assert.match(source, /\(client \?\? dataProd\(\)\)\.call\(\["postgres-probe"\]/);
});

test("3313: the data-env payload carries the VPC address and the immutable image ids only", () => {
  const live = { targetImages: { postgres: { id: `sha256:${"b".repeat(64)}` }, pgbackrest: { id: `sha256:${"c".repeat(64)}` } } };
  assert.deepEqual(JSON.parse(dataProdEnvPayload(live, "192.168.0.10")), {
    vpcIp: "192.168.0.10",
    images: { postgres: live.targetImages.postgres.id, pgbackrest: live.targetImages.pgbackrest.id },
  });
  assert.deepEqual(dataProdExcept({}), []);
  assert.deepEqual(dataProdExcept({ exceptUnit: "ds-prod-0123456789ab-rollback" }), ["ds-prod-0123456789ab-rollback"]);
});

test("3320: only --local takes the forced form; the workstation path keeps breakglass's sudo -n", () => {
  const source = readFileSync(join(import.meta.dirname, "prod.mjs"), "utf8");
  assert.match(source, /^let DATA_PROD_FORM = "sudo";$/m);
  assert.equal(source.match(/DATA_PROD_FORM = "forced";/g)?.length, 1);
  const useLocal = source.slice(source.indexOf("function useLocalHosts()"));
  assert.match(useLocal.slice(0, useLocal.indexOf("\n}\n")), /DATA_PROD_FORM = "forced";/);
  assert.match(source, /createDataProdClient\(\{ host: DATA_PROD, form: DATA_PROD_FORM \}\)/);
  assert.doesNotMatch(source, /bootstrapSources|treeReleaseSources/);
  const check = readFileSync(join(import.meta.dirname, "postgres-artifact-check.mjs"), "utf8");
  assert.match(check, /form: "sudo"/, "the operator check logs in as breakglass");
});

test("3354: --local admits --redeploy as its other mode flag, never with --rollback", () => {
  assert.deepEqual(
    parseLocalFlags(["--local", "--redeploy", "--images-file", "-"]),
    { local: { imagesFile: "-", redeploy: true } },
  );
  assert.deepEqual(
    parseLocalFlags(["--local", "--images-file", "-"]).local.redeploy,
    undefined,
  );
  assert.match(
    parseLocalFlags([
      "--local",
      "--redeploy",
      "--rollback",
      SHA,
      "--images-file",
      "-",
    ]).error,
    /--redeploy.*--rollback|--rollback.*--redeploy/,
  );
  assert.match(
    parseLocalFlags(["--local", "--redeploy", "--redeploy", "--images-file", "-"])
      .error,
    /takes no other flag/,
  );
  // An operator run has no redeploy: it is the box-side mode of the workflow.
  assert.match(parseLocalFlags(["--redeploy"]).error, /--local/);
});

test("3354: a redeploy skips what a rollback skips: no box tooling install, no data-prod phase, no IdP core phase", () => {
  // Spec §5 «Two trees» (a): the tooling tree is the newest forward release's, and a
  // rollback never re-installs box entrypoints nor converges ds-data-prod. A redeploy
  // of the live SHA (which, after a rollback, is older than the tooling tree) follows
  // that rule: it ships no data-prod tree and touches ds-data-prod not at all.
  assert.deepEqual(
    [...REDEPLOY_SKIPPED_STEPS],
    ["postgres-verify", "install", "data-prod-env", "rehearse", "data-prod-up", "backup", "idp-core"],
  );
  const redeploy = deployPlan({ local: true, redeploy: true });
  assert.deepEqual(
    redeploy,
    deployPlan({ local: true }).filter((id) => !REDEPLOY_SKIPPED_STEPS.includes(id)),
  );
  for (const id of [
    "test-token",
    "runtime-env",
    "previous-sha",
    "ship",
    "pull",
    "boot-verify",
    "runtime-config-validate",
    "idp",
    "migrate",
    "runtime-configs",
    "verify-running-sha",
    "prune",
    "smoke",
    "finish",
  ]) {
    assert.ok(redeploy.includes(id), `the redeploy keeps ${id}`);
  }
  // A redeploy is the box-side run only.
  assert.throws(() => deployPlan({ redeploy: true }), /--local/);
  assert.throws(() => planWalker({ redeploy: true }), /--local/);

  const walk = planWalker({ local: true, redeploy: true });
  for (const id of DEPLOY_PLAN) {
    if (OPERATOR_ONLY_STEPS.includes(id)) assert.equal(walk.operatorPhase(id), false, id);
    else if (REDEPLOY_SKIPPED_STEPS.includes(id)) assert.equal(walk.releasePhase(id), false, id);
    else walk.phase(id);
  }
  walk.done();
  const release = planWalker({ local: true });
  release.operatorPhase("preflight");
  release.phase("test-token");
  release.phase("service-set");
  release.phase("runtime-env");
  assert.equal(release.releasePhase("postgres-verify"), true);
  assert.throws(() => planWalker().phase("install"), /release-only/);
  assert.throws(() => planWalker().releasePhase("ship"), /runs on every path/);
});

test("3354: the redeploy's install, data-prod and IdP phases are guarded; it finishes on api-prod only", () => {
  const between = (from, to) => {
    const at = deployBody.indexOf(from);
    assert.ok(at > 0, from);
    return deployBody.slice(at, deployBody.indexOf(to, at));
  };
  assert.match(deployBody, /const redeploy = Boolean\(local\?\.redeploy\);/);
  const install = between('if (walk.releasePhase("install")) {', "openReleaseSha = sha;");
  for (const write of [
    "releaseInstallScript(PROD_LIVE_TREE, { sha })",
    'dataProd().call(["install", sha])',
    "dataProd().converge(sha)",
  ]) {
    assert.ok(install.includes(write), `${write} runs only inside the release's install phase`);
  }
  assert.match(
    deployBody,
    /const postgres = walk\.releasePhase\("postgres-verify"\)\s*\?\s*await preparePostgresDeployment\(/,
  );
  for (const id of ["data-prod-env", "data-prod-up", "backup", "idp-core"]) {
    assert.match(deployBody, new RegExp(`if \\(walk\\.releasePhase\\("${id}"\\)\\) \\{`), id);
  }
  // The ship: a redeploy re-ships the api-prod tree of the live SHA only.
  const ship = between('walk.phase("ship");', 'if (walk.releasePhase("install"))');
  assert.match(ship, /if \(redeploy\) \{\s*await shipTree\(sha, API_PROD\);\s*\} else \{/);
  assert.ok(ship.indexOf("shipDataProd(sha)") > ship.indexOf("} else {"));
  // The IdP converge is forward-only (#1997): a redeploy skips it. The record key is
  // the #1468 runtime-env gate's, which both run before any state change.
  assert.match(deployBody, /walk\.phase\("idp"\);\s*(\/\/[^\n]*\n\s*)?if \(!redeploy\) await provisionIdp\(sha\);/);
  // The release is open on the boxes it reached: a redeploy never calls ds-data-prod's finish.
  assert.match(
    deployBody,
    /openReleaseSha = sha;\s*openReleaseHosts = redeploy \? \[API_PROD\] : \[API_PROD, DATA_PROD\];/,
  );
  const finish = SOURCE.slice(
    SOURCE.indexOf("async function finishReleaseSucceeded("),
    SOURCE.indexOf("function closeOpenReleaseAsFailed("),
  );
  assert.match(finish, /if \(openReleaseHosts\.includes\(DATA_PROD\)\) \{\s*console\.log\(await dataProd\(\)\.call\(\["finish", sha, "succeeded"\]\)\);/);
  const close = SOURCE.slice(SOURCE.indexOf("function closeOpenReleaseAsFailed("));
  assert.match(close, /for \(const host of hosts\)/);
});

test("3354: the redeploy's swap is up -d --force-recreate without a migrate; a release keeps migrate + bare up -d", () => {
  const release = migrateAndUpScript();
  assert.match(release, /--profile migrate run --rm migrate/);
  assert.match(release, /\nsudo docker compose up -d\n/);
  assert.doesNotMatch(release, /--force-recreate/);
  const recreate = recreateScript();
  assert.match(recreate, /\nsudo docker compose up -d --force-recreate\n/);
  // No migrate: the live SHA's migrations ran when it was released, and the pre-migrate
  // backup that anchors one is a data-prod step a redeploy does not run.
  assert.doesNotMatch(recreate, /--profile migrate/);
  assert.match(
    deployBody,
    /if \(redeploy\) \{\s*step\("[^"]*"\);\s*await boxStep\(API_PROD, sha, "recreate", recreateScript\(\), "api-prod redeploy"\);\s*\} else \{/,
  );
  assert.match(deployBody, /await boxStep\(API_PROD, sha, "migrate", migrateAndUpScript\(\), "api-prod deploy"\);/);
});

test("4898: a release brings the IdP core up in its own phase, then converges the IdP, then migrates", () => {
  const at = DEPLOY_PLAN.indexOf("idp-core");
  assert.deepEqual(DEPLOY_PLAN.slice(at - 1, at + 3), ["runtime-config-validate", "idp-core", "idp", "migrate"]);
  // `deploy()` awaits each of them in that order; a red box step dies, so a core that does
  // not turn healthy stops the release before the converge and before the migration.
  const order = [
    'if (walk.releasePhase("idp-core")) {',
    'await boxStep(API_PROD, sha, "idp-core", idpCoreScript(), "api-prod IdP core");',
    'walk.phase("idp");',
    "if (!redeploy) await provisionIdp(sha);",
    'walk.phase("migrate");',
    'await boxStep(API_PROD, sha, "migrate", migrateAndUpScript(), "api-prod deploy");',
  ].map((needle) => deployBody.indexOf(needle));
  assert.ok(order[0] > 0, "the core phase is guarded");
  assert.deepEqual(order, [...order].sort((x, y) => x - y));
  assert.ok(!order.includes(-1), `${order}`);
  // A redeploy runs neither the core phase nor the converge.
  assert.ok(!deployPlan({ local: true, redeploy: true }).includes("idp-core"));
  assert.doesNotMatch(migrateAndUpScript(), /zitadel/);
});

test("4898: the core phase starts the core alone and fails when it does not turn healthy", () => {
  // The step as the box runs it (`bash -euo pipefail`), docker answering `core`.
  const run = (core) =>
    spawnSync(BASH, ["--noprofile", "--norc", "-euo", "pipefail", "-s"], {
      encoding: "utf8",
      timeout: 60_000,
      input: `cd() { :; }\nsudo() { echo "call: $*"; return ${core}; }\n${idpCoreScript()}`,
    });
  const green = run(0);
  assert.equal(green.status, 0, green.stderr);
  assert.deepEqual(
    green.stdout.split("\n").filter((line) => line.startsWith("call: ")),
    [`call: docker compose up -d --wait --wait-timeout ${IDP_CORE_WAIT_S} zitadel`],
  );
  assert.notEqual(run(1).status, 0);
});

test("4898: the wait outlasts the core's own healthcheck, so the healthcheck gives the verdict", () => {
  const compose = readFileSync(join(import.meta.dirname, "../../infra/deploy/compose/api-prod/compose.yml"), "utf8");
  const { interval, timeout, retries, start_period } = parseYaml(compose).services.zitadel.healthcheck;
  const window = parseInt(start_period) + retries * (parseInt(interval) + parseInt(timeout));
  assert.ok(IDP_CORE_WAIT_S > window, `${IDP_CORE_WAIT_S} s > ${window} s`);
  assert.ok(IDP_CORE_WAIT_S * 1000 < RELEASE_STEP_TIMEOUT_MS / 2);
});

// #3439: a failed box-side release names its phase and a one-line reason in
// `status prod <sha>` — the walker knows the phase it is in, `die()` writes the note
// the release driver records, and a red smoke names its failing probe labels.
test("3439: the walker names the phase this run is in, operator-only phases it skips excluded", () => {
  const walk = planWalker({ local: true });
  assert.equal(walk.current(), null);
  walk.operatorPhase("preflight");
  assert.equal(walk.current(), null, "a skipped operator phase is not the run's phase");
  walk.phase("test-token");
  assert.equal(walk.current(), "test-token");
  walk.phase("service-set");
  walk.phase("runtime-env");
  assert.equal(walk.releasePhase("postgres-verify"), true);
  assert.equal(walk.current(), "postgres-verify");
  const redeploy = planWalker({ local: true, redeploy: true });
  redeploy.phase("test-token");
  redeploy.phase("service-set");
  redeploy.phase("runtime-env");
  assert.equal(redeploy.releasePhase("postgres-verify"), false);
  assert.equal(redeploy.current(), "runtime-env");
});

test("3439: an authored refusal's note is the phase and its first line, control-free and bounded", () => {
  const authored = { authored: true };
  assert.deepEqual(releaseFailureNote("smoke", "prod smoke RED (exit 1)\n  more", authored), {
    phase: "smoke",
    reason: "prod smoke RED (exit 1)",
  });
  assert.deepEqual(
    releaseFailureNote("idp", "\n\n  prod IdP policy read-back REJECTED —\thint:\n  PASSWORD=x", authored),
    { phase: "idp", reason: "prod IdP policy read-back REJECTED — hint:" },
  );
  const long = releaseFailureNote("migrate", "x".repeat(500), authored);
  assert.equal(long.reason.length, RELEASE_FAILURE_REASON_MAX);
  assert.match(long.reason, /…$/);
  assert.deepEqual(releaseFailureNote("idp", "a\u0007b\u001b[31mc", authored), { phase: "idp", reason: "a b [31mc" });
});

test("3439: any other failure gets the fixed reason — no foreign Error text reaches the note", () => {
  let parseError;
  try {
    JSON.parse('{"url": postgres://u:p@h/db}');
  } catch (e) {
    parseError = e;
  }
  for (const message of [
    // the catch-all die(err.stack || err.message) of a JSON.parse error echoing its input
    parseError.stack,
    // a wrapped box command: «… on <host> exited N: <first stderr line>» (lib/remote.mjs)
    "postgres-probe: ssh capture on ds-api-prod exited 1: PASSWORD=x leaked",
    "runtime config apply failed: data-prod on ds-data-prod exited 2: postgres://u:p@h/db",
    // a network error
    "TypeError: fetch failed\n  cause: getaddrinfo ENOTFOUND u:p@h",
  ]) {
    const note = releaseFailureNote("migrate", message);
    assert.deepEqual(note, { phase: "migrate", reason: UNEXPECTED_FAILURE_REASON });
    assert.doesNotMatch(JSON.stringify(note), /PASSWORD|postgres:\/\/|u:p@h/);
  }
  assert.deepEqual(releaseFailureNote(null, "boom"), { phase: null, reason: UNEXPECTED_FAILURE_REASON });
});

test("3439: no authored refusal interpolates an Error message or box output on its first line", () => {
  const src = readFileSync(new URL("./prod.mjs", import.meta.url), "utf8");
  const calls = [...src.matchAll(/\bdie\(/g)]
    .map((m) => {
      // the call's source up to its options, which name `authored: true`
      const end = src.indexOf("authored: true", m.index);
      const next = src.indexOf("die(", m.index + 4);
      return end > 0 && (next < 0 || end < next) ? src.slice(m.index, end) : null;
    })
    .filter(Boolean);
  assert.ok(calls.length >= 15, `found ${calls.length} authored refusals`);
  for (const call of calls) {
    // the first message line ends at a `\n` escape or a raw newline inside a template
    let firstLineEnd = call.length;
    let ticks = 0;
    for (let i = 0; i < call.length; i += 1) {
      if (call[i] === "`") ticks += 1;
      if (ticks % 2 === 1 && (call.startsWith("\\n", i) || call[i] === "\n")) {
        firstLineEnd = i;
        break;
      }
    }
    assert.doesNotMatch(
      call.slice(0, firstLineEnd),
      /\$\{\s*(e|err|error)\b|\.message|\.stderr|\.stack|\$\{out\}|verdict\.detail/,
      call,
    );
  }
  // #4067: the catch-all marks only a PostgreSQL guard refusal authored (uncaughtFailure)
  assert.match(src, /const \{ message, authored \} = uncaughtFailure\(err\);\s+die\(message, \{ authored \}\);/);
  assert.match(src, /return \{ message: err\?\.stack \|\| err\?\.message \|\| String\(err\), authored: false \};/);
});

test("3439: a red smoke names its failing probe labels", () => {
  assert.equal(
    smokeFailureReason(1, ["api-health", "portal-cold"]),
    "prod smoke RED (exit 1): failed probes api-health, portal-cold — the new build is unhealthy",
  );
  assert.equal(
    smokeFailureReason(3, []),
    "prod smoke RED (exit 3) — the new build is unhealthy",
  );
});

test("3439: die() writes the note to the driver's file, the smoke hands its failing labels back", () => {
  const src = readFileSync(new URL("./prod.mjs", import.meta.url), "utf8");
  const die = src.slice(src.indexOf("\nfunction die("), src.indexOf("\n}\n", src.indexOf("\nfunction die(")));
  assert.match(die, /process\.env\.DS_RELEASE_FAILURE_FILE/);
  assert.match(die, /releaseFailureNote\(currentWalk\?\.current\(\) \?\? null, msg, \{ authored \}\)/);
  assert.match(src, /currentWalk = walk;/);
  const smoke = src.slice(src.indexOf("\nfunction runSmoke("));
  assert.match(smoke.slice(0, 2000), /DS_SMOKE_FAILED_FILE/);
  assert.match(smoke.slice(0, 2000), /smokeFailureReason\(code, /);
  const smokeSrc = readFileSync(new URL("./smoke-prod.mjs", import.meta.url), "utf8");
  assert.match(smokeSrc, /process\.env\.DS_SMOKE_FAILED_FILE/);
});

test("3819: the rehearsal runs after install, its converges and data-prod-env, before data-prod-up, backup and migrate", () => {
  const at = (id) => DEPLOY_PLAN.indexOf(id);
  // `ship` replaces the data-prod live tree and drops its compose env; only `data-prod-env`
  // writes it again, and the gate's live read is a `docker compose exec` in that tree.
  assert.equal(at("data-prod-env"), at("install") + 1);
  assert.equal(at("rehearse"), at("data-prod-env") + 1);
  assert.equal(at("data-prod-up"), at("rehearse") + 1);
  for (const later of ["data-prod-up", "backup", "migrate"]) assert.ok(at(later) > at("rehearse"), later);
  for (const plan of [deployPlan(), deployPlan({ local: true })]) assert.ok(plan.includes("rehearse"));
  assert.ok(!deployPlan({ local: true, redeploy: true }).includes("rehearse"), "a redeploy rehearses nothing");
  // A rollback walks no plan: rollback() applies no migration and runs no gate.
  const src = readFileSync(new URL("./prod.mjs", import.meta.url), "utf8");
  const rollback = src.slice(src.indexOf("async function rollback("), src.indexOf("// --- entry"));
  assert.doesNotMatch(rollback, /runRehearsalGate|rehearsal-status|"rehearse"/);
});

test("3648: the rehearse phase: after the converges and data-prod-env, the target tree's archive through the hop, a fixed failure note", () => {
  const install = deployBody.indexOf('walk.releasePhase("install")');
  const dataEnv = deployBody.indexOf('walk.releasePhase("data-prod-env")');
  const phase = deployBody.indexOf('walk.releasePhase("rehearse")');
  const dataUp = deployBody.indexOf('walk.releasePhase("data-prod-up")');
  assert.ok(install < dataEnv && dataEnv < phase && phase < dataUp, "#3819: after data-prod-env, before data-prod-up");
  assert.ok(deployBody.indexOf("dataProd().converge(sha)") < phase, "after the data-prod converge");
  assert.ok(deployBody.indexOf("openReleaseSha = sha;") < phase, "a refusal closes the open release failed");
  const body = deployBody.slice(phase, dataUp);
  assert.match(body, /parseSkipRehearsal\(process\.argv\)/);
  assert.match(body, /SKIP_REHEARSAL_FLAG/);
  assert.match(body, /this line is the audit record/);
  assert.match(body, /runRehearsalGate\(\{/);
  assert.match(body, /migrationArchive\(/);
  assert.match(body, /dataProd\(\)\.call\(/);
  assert.match(body, /die\(gate\.reason, \{ authored: true \}\)/);
  // The failure note carries the verdict and nothing more.
  assert.deepEqual(
    releaseFailureNote("rehearse", "migration 0042_x failed (SQLSTATE 23505)", { authored: true }),
    { phase: "rehearse", reason: "migration 0042_x failed (SQLSTATE 23505)" },
  );
});

test("3648: --skip-rehearsal is validated at start-up and never reaches the Actions path", () => {
  const src = readFileSync(new URL("./prod.mjs", import.meta.url), "utf8");
  const main = src.slice(src.indexOf("async function main("));
  assert.match(main, /parseSkipRehearsal\(process\.argv\)[\s\S]*?die\(skipUsage\.error\)/);
  assert.ok(main.indexOf("parseSkipRehearsal") < main.indexOf("await deploy(refUsage.ref)"));
  const workflow = readFileSync(new URL("../../.github/workflows/deploy-prod.yml", import.meta.url), "utf8");
  assert.doesNotMatch(workflow, /skip[-_]rehearsal/);
});

test("4068/4097: every run — a redeploy too — asks ds-data-prod for a running ds-prod-* unit before its first state change", () => {
  const body = deployBody.slice(deployBody.indexOf('walk.phase("previous-sha")'));
  const check = body.indexOf("await dataBoxUnitCheck(dataProd(), { redeploy })");
  assert.doesNotMatch(body, /if \(!redeploy\) \{\s*try \{\s*await dataProd\(\)\.call\(\["check"\]\)/);
  const backup = body.indexOf('walk.phase("runtime-config-backup")');
  const ship = body.indexOf('walk.phase("ship")');
  assert.ok(check > 0, "a read-only data-box live-unit check, unconditional");
  assert.ok(check < backup && backup < ship, "before the config backup and the ship");
  assert.ok(
    body.indexOf("if (!descent.ok) die(descent.reason") < check,
    "after the descent guard",
  );
  assert.ok(
    body.slice(check).includes("if (units.refused) die(`refused on ${DATA_PROD}: ${units.refused}`)"),
    "a refusal dies, naming the box's message",
  );
});

// --- #4097: a redeploy beside a running data-secret rotation ----------------------
const RUNNING_UNIT = "ds-release: refused: ds-prod-0123456789ab-data-secret.service is still running";
function checkClient(answer) {
  const fake = fakeDataProd((command) => (command === "capabilities" ? CAPABILITIES : answer(command)));
  return { fake, client: createDataProdClient({ host: "deploy@vpc", form: "forced", run: fake.run, log: () => {} }) };
}
const exited = (code, detail) =>
  Object.assign(new Error(`check on deploy@vpc exited ${code}: ${detail}`), { exitCode: code });

test("4097: a redeploy while a ds-prod-* unit runs on ds-data-prod is refused, naming the unit", async () => {
  const { client } = checkClient(() => exited(DATA_REFUSED_EXIT, RUNNING_UNIT));
  const units = await dataBoxUnitCheck(client, { redeploy: true });
  assert.match(units.refused, /ds-prod-0123456789ab-data-secret\.service is still running/);
  assert.equal(units.warning, undefined);
});

test("4097: a redeploy whose data box does not answer proceeds with the reason as a warning", async () => {
  for (const answer of [
    () => exited(255, "ssh: connect to host vpc port 22: Connection timed out"),
    () => new Error("spawn ssh ENOENT"),
  ]) {
    const { client } = checkClient(answer);
    const units = await dataBoxUnitCheck(client, { redeploy: true });
    assert.equal(units.refused, undefined);
    assert.match(units.warning, /exited 255|ENOENT/);
  }
  const silent = fakeDataProd(() => new Error("capabilities on deploy@vpc exited 255"));
  const client = createDataProdClient({ host: "deploy@vpc", form: "forced", run: silent.run, log: () => {} });
  const units = await dataBoxUnitCheck(client, { redeploy: true });
  assert.match(units.warning, /serves no data-prod verbs through the forced command/);
});

test("4097: a forward release still refuses on any failed check — a refusal and an unreachable box alike", async () => {
  for (const answer of [() => exited(DATA_REFUSED_EXIT, RUNNING_UNIT), () => exited(255, "ssh: timed out")]) {
    const { client } = checkClient(answer);
    const units = await dataBoxUnitCheck(client, { redeploy: false });
    assert.ok(units.refused);
    assert.equal(units.warning, undefined);
  }
  const silent = fakeDataProd(() => new Error("capabilities on deploy@vpc exited 255"));
  const client = createDataProdClient({ host: "deploy@vpc", form: "forced", run: silent.run, log: () => {} });
  assert.match((await dataBoxUnitCheck(client, { redeploy: false })).refused, /serves no data-prod verbs/);
});

test("4097: a check that answers lets either run go on", async () => {
  for (const redeploy of [true, false]) {
    const { fake, client } = checkClient(() => "no ds-prod-* step unit is running");
    assert.deepEqual(await dataBoxUnitCheck(client, { redeploy }), { ok: true });
    assert.deepEqual(fake.calls.map((c) => c.command), ["capabilities", "check"]);
  }
});

test("4097: a redeploy's check bounds each ssh connect — the capabilities probe and the verb — and a release's does not", async () => {
  assert.deepEqual(REDEPLOY_CHECK_CONNECT_TIMEOUT, ["-o", "ConnectTimeout=15"]);
  for (const [redeploy, expected] of [
    [true, REDEPLOY_CHECK_CONNECT_TIMEOUT],
    [false, undefined],
  ]) {
    const { fake, client } = checkClient(() => "no ds-prod-* step unit is running");
    await dataBoxUnitCheck(client, { redeploy });
    assert.deepEqual(
      fake.calls.map((c) => [c.command, c.sshOptions]),
      [
        ["capabilities", expected ?? []],
        ["check", expected],
      ],
    );
  }
});

test("4097: a box command's non-zero exit carries its exit status, so a refusal is told apart from ssh", async () => {
  const { EventEmitter } = await import("node:events");
  const { setImmediate } = await import("node:timers");
  const spawnImpl = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), { end() {} });
    setImmediate(() => {
      child.stderr.emit("data", `${RUNNING_UNIT}
`);
      child.emit("close", DATA_REFUSED_EXIT);
    });
    return child;
  };
  const error = await runBoxCommand("deploy@vpc", "check", { label: "check", spawnImpl }).catch((e) => e);
  assert.equal(error.exitCode, DATA_REFUSED_EXIT);
  assert.equal(error.message, `check on deploy@vpc exited 3: ${RUNNING_UNIT}`);
});

// --- #4139: a failed box command reports the real error, not sudo's resolver warning ---
const RESOLVER_WARNING =
  "sudo: unable to resolve host 8529185-kw435155.twc1.net: Temporary failure in name resolution";

test("4139: a failed box command's detail drops sudo's resolver warning and keeps the real error", async () => {
  const { EventEmitter } = await import("node:events");
  const { setImmediate } = await import("node:timers");
  const spawnImpl = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), { end() {} });
    setImmediate(() => {
      child.stderr.emit("data", `${RESOLVER_WARNING}\nds-release: postgres-probe: container ds-postgres is not running\n`);
      child.emit("close", 1);
    });
    return child;
  };
  const error = await runBoxCommand("deploy@vpc", "postgres-probe", { label: "probe", spawnImpl }).catch((e) => e);
  assert.equal(error.exitCode, 1);
  assert.equal(
    error.message,
    "probe on deploy@vpc exited 1: ds-release: postgres-probe: container ds-postgres is not running",
  );
});

test("4139: the detail is the last five non-empty lines minus resolver warnings, joined with ' | '", () => {
  const stderr = [
    RESOLVER_WARNING,
    "line 1",
    "",
    "sudo: unable to resolve host box: Name or service not known",
    "line 2",
    "line 3",
    "   ",
    "line 4",
    "line 5",
    "line 6",
    "",
  ].join("\r\n");
  assert.equal(boxErrorDetail(stderr), "line 2 | line 3 | line 4 | line 5 | line 6");
});

test("4139: the detail drops control characters and is bounded to BOX_ERROR_DETAIL_MAX_BYTES", () => {
  assert.equal(boxErrorDetail("a\u001b[31mred\u0007\tend\u007f"), "a[31mredend");
  const long = boxErrorDetail(`${"x".repeat(400)}\n${"я".repeat(400)}\nthe real error`);
  assert.ok(Buffer.byteLength(long, "utf8") <= BOX_ERROR_DETAIL_MAX_BYTES);
  assert.equal(BOX_ERROR_DETAIL_MAX_BYTES, 500);
  assert.ok(long.endsWith("| the real error"));
  assert.ok(long.startsWith("…"));
  assert.ok(!long.includes("\uFFFD"));
});

test("4139: a stderr of only resolver warnings gives its first line, control characters dropped", () => {
  assert.equal(boxErrorDetail(`${RESOLVER_WARNING}\n`), RESOLVER_WARNING);
  assert.equal(
    boxErrorDetail("sudo: unable to resolve host b\u001b[0m:\tName or service not known\u0007\nsudo: unable to resolve host c: x\n"),
    "sudo: unable to resolve host b[0m:Name or service not known",
  );
  assert.equal(boxErrorDetail(""), "");
});
