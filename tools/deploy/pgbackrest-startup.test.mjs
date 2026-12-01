// tools/deploy/pgbackrest-startup.test.mjs — Issue #4340.
//
// The data-secret rotation unit raises postgres + pgbackrest (`DATA_UP_PERSISTENCE`)
// and then execs its verdict `repo-check.sh` into the sidecar. The sidecar's own
// entrypoint.sh is then often still running its start-up `stanza-create` / `check`,
// and both take the stanza lock under /tmp/pgbackrest: the verdict lost with `[050]`
// and the unit rolled back a valid offsite repo (box journal, 2026-11-26). What this
// locks:
// - entrypoint.sh drops the start-up marker first and writes it only after every
//   start-up pgBackRest run (repo1 and each offsite repo that is on), just before cron
//   takes PID 1 — an offsite repo whose stanza-create fails still lets it finish;
// - repo-check.sh and backup.sh (the release's backup step, the rotation's first
//   offsite full) run no pgBackRest command before that marker exists, and give up
//   with a named reason when it never appears.
// Issue #4347: an offsite stanza-create can hang on an unreachable provider for the
// whole start-up wait, and a repo1-only backup (the release's backup step) takes
// repo1's lock alone. entrypoint.sh writes a second, earlier marker once repo1's
// start-up runs end; `backup.sh full|incr` waits for that one only, while the verdict
// and `backup.sh … offsite …` still wait for the whole start-up.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SIDECAR = resolve(
  here,
  "../../infra/deploy/compose/data-prod/pgbackrest",
);
const SKIP =
  (process.platform === "win32" ||
    spawnSync("bash", ["--version"]).status !== 0) &&
  "needs Linux bash";

