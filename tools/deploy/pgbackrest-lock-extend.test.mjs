// tools/deploy/pgbackrest-lock-extend.test.mjs — Issue #4281.
//
// The offsite buckets' default Object Lock (30 days) is set once, at upload; the
// sidecar's daily lock-extend.py keeps every current version locked. What this locks,
// against an in-memory bucket (pgbackrest-lock-extend-fake.py):
// - a current version with < 25 days left gets RetainUntilDate = now + 30 d in the
//   bucket's own mode; one with more is left alone, so nothing is ever shortened;
// - a noncurrent version younger than retention-full + the full interval + 2 (44 d)
//   is kept locked whatever sits on top of it; an older one lapses;
// - a delete marker or a newer version over a version younger than retention-full
//   (35 d) is an anomaly (counted, metric, exit 1), except the keys pgBackRest
//   rewrites in place, the recovery bundle's latest.json and BBM's key-onboarding
//   self-test objects at the bucket root (#4586);
// - 35 and 7 are pinned to pgbackrest.conf and the crontab;
// - a null VersionId, a mode other than the bucket's, a refused HEAD or PUT are
//   counted failures and exit 1; --dry-run counts and writes nothing;
// - a repo is processed only while data.env holds all four of its names — the rule
//   pgbackrest-offsite.sh turns it on by — at the endpoint and bucket its pgBackRest
//   uses; no value from the env file reaches the output;
// - the textfile metrics land where Alloy's textfile collector reads them.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SIDECAR = resolve(here, "../../infra/deploy/compose/data-prod/pgbackrest");
const SCRIPT = join(SIDECAR, "lock-extend.py");
const CONF = join(SIDECAR, "pgbackrest.conf");
const DRIVER = resolve(here, "pgbackrest-lock-extend-fake.py");
const PYTHON = ["python3", "python"].find(
  (p) => spawnSync(p, ["-c", "import sys; assert sys.version_info >= (3, 8)"]).status === 0,
);
const SKIP = !PYTHON && "needs python3";

const SECRETS = {
  2: { key: "R2KEYsecretish", secret: "R2SECRETvalue", pass: "R2CIPHERpass" },
  3: { key: "R3KEYsecretish", secret: "R3SECRETvalue", pass: "R3CIPHERpass" },
};
/** The env file entrypoint.sh freezes: `env` output, PGBACKREST_* + TZ. */
function envFile(repos, { partial = [] } = {}) {
  const lines = ["TZ=Europe/Moscow", "PGBACKREST_REPO1_S3_KEY=repo1-not-offsite"];
  for (const n of repos) {
    const s = SECRETS[n];
    lines.push(
      `PGBACKREST_REPO${n}_S3_KEY=${s.key}`,
      `PGBACKREST_REPO${n}_S3_KEY_SECRET=${s.secret}`,
      `PGBACKREST_REPO${n}_S3_ENDPOINT=s3.repo${n}.example`,
      `PGBACKREST_REPO${n}_CIPHER_PASS=${s.pass}`,
    );
  }
  for (const n of partial) {
    lines.push(`PGBACKREST_REPO${n}_S3_KEY=${SECRETS[n].key}`, `PGBACKREST_REPO${n}_S3_ENDPOINT=s3.repo${n}.example`);
  }
  return `${lines.join("\n")}\n`;
}

/** Runs lock-extend.py's main() against fake buckets; its exit, output and calls. */
function run(t, { env, scenario = {}, args = [], textfileDir, stdoutFile }) {
  const root = mkdtempSync(join(tmpdir(), "lock-extend-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const envPath = join(root, "pgbackrest.env");
  const scenarioPath = join(root, "scenario.json");
  const resultPath = join(root, "result.json");
  const textfile = textfileDir ?? join(root, "textfile");
  writeFileSync(envPath, env);
  writeFileSync(scenarioPath, JSON.stringify(scenario));
  // #4568: stdout into a file, as cron's pipe to tee — not a terminal, so Python buffers it
  const fd = stdoutFile ? openSync(stdoutFile, "w+") : null;
  const r = spawnSync(
    PYTHON,
    ["-I", "-X", "utf8", DRIVER, SCRIPT, scenarioPath, resultPath, "--",
      "--env-file", envPath, "--conf", CONF, "--textfile-dir", textfile, ...args],
    { encoding: "utf8", ...(fd === null ? {} : { stdio: ["ignore", fd, "pipe"] }) },
  );
  if (fd !== null) closeSync(fd);
  assert.ok(existsSync(resultPath), `driver crashed: ${r.stderr}`);
  const result = JSON.parse(readFileSync(resultPath, "utf8"));
  const metrics = existsSync(textfile)
    ? Object.fromEntries(readdirSync(textfile).map((f) => [f, readFileSync(join(textfile, f), "utf8")]))
    : {};
  return { ...result, status: r.status, out:(`${r.stdout ?? ""}${r.stderr}`).replace(/\r\n/g, "\n"), textfile, metrics };
}

const v = (Key, until_days, extra = {}) => ({ Key, VersionId: `v-${Key}`, mode: "COMPLIANCE", until_days, ...extra });

describe("4281: lock-extend.py keeps every current offsite version locked", { skip: SKIP }, () => {
  it("extends a current version under 25 days to now + 30 d in the bucket's mode, never shortens", (t) => {
    const r = run(t, {
      env: envFile([3]),
      scenario: { repo3: { versions: [v("a", 3), v("b", 24.9), v("c", 25.5), v("d", 29), v("e", null, { mode: null })] } },
    });
    assert.equal(r.exit, 0, r.out);
    assert.deepEqual(r.puts.map((p) => p.Key).sort(), ["a", "b", "e"]);
    for (const p of r.puts) {
      assert.equal(p.Mode, "COMPLIANCE");
      assert.equal(p.VersionId, `v-${p.Key}`);
      assert.ok(Math.abs(p.days - 30) < 0.01, `${p.Key}: ${p.days}`);
    }
    assert.match(r.out, /^lock-extend: repo=3 mode=COMPLIANCE dry_run=0 success=1 versions=5 extended=3 failed=0 young_delete_markers=0 young_overwrites=0 min_remaining_days=25\.50$/m);
  });

  it("uses GOVERNANCE for repo2 (IDrive e2) and COMPLIANCE for repo3 (Onidel)", (t) => {
    const r = run(t, {
      env: envFile([2, 3]),
      scenario: {
        repo2: { versions: [v("x", 1, { mode: "GOVERNANCE" })] },
        repo3: { versions: [v("y", 1)] },
      },
    });
    assert.equal(r.exit, 0, r.out);
    assert.deepEqual(
      r.puts.map((p) => [p.repo, p.Key, p.Mode]).sort(),
      [[2, "x", "GOVERNANCE"], [3, "y", "COMPLIANCE"]],
    );
  });

  it("an overwrite of a young key pgBackRest never rewrites: old version extended, anomaly, exit 1", (t) => {
    const k = "pgbackrest/archive/ds/17-1/0000000100000001/000000010000000100000042-abc.gz";
    const r = run(t, {
      env: envFile([3]),
      scenario: {
        repo3: {
          versions: [
            v(k, 3, { IsLatest: false, age_days: 10, VersionId: "old" }),
            v(k, 30, { VersionId: "new" }),
          ],
        },
      },
    });
    assert.equal(r.exit, 1, r.out);
    assert.deepEqual(r.puts.map((p) => `${p.Key}/${p.VersionId}/${p.Mode}`), [`${k}/old/COMPLIANCE`]);
    assert.match(r.out, /young_delete_markers=0 young_overwrites=1/);
    assert.match(r.out, /000000010000000100000042-abc\.gz: overwritten while younger than 35 days/);
    const m3 = r.metrics["backup_offsite_lockrefresh_ds-pgbackrest_repo3.prom"];
    assert.match(m3, /^backup_offsite_lock_refresh_young_overwrites\{.*\} 1$/m);
    assert.match(m3, /^backup_offsite_lock_refresh_failed_objects\{.*\} 0$/m);
    assert.match(m3, /^backup_offsite_lock_refresh_success\{.*\} 0$/m);
  });

  it("an overwrite of what pgBackRest rewrites in place: old version extended, no anomaly", (t) => {
    const rewritten = [
      "pgbackrest/backup/ds/backup.info",
      "pgbackrest/backup/ds/backup.info.copy",
      "pgbackrest/archive/ds/archive.info",
      "pgbackrest/archive/ds/archive.info.copy",
      "pgbackrest/backup/ds/20261201-043000F/backup.manifest.copy",
      "recovery-bundle/data-prod/latest.json",
    ];
    const versions = rewritten.flatMap((k) => [
      v(k, 3, { IsLatest: false, age_days: 3, VersionId: "old" }),
      v(k, 30, { VersionId: "new" }),
    ]);
    const r = run(t, { env: envFile([3]), scenario: { repo3: { versions } } });
    assert.equal(r.exit, 0, r.out);
    assert.deepEqual(r.puts.map((p) => p.Key).sort(), [...rewritten].sort());
    assert.ok(r.puts.every((p) => p.VersionId === "old"));
    assert.match(r.out, /young_delete_markers=0 young_overwrites=0/);
  });

  it("the allowlist is by basename under the repo path only", (t) => {
    const r = run(t, {
      env: envFile([3]),
      scenario: {
        repo3: {
          versions: [
            v("elsewhere/backup.info", 3, { IsLatest: false, age_days: 3, VersionId: "old" }),
            v("elsewhere/backup.info", 30, { VersionId: "new" }),
          ],
        },
      },
    });
    assert.equal(r.exit, 1, r.out);
    assert.match(r.out, /young_overwrites=1/);
  });

  it("4586: BBM's onboard self-test objects at the bucket root (deleted, overwritten): still locked, no anomaly", (t) => {
    const del = "onboard-selftest-rw-1796093501"; // written, then a delete marker
    const rw = "policy-selftest-1796093528"; // written twice
    const r = run(t, {
      env: envFile([2]),
      scenario: {
        repo2: {
          versions: [
            v(del, 3, { IsLatest: false, age_days: 7, mode: "GOVERNANCE" }),
            v(rw, 3, { IsLatest: false, age_days: 7, VersionId: "old", mode: "GOVERNANCE" }),
            v(rw, 30, { age_days: 6, VersionId: "new", mode: "GOVERNANCE" }),
          ],
          markers: [{ Key: del, VersionId: "dm", age_days: 7 }],
        },
      },
    });
    assert.equal(r.exit, 0, r.out);
    // Lock extension is unchanged: the self-test versions are kept locked too.
    assert.deepEqual(r.puts.map((p) => `${p.Key}/${p.VersionId}`).sort(), [`${del}/v-${del}`, `${rw}/old`]);
    assert.match(r.out, /^lock-extend: repo=2 mode=GOVERNANCE dry_run=0 success=1 versions=3 extended=2 failed=0 young_delete_markers=0 young_overwrites=0 /m);
    assert.doesNotMatch(r.out, /PROBLEM/);
    const m2 = r.metrics["backup_offsite_lockrefresh_ds-pgbackrest_repo2.prom"];
    assert.match(m2, /^backup_offsite_lock_refresh_success\{.*\} 1$/m);
    assert.match(m2, /^backup_offsite_lock_refresh_young_delete_markers\{.*\} 0$/m);
  });

  for (const [what, key] of [
    ["under the repo path", "pgbackrest/archive/ds/17-1/0000000100000001/000000010000000100000042-abc.gz"],
    ["outside the repo path, not a self-test", "recovery-bundle/data-prod/20261206-031500.tar.age"],
    ["a self-test prefix below the bucket root", "x/onboard-selftest-1"],
  ]) {
    it(`4586: a young delete marker ${what} is still an anomaly`, (t) => {
      const r = run(t, {
        env: envFile([2]),
        scenario: {
          repo2: {
            versions: [v(key, 3, { IsLatest: false, age_days: 7, mode: "GOVERNANCE" })],
            markers: [{ Key: key, VersionId: "dm", age_days: 7 }],
          },
        },
      });
      assert.equal(r.exit, 1, r.out);
      assert.match(r.out, / success=0 versions=1 extended=1 failed=0 young_delete_markers=1 young_overwrites=0 /);
      assert.ok(r.out.includes(`${key}: delete marker over a version younger than 35 days`), r.out);
    });
  }

  it("a delete marker over a 40-day version: extended (still needed), no anomaly", (t) => {
    const r = run(t, {
      env: envFile([3]),
      scenario: {
        repo3: {
          versions: [v("pgbackrest/backup/ds/20261020-043000F.bundle/1", 2, { IsLatest: false, age_days: 40 })],
          markers: [{ Key: "pgbackrest/backup/ds/20261020-043000F.bundle/1", VersionId: "dm", age_days: 1 }],
        },
      },
    });
    assert.equal(r.exit, 0, r.out);
    assert.equal(r.puts.length, 1);
    assert.match(r.out, /young_delete_markers=0 young_overwrites=0/);
  });

  it("a delete marker over a 50-day version: left to lapse", (t) => {
    const r = run(t, {
      env: envFile([3]),
      scenario: {
        repo3: {
          versions: [v("live", 2), v("gone", 2, { IsLatest: false, age_days: 50 })],
          markers: [{ Key: "gone", VersionId: "dm", age_days: 1 }],
        },
      },
    });
    assert.equal(r.exit, 0, r.out);
    assert.deepEqual(r.puts.map((p) => p.Key), ["live"]);
  });

  it("a delete marker over a young version: extended, anomaly, exit 1; never shortens", (t) => {
    const r = run(t, {
      env: envFile([3]),
      scenario: {
        repo3: {
          versions: [
            v("fresh", 3, { IsLatest: false, age_days: 10, VersionId: "v1" }),
            v("fresh", 3, { IsLatest: false, age_days: 12, VersionId: "v0" }),
            v("fresh2", 28, { IsLatest: false, age_days: 2 }),
          ],
          markers: [
            { Key: "fresh", VersionId: "dm-1", age_days: 1 },
            { Key: "fresh2", VersionId: "dm-2", age_days: 1 },
          ],
        },
      },
    });
    assert.equal(r.exit, 1, r.out);
    // "fresh2" keeps its 28 days: never shortened, not re-put.
    assert.deepEqual(r.puts.map((p) => `${p.Key}/${p.VersionId}`).sort(), ["fresh/v0", "fresh/v1"]);
    assert.match(r.out, /young_delete_markers=2 young_overwrites=0/);
    assert.match(r.out, /fresh: delete marker over a version younger than 35 days/);
    const m3 = r.metrics["backup_offsite_lockrefresh_ds-pgbackrest_repo3.prom"];
    assert.match(m3, /^backup_offsite_lock_refresh_young_delete_markers\{.*\} 2$/m);
  });

  it("pgBackRest's clean-up of an aborted backup set (no completed manifest): extended, no anomaly", (t) => {
    const set = "pgbackrest/backup/ds/20261129-043000F_20261202-043000I/";
    const r = run(t, {
      env: envFile([3]),
      scenario: {
        repo3: {
          versions: [
            v(`${set}bundle/1`, 3, { IsLatest: false, age_days: 2 }),
            v(`${set}backup.manifest.copy`, 3, { IsLatest: false, age_days: 2 }),
          ],
          markers: [
            { Key: `${set}bundle/1`, VersionId: "dm-1", age_days: 1 },
            { Key: `${set}backup.manifest.copy`, VersionId: "dm-2", age_days: 1 },
          ],
        },
      },
    });
    assert.equal(r.exit, 0, r.out);
    assert.equal(r.puts.length, 2);
    assert.match(r.out, /young_delete_markers=0 young_overwrites=0/);
  });

  it("a set resumed and completed after the clean-up: no anomaly", (t) => {
    const set = "pgbackrest/backup/ds/20261129-043000F/";
    const r = run(t, {
      env: envFile([3]),
      scenario: {
        repo3: {
          versions: [
            v(`${set}bundle/7`, 3, { IsLatest: false, age_days: 4 }),
            v(`${set}bundle/7`, 30, { age_days: 3.5, VersionId: "rewritten" }),
            v(`${set}backup.manifest`, 30, { age_days: 3, VersionId: "done" }),
          ],
        },
      },
    });
    assert.equal(r.exit, 0, r.out);
    assert.match(r.out, /young_delete_markers=0 young_overwrites=0/);
  });

  it("a delete marker inside a completed backup set: anomaly, exit 1", (t) => {
    const set = "pgbackrest/backup/ds/20261129-043000F/";
    const r = run(t, {
      env: envFile([3]),
      scenario: {
        repo3: {
          versions: [
            v(`${set}bundle/1`, 3, { IsLatest: false, age_days: 5 }),
            v(`${set}backup.manifest`, 30, { age_days: 5, VersionId: "done" }),
          ],
          markers: [{ Key: `${set}bundle/1`, VersionId: "dm", age_days: 1 }],
        },
      },
    });
    assert.equal(r.exit, 1, r.out);
    assert.deepEqual(r.puts.map((p) => p.Key), [`${set}bundle/1`]);
    assert.match(r.out, /young_delete_markers=1 young_overwrites=0/);
  });

  it("the image installs the pinned boto3 + botocore and fails its build without them", () => {
    const df = readFileSync(join(SIDECAR, "Dockerfile"), "utf8");
    assert.match(df, /^ARG PYTHON3_BOTO3_PACKAGE=1\.26\.27\+dfsg-1$/m);
    assert.match(df, /^ARG PYTHON3_BOTOCORE_PACKAGE=1\.29\.27\+repack-1$/m);
    // Inside the apt-get install of the RUN, not merely declared.
    const install = df.match(/apt-get install -y --no-install-recommends \\\n([\s\S]*?)\n\s*&&/);
    assert.ok(install, "apt-get install block");
    assert.match(install[1], /"python3-boto3=\$\{PYTHON3_BOTO3_PACKAGE\}"/);
    assert.match(install[1], /"python3-botocore=\$\{PYTHON3_BOTOCORE_PACKAGE\}"/);
    assert.match(df, /&& python3 -I -c 'import boto3, botocore\.config' \\$/m);
    assert.match(df, /^COPY lock-extend\.py \/usr\/local\/bin\/lock-extend\.py$/m);
    assert.match(df, /&& \/usr\/local\/bin\/lock-extend\.py --help >\/dev\/null \\$/m);
    assert.match(readFileSync(SCRIPT, "utf8"), /^#!\/usr\/bin\/python3 -I\n/);
    assert.match(
      readFileSync(join(SIDECAR, "crontab"), "utf8"),
      // The summary line reaches the container log (cron's PID 1 stdout) and the file.
      /^47 5 \* \* \* \/usr\/local\/bin\/lock-extend\.py 2>&1 \| tee -a \/var\/log\/pgbackrest\/lock-extend\.log >\/proc\/1\/fd\/1$/m,
    );
  });

  it("pins 35 and 7 to their sources: pgbackrest.conf's retention and the weekly offsite full", () => {
    const conf = readFileSync(CONF, "utf8");
    for (const n of [2, 3]) {
      assert.match(conf, new RegExp(`^#repo${n}: repo${n}-retention-full-type=time$`, "m"));
      assert.match(conf, new RegExp(`^#repo${n}: repo${n}-retention-full=35$`, "m"));
    }
    const fulls = readFileSync(join(SIDECAR, "crontab"), "utf8")
      .split("\n")
      .filter((l) => /backup\.sh full offsite/.test(l));
    // One offsite full a week: a single day-of-week, every week.
    assert.deepEqual(fulls.map((l) => l.trim().split(/\s+/).slice(2, 5)), [["*", "*", "0"]]);
    const r = spawnSync(
      PYTHON,
      ["-I", "-c", [
        "import importlib.util, sys",
        "s = importlib.util.spec_from_file_location('le', sys.argv[1])",
        "m = importlib.util.module_from_spec(s); s.loader.exec_module(m)",
        "print(m.FULL_INTERVAL_DAYS, m.KEEP_MARGIN_DAYS, m.LOCK_DAYS, m.REFRESH_BELOW_DAYS)",
      ].join("\n"), SCRIPT],
      { encoding: "utf8" },
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), "7 2 30 25");
  });

  it("counts a null VersionId and a mode other than the bucket's as failures, exit 1", (t) => {
    const r = run(t, {
      env: envFile([3]),
      scenario: {
        repo3: {
          versions: [
            v("ok", 2),
            { Key: "nullver", VersionId: "null", mode: "COMPLIANCE", until_days: 2 },
            { Key: "noid", mode: "COMPLIANCE", until_days: 2 },
            v("gov", 2, { mode: "GOVERNANCE" }),
          ],
        },
      },
    });
    assert.equal(r.exit, 1, r.out);
    assert.deepEqual(r.puts.map((p) => p.Key), ["ok"]);
    assert.match(r.out, /failed=3/);
    assert.match(r.out, /nullver/);
    assert.match(r.out, /gov: retention GOVERNANCE, bucket COMPLIANCE/);
  });

  it("counts a refused HEAD or PUT as a failure, exit 1; a version gone between LIST and HEAD is not one", (t) => {
    const r = run(t, {
      env: envFile([3]),
      scenario: {
        repo3: {
          versions: [
            v("head", 2, { head_error: "AccessDenied" }),
            v("put", 2, { put_error: "AccessDenied" }),
            v("vanished", 2, { head_error: "NoSuchVersion" }),
          ],
        },
      },
    });
    assert.equal(r.exit, 1, r.out);
    assert.match(r.out, /failed=2/);
    assert.match(r.out, /head: HEAD failed \(AccessDenied\)/);
    assert.match(r.out, /put: put_object_retention refused \(AccessDenied\)/);
  });

  it("an unreachable repo fails that repo, the other still runs", (t) => {
    const r = run(t, {
      env: envFile([2, 3]),
      scenario: { repo2: { client_error: "EndpointConnectionError" }, repo3: { versions: [v("y", 1)] } },
    });
    assert.equal(r.exit, 1, r.out);
    assert.deepEqual(r.puts.map((p) => p.Key), ["y"]);
    assert.match(r.out, /repo2: .*EndpointConnectionError/);
    assert.match(
      r.out,
      /^lock-extend: repo=2 mode=GOVERNANCE dry_run=0 success=0 versions=na extended=na failed=na young_delete_markers=na young_overwrites=na min_remaining_days=na$/m,
    );
    assert.match(r.out, /^lock-extend: repo=3 mode=COMPLIANCE dry_run=0 success=1 versions=1 extended=1 /m);
  });

  it("4568: each repo's summary line is written out as the repo ends, not held in a buffer until the run exits", (t) => {
    const root = mkdtempSync(join(tmpdir(), "lock-extend-out-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const stdoutFile = join(root, "stdout");
    const r = run(t, {
      env: envFile([2, 3]),
      scenario: { repo2: { versions: [v("x", 1, { mode: "GOVERNANCE" })] }, repo3: { versions: [v("y", 1)] } },
      stdoutFile,
    });
    assert.equal(r.exit, 0, r.out);
    // What stdout held when repo3's client was made: repo2's summary, already written.
    assert.deepEqual(r.clients.map((c) => c.repo), [2, 3]);
    assert.match(r.clients[1].stdout, /^lock-extend: repo=2 mode=GOVERNANCE dry_run=0 success=1 /);
    assert.match(readFileSync(stdoutFile, "utf8"), /^lock-extend: repo=3 mode=COMPLIANCE /m);
  });

  it("4568: the repo-off line is written out at once too", (t) => {
    const root = mkdtempSync(join(tmpdir(), "lock-extend-out-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const r = run(t, { env: envFile([3]), scenario: { repo3: { versions: [] } }, stdoutFile: join(root, "stdout") });
    assert.equal(r.exit, 0, r.out);
    assert.match(r.clients[0].stdout, /^lock-extend: repo=2 off \(data\.env lacks one of its four names\)$/m);
  });

  it("4568: an output nobody reads any more fails no repo — both repos still extend and write their metrics", (t) => {
    const r = run(t, {
      env: envFile([2, 3]),
      scenario: {
        broken_stdout: true,
        // a refused PUT on repo2: its PROBLEM line goes to the broken stderr too
        repo2: { versions: [v("x", 1, { mode: "GOVERNANCE" }), v("w", 1, { mode: "GOVERNANCE", put_error: "AccessDenied" })] },
        repo3: { versions: [v("y", 1)] },
      },
    });
    assert.equal(r.status, 0, "the interpreter's exit-time flush fails nothing");
    assert.equal(r.exit, 1, "repo2's refused PUT, nothing else");
    assert.deepEqual(r.puts.map((p) => [p.repo, p.Key]), [[2, "x"], [3, "y"]]);
    assert.match(r.metrics["backup_offsite_lockrefresh_ds-pgbackrest_repo2.prom"], /^backup_offsite_lock_refresh_failed_objects\{.*\} 1$/m);
    assert.match(r.metrics["backup_offsite_lockrefresh_ds-pgbackrest_repo3.prom"], /^backup_offsite_lock_refresh_success\{.*\} 1$/m);
  });

  it("--dry-run counts what it would extend and writes nothing", (t) => {
    const r = run(t, {
      env: envFile([3]),
      scenario: { repo3: { versions: [v("a", 3), v("b", 28)] } },
      args: ["--dry-run"],
    });
    assert.equal(r.exit, 0, r.out);
    assert.deepEqual(r.puts, []);
    assert.match(r.out, /^lock-extend: repo=3 mode=COMPLIANCE dry_run=1 success=1 versions=2 extended=1 failed=0 /m);
    assert.deepEqual(r.metrics, {});
  });

  it("processes a repo only while data.env holds all four of its names", (t) => {
    const r = run(t, {
      env: envFile([3], { partial: [2] }),
      scenario: { repo2: { versions: [v("x", 1, { mode: "GOVERNANCE" })] }, repo3: { versions: [v("y", 1)] } },
    });
    assert.equal(r.exit, 0, r.out);
    assert.deepEqual(r.clients.map((c) => c.repo), [3]);
    assert.match(r.out, /^lock-extend: repo=2 off/m);
  });

  it("no offsite repo on: nothing to do, exit 0", (t) => {
    const r = run(t, { env: envFile([]) });
    assert.equal(r.exit, 0, r.out);
    assert.deepEqual(r.clients, []);
  });

  it("reaches the endpoint and bucket pgBackRest's #repoN: policy names", (t) => {
    const r = run(t, { env: envFile([2, 3]), scenario: { repo2: { versions: [] }, repo3: { versions: [] } } });
    assert.equal(r.exit, 0, r.out);
    for (const c of r.clients) {
      assert.equal(c.endpoint, `s3.repo${c.repo}.example`);
      // retention_full is the young-marker horizon's base: pinned to pgbackrest.conf.
      assert.deepEqual(c.policy, {
        bucket: "bbm-ds-pgbackrest",
        region: "ap-southeast-2",
        uri_style: "path",
        repo_path: "pgbackrest/",
        retention_full: 35,
      });
    }
  });

  it("never prints a value from the env file", (t) => {
    const r = run(t, {
      env: envFile([2, 3]),
      scenario: {
        repo2: { client_error: "InvalidAccessKeyId" },
        repo3: { versions: [v("a", 2, { put_error: "SignatureDoesNotMatch" })] },
      },
    });
    for (const s of Object.values(SECRETS)) {
      for (const secret of Object.values(s)) assert.ok(!r.out.includes(secret), `leaked ${secret}`);
    }
    for (const body of Object.values(r.metrics)) {
      for (const s of Object.values(SECRETS)) for (const secret of Object.values(s)) assert.ok(!body.includes(secret));
    }
  });

  it("writes per-repo textfile metrics, success 0 on any failure", (t) => {
    const r = run(t, {
      env: envFile([2, 3]),
      scenario: {
        repo2: { versions: [v("x", 1, { mode: "GOVERNANCE" })] },
        repo3: { versions: [v("y", 1, { put_error: "AccessDenied" }), v("z", 27)] },
      },
    });
    assert.equal(r.exit, 1, r.out);
    const m2 = r.metrics["backup_offsite_lockrefresh_ds-pgbackrest_repo2.prom"];
    const m3 = r.metrics["backup_offsite_lockrefresh_ds-pgbackrest_repo3.prom"];
    const lab2 = 'service="ds-pgbackrest",host="data-prod",dest="idrive",repo="repo2"';
    const lab3 = 'service="ds-pgbackrest",host="data-prod",dest="onidel",repo="repo3"';
    assert.match(m2, new RegExp(`^backup_offsite_lock_refresh_success\\{${lab2}\\} 1$`, "m"));
    assert.match(m2, new RegExp(`^backup_offsite_lock_refresh_extended_objects\\{${lab2}\\} 1$`, "m"));
    assert.match(m3, new RegExp(`^backup_offsite_lock_refresh_success\\{${lab3}\\} 0$`, "m"));
    assert.match(m3, new RegExp(`^backup_offsite_lock_refresh_failed_objects\\{${lab3}\\} 1$`, "m"));
    assert.match(m3, new RegExp(`^backup_offsite_lock_refresh_min_remaining_days\\{${lab3}\\} 1(\\.\\d+)?$`, "m"));
    assert.match(m3, /^backup_offsite_lock_refresh_timestamp_seconds\{.*\} \d{10}$/m);
    assert.ok(!readdirSync(r.textfile).some((f) => f.endsWith(".tmp")));
  });

  it("drops the metrics file of a repo that is off", (t) => {
    const root = mkdtempSync(join(tmpdir(), "lock-extend-off-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const textfileDir = join(root, "textfile");
    const first = run(t, { env: envFile([2, 3]), scenario: { repo2: { versions: [] }, repo3: { versions: [] } }, textfileDir });
    assert.equal(Object.keys(first.metrics).length, 2);
    const second = run(t, { env: envFile([3]), scenario: { repo3: { versions: [] } }, textfileDir });
    assert.deepEqual(Object.keys(second.metrics), ["backup_offsite_lockrefresh_ds-pgbackrest_repo3.prom"]);
  });
});