/** A copy of the sidecar's scripts with stubbed siblings and a stubbed PATH. */
function sandbox(t, { hangOffsite = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "pgbr-startup-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  const stubs = join(root, "stubs");
  mkdirSync(bin);
  mkdirSync(stubs);
  for (const f of readdirSync(SIDECAR).filter((f) => f.endsWith(".sh"))) {
    copyFileSync(join(SIDECAR, f), join(bin, f));
    chmodSync(join(bin, f), 0o755);
  }
  const log = join(root, "calls.log");
  const marker = join(root, "started");
  const repo1Marker = join(root, "repo1-started");
  // While it exists, repo3's stanza-create hangs (an unreachable offsite provider).
  const hang = join(root, "hang");
  if (hangOffsite) writeFileSync(hang, "");
  const stub = (dir, name, body) => {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  const seen = `$( [[ -e '${marker}' ]] && echo marker || echo no-marker )`;
  // A second probe, its own log: whether repo1's start-up marker exists at each call.
  const repo1Log = join(root, "repo1-calls.log");
  const seenRepo1 = `$( [[ -e '${repo1Marker}' ]] && echo repo1-marker || echo no-repo1-marker )`;
  // Siblings the scripts call by their own directory.
  stub(bin, "pgbackrest-offsite.sh", "exit 0");
  stub(bin, "gosu", 'shift; exec "$@"');
  stub(
    bin,
    "pgbackrest-repo.sh",
    `echo "repo$1 \${*:2} ${seen}" >> '${log}'\n` +
      `echo "repo$1 \${*:2} ${seenRepo1}" >> '${repo1Log}'\n` +
      `if [[ $1 == 3 && $2 == stanza-create ]]; then\n` +
      `  while [[ -e '${hang}' ]]; do sleep 0.1; done\n  exit 1\nfi\nexit 0`,
  );
  // PATH commands.
  stub(stubs, "gosu", 'shift; exec "$@"');
  stub(stubs, "pg_isready", "exit 0");
  stub(
    stubs,
    "pgbackrest",
    `echo "pgbackrest $* ${seen}" >> '${log}'\n` +
      `echo "pgbackrest $* ${seenRepo1}" >> '${repo1Log}'`,
  );
  stub(stubs, "cron", `echo "cron $* ${seen}" >> '${log}'`);
  const offsite = join(root, "offsite");
  mkdirSync(join(offsite, "repo3"), { recursive: true });
  writeFileSync(join(offsite, "repo3", "pgbackrest.conf"), "[ds]\n");
  const env = {
    ...process.env,
    PATH: `${stubs}${delimiter}${process.env.PATH}`,
    DS_PGBACKREST_STARTED: marker,
    DS_PGBACKREST_REPO1_STARTED: repo1Marker,
    DS_PGBACKREST_STARTUP_WAIT: "20",
    DS_PGBACKREST_ENV_FILE: join(root, "etc", "pgbackrest.env"),
    DS_PGBACKREST_OFFSITE_DIR: offsite,
  };
  const lines = (f) =>
    existsSync(f) ? readFileSync(f, "utf8").trim().split("\n") : [];
  const calls = () => lines(log);
  const repo1Calls = () => lines(repo1Log);
  return { bin, env, marker, repo1Marker, hang, calls, repo1Calls };
}

/** Runs a sidecar script; resolves with its exit status and stderr. */
function run(script, args, env) {
  const child = spawn("bash", [script, ...args], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  child.stdout.resume();
  const done = new Promise((ok) =>
    child.on("close", (status) => ok({ status, stderr })),
  );
  return { child, done };
}

const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

test(
  "4340: the start-up writes its marker only after every start-up pgBackRest run",
  { skip: SKIP },
  (t) => {
    const { bin, env, marker, calls } = sandbox(t);
    writeFileSync(marker, ""); // a container restart keeps /tmp: the old marker
    const r = spawnSync("bash", [join(bin, "entrypoint.sh")], {
      env,
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(calls(), [
      "pgbackrest --stanza=ds stanza-create no-marker",
      "pgbackrest --stanza=ds check no-marker",
      // repo3's stanza-create fails (an unreachable offsite repo): the start-up still ends.
      "repo3 stanza-create no-marker",
      "cron -f marker",
    ]);
  },
);

test(
  "4340: the verdict runs no pgBackRest command until the start-up has finished",
  { skip: SKIP },
  async (t) => {
    const { bin, env, marker, calls } = sandbox(t);
    const { done } = run(join(bin, "repo-check.sh"), ["3"], env);
    await pause(2500);
    assert.deepEqual(
      calls(),
      [],
      "the verdict waits for the sidecar's start-up",
    );
    writeFileSync(marker, "");
    const { status, stderr } = await done;
    assert.equal(
      status,
      1,
      "repo3's stub stanza-create fails, so the verdict fails",
    );
    assert.deepEqual(calls(), [
      "pgbackrest --stanza=ds stanza-create marker",
      "pgbackrest --stanza=ds check marker",
      "repo3 stanza-create marker",
    ]);
    assert.match(stderr, /waiting for the sidecar's start-up/);
  },
);

test(
  "4340: a start-up that never finishes fails the verdict with a named reason",
  { skip: SKIP },
  async (t) => {
    const { bin, env, calls } = sandbox(t);
    const { status, stderr } = await run(join(bin, "repo-check.sh"), [], {
      ...env,
      DS_PGBACKREST_STARTUP_WAIT: "2",
    }).done;
    assert.equal(status, 1);
    assert.deepEqual(calls(), []);
    assert.match(stderr, /start-up did not finish in 2 s/);
  },
);

test(
  "4340: an exec'd backup waits for the start-up too",
  { skip: SKIP },
  async (t) => {
    const { bin, env, marker, calls } = sandbox(t);
    const { done } = run(join(bin, "backup.sh"), ["incr"], env);
    await pause(2500);
    assert.deepEqual(
      calls(),
      [],
      "the backup waits for the sidecar's start-up",
    );
    writeFileSync(marker, "");
    assert.equal((await done).status, 0);
    assert.deepEqual(calls(), [
      "pgbackrest --stanza=ds --repo=1 --type=incr backup marker",
    ]);
  },
);

/** Polls until `cond()` holds; fails after `ms`. */
async function until(cond, what, ms = 10000) {
  for (const end = Date.now() + ms; !cond(); await pause(100)) {
    assert.ok(Date.now() < end, `timed out waiting for ${what}`);
  }
}

test(
  "4347: a repo1 backup starts once repo1's start-up is done, while an offsite stanza-create hangs",
  { skip: SKIP },
  async (t) => {
    const { bin, env, marker, repo1Marker, hang, calls } = sandbox(t, {
      hangOffsite: true,
    });
    const entry = run(join(bin, "entrypoint.sh"), [], env);
    t.after(() => {
      rmSync(hang, { force: true });
      entry.child.kill();
    });
    await until(
      () => calls().includes("repo3 stanza-create no-marker"),
      "the start-up's offsite stanza-create",
    );
    assert.ok(existsSync(repo1Marker), "repo1's start-up is marked done");
    assert.ok(!existsSync(marker), "the whole start-up is not");

    // The release's backup step: repo1 only — it does not wait for repo3.
    const backup = await run(join(bin, "backup.sh"), ["incr"], {
      ...env,
      DS_PGBACKREST_STARTUP_WAIT: "3",
    }).done;
    assert.equal(backup.status, 0, backup.stderr);
    assert.ok(
      calls().includes(
        "pgbackrest --stanza=ds --repo=1 --type=incr backup no-marker",
      ),
      calls().join("\n"),
    );

    // The verdict and an offsite backup still wait for the whole start-up.
    const before = calls().length;
    const offsite = run(join(bin, "backup.sh"), ["full", "offsite", "3"], env);
    const verdict = run(join(bin, "repo-check.sh"), ["3"], env);
    await pause(2500);
    assert.equal(
      calls().length,
      before,
      "nothing ran before the whole start-up ended",
    );

    rmSync(hang); // repo3's provider answers; its stub stanza-create fails, as in 4340
    assert.equal((await entry.done).status, 0);
    assert.equal((await offsite.done).status, 0);
    await verdict.done;
    const after = calls().slice(before);
    // The waiters poll once a second, so one may log before cron's stub does.
    assert.ok(after.includes("cron -f marker"), after.join("\n"));
    assert.ok(
      after.includes("repo3 --type=full backup marker"),
      after.join("\n"),
    );
    assert.ok(
      after.includes("pgbackrest --stanza=ds stanza-create marker"),
      after.join("\n"),
    );
  },
);

test(
  "4347: entrypoint.sh writes the repo1 marker only after repo1's stanza-create and check",
  { skip: SKIP },
  async (t) => {
    const { bin, env, repo1Calls } = sandbox(t);
    const { status } = await run(join(bin, "entrypoint.sh"), [], env).done;
    assert.equal(status, 0);
    assert.deepEqual(repo1Calls(), [
      "pgbackrest --stanza=ds stanza-create no-repo1-marker",
      "pgbackrest --stanza=ds check no-repo1-marker",
      "repo3 stanza-create repo1-marker",
    ]);
  },
);

test(
  "4347: a repo1 backup gives up with a named reason when repo1's start-up never ends",
  { skip: SKIP },
  async (t) => {
    const { bin, env, calls } = sandbox(t);
    const { status, stderr } = await run(join(bin, "backup.sh"), ["full"], {
      ...env,
      DS_PGBACKREST_STARTUP_WAIT: "2",
    }).done;
    assert.equal(status, 1);
    assert.deepEqual(calls(), []);
    assert.match(stderr, /repo1 start-up did not finish in 2 s/);
  },
);
