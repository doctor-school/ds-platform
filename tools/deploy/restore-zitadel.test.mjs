// restore-zitadel.py (#4932): its pure functions through a python import, its verbs end to
// end on a test root with the box tools faked over one state file (restore-zitadel-fake.py).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const HARNESS = resolve(here, "../../infra/deploy/bin/restore-zitadel.py");
const FAKE = resolve(here, "restore-zitadel-fake.py");
const PYTHON = ["python3", "python"].find((p) => spawnSync(p, ["-c", "import sys; assert sys.version_info >= (3, 8)"]).status === 0);
// These tests guard a DROP DATABASE on the live cluster: in CI a missing python fails them.
const SKIP = !PYTHON && !process.env.CI && "needs python3";

function call(fn, ...args) {
  const code = [
    "import importlib.util, json, sys",
    "s = importlib.util.spec_from_file_location('z', sys.argv[1])",
    "m = importlib.util.module_from_spec(s); s.loader.exec_module(m)",
    "try: print(json.dumps(getattr(m, sys.argv[2])(*json.loads(sys.stdin.read()))))",
    "except m.Stop as e: print(json.dumps({'stop': e.code, 'reason': e.reason}))",
  ].join("\n");
  const r = spawnSync(PYTHON, ["-I", "-X", "utf8", "-c", code, HARNESS, fn], { input: JSON.stringify(args), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

describe("4932: restore-zitadel.py", { skip: SKIP }, () => {
  it("names only zitadel_r<N>: no input reaches ds_prod or zitadel", () => {
    assert.equal(call("database_name", "1"), "zitadel_r1");
    for (const bad of ["", "0", "01", "10000", "zitadel", "1; DROP", "1\n"]) assert.equal(call("database_name", bad).stop, 2, bad);
  });
  it("turns the target into PostgreSQL's form, to the microsecond, and refuses anything else", () => {
    assert.deepEqual(call("parse_target", "20261221t081759510000z"), ["2026-12-21 08:17:59.510000+00", 1797841079.51]);
    for (const bad of ["20261321t081759510000z", "20261221t081759z", "2026-12-21T08:17:59Z", "now", "20261221t081759510000z\n"])
      assert.equal(call("parse_target", bad).stop, 2, bad);
  });
  it("refuses a target in the future or before the oldest backup", () => {
    const info = [{ name: "ds", backup: [{ timestamp: { stop: 100 }, info: { size: 9 } }, { timestamp: { stop: 200 }, info: { size: 5 } }] }];
    assert.deepEqual(call("backups", info), [100, 9]);
    assert.equal(call("backups", []).reason, "the read failed");
    assert.equal(call("target_reason", 100, 300, 100), "the target is older than the oldest backup");
    assert.equal(call("target_reason", 300, 300, 100), "the target is in the future");
    assert.equal(call("target_reason", 150, 300, 100), null);
  });
  it("accepts the copy only when it stopped at the target, before the newer setup, with events in it", () => {
    const log = "LOG:  recovery stopping before commit of transaction 9, time x";
    const good = { recovery: false, events: 5, newest: "x", late: 0, newerSetup: 0, relations: 3 };
    assert.equal(call("copy_reason", good, log), null);
    assert.equal(call("copy_reason", good, "LOG: archive recovery complete"), "copy did not stop at the target");
    assert.equal(call("copy_reason", { ...good, events: 0 }, log), "copy holds no Zitadel events");
    assert.equal(call("copy_reason", { ...good, late: 1 }, log), "copy holds events after the target");
    assert.equal(call("copy_reason", { ...good, newerSetup: 1 }, log), "copy holds a newer Zitadel setup");
    assert.equal(call("same_state", good, { ...good }), true);
    for (const k of ["events", "newest", "relations"]) assert.equal(call("same_state", good, { ...good, [k]: 1 }), false, k);
  });
  it("the disk check adds the dump, the new database and its WAL to the copy's headroom", () => {
    assert.equal(call("disk_required", 1000, 10) - call("disk_required", 1000, 0), 30);
  });
  it("shares its input patterns with the entrypoint", () => {
    const py = readFileSync(HARNESS, "utf8");
    const sh = readFileSync(resolve(dirname(HARNESS), "ds-deploy-entrypoint"), "utf8");
    assert.match(py, /NUMBER_RE = re\.compile\(r"\[1-9\]\[0-9\]\{0,3\}"\)/);
    assert.match(sh, /^ZITADEL_NUMBER_RE='\^\[1-9\]\[0-9\]\{0,3\}\$'$/m);
  });
});

describe("4932: restore-zitadel.py's verbs on a test root", { skip: SKIP }, () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  const OTHER = "f".repeat(40);
  const TARGET = "20261221t081759510000z";
  const UNIT = `ds-prod-${SHA.slice(0, 12)}-zitadel-restore.service`;
  const MARK = "ds-zitadel-restore 0123456789ab 2026-12-21 08:17:59.510000+00";
  const EVENTS = { events: 5, relations: 3 };
  const LIVE = () => ({
    ds_prod: { comment: null, connections: 9, public: true, content: {} },
    zitadel: { comment: null, connections: 4, public: false, content: { events: 8, relations: 3 } },
  });
  const restored = (more = {}) => ({ comment: MARK, connections: 0, public: false, content: EVENTS, ...more });
  const record = (state, ...steps) => ({ state, step: steps.at(-1), steps: steps.map((name) => ({ name })) });
  let dir, root;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ds-zitadel-"));
    root = join(dir, "root");
    for (const d of ["home/deploy/ds-platform/infra/deploy/compose/data-prod", "proc", "etc/ds-platform"])
      mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, "proc/meminfo"), "MemAvailable: 4000000 kB\n");
    writeFileSync(join(root, "etc/ds-platform/data.env"), "PGBACKREST_REPO1_S3_KEY=k\n");
    writeFileSync(join(root, "home/deploy/ds-platform-postgres-state.json"), JSON.stringify({ images: { postgres: "p", pgbackrest: "b" } }));
    box({});
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const statePath = () => join(dir, "state.json");
  const state = () => JSON.parse(readFileSync(statePath(), "utf8"));
  const box = (change) =>
    writeFileSync(
      statePath(),
      JSON.stringify({ databases: LIVE(), containers: [], units: [], records: {}, copy: EVENTS, size: 1000, ...(existsSync(statePath()) ? state() : {}), ...change }),
    );
  const work = () => join(root, "var/lib/ds-platform/zitadel-restore");
  const report = () => (existsSync(join(work(), "report.json")) ? JSON.parse(readFileSync(join(work(), "report.json"), "utf8")) : null);
  const verb = (args, { env = {}, under = [] } = {}) => {
    const [bin, ...argv] = [...under, PYTHON, "-I", "-X", "utf8", HARNESS, ...args];
    const r = spawnSync(bin, argv, {
      encoding: "utf8",
      env: { ...process.env, DS_REHEARSE_ROOT: root, DS_REHEARSE_FAKE: FAKE, DS_REHEARSE_FREE_BYTES: String(100 * 1024 ** 3), FAKE_STATE: statePath(), ...env },
    });
    assert.equal(r.stderr, "");
    return { status: r.status, out: r.stdout.trim() };
  };
  const start = (...options) => verb(["start", SHA, "1", TARGET], ...options);
  const answer = (args) => {
    const r = verb(args);
    assert.equal(r.status, 0, r.out);
    return JSON.parse(r.out);
  };
  const refuses = (r, reason) => assert.deepEqual(r, { status: 1, out: reason });
  /** A plan whose unit runs, as the entrypoint leaves it. */
  const started = () => {
    assert.equal(JSON.parse(start().out).state, "ready");
    box({ units: [UNIT], records: { [SHA]: record("running", "zitadel-restore") } });
  };
  /** What a killed run leaves behind. */
  const killed = () => {
    started();
    mkdirSync(join(work(), "scratch/pgdata"), { recursive: true });
    box({ units: [], containers: ["ds-zitadel-restore-copy", "ds-zitadel-restore-pgbackrest", "ds-data-prod-postgres-1"] });
  };

  describe("start", () => {
    it("records the plan and touches no database", () => {
      assert.deepEqual(answer(["start", SHA, "1", TARGET]), { sha: SHA, database: "zitadel_r1", target: "2026-12-21 08:17:59.510000+00", state: "ready" });
      assert.equal(report().state, "running");
      assert.deepEqual(state().databases, LIVE());
    });
    for (const [title, change, reason] of [
      ["a release step", { releaseStep: true }, "a release step is running"],
      ["a rehearsal's unit", { rehearsals: ["ds-rehearse-aaaaaaaaaaaa.service"] }, "a rehearsal is running"],
      ["a database of that name", { databases: { ...LIVE(), zitadel_r1: restored() } }, "the database exists already"],
      ["an open release of the live SHA", { records: { [SHA]: record("running", "pull", "up") } }, "an attempt of another step is open"],
      ["an open attempt that holds another step under this verb's", { records: { [SHA]: record("running", "up", "zitadel-restore") } }, "an attempt of another step is open"],
    ])
      it(`refuses beside ${title}, and plans nothing`, () => {
        box(change);
        refuses(start(), reason);
        assert.equal(report(), null);
      });
    it("refuses while a rehearsal holds its lock", { skip: process.platform === "win32" && "flock is POSIX" }, () => {
      const lock = join(root, "run/ds-platform/ds-rehearsal.lock");
      mkdirSync(dirname(lock), { recursive: true });
      const hold = "import fcntl, subprocess, sys; f = open(sys.argv[1], 'a'); fcntl.flock(f, fcntl.LOCK_EX); sys.exit(subprocess.call(sys.argv[2:]))";
      refuses(start({ under: [PYTHON, "-c", hold, lock] }), "a rehearsal is running");
      assert.equal(report(), null);
    });
    it("refuses with too little disk or memory", () => {
      refuses(start({ env: { DS_REHEARSE_FREE_BYTES: "1000" } }), "insufficient headroom (disk)");
      writeFileSync(join(root, "proc/meminfo"), "MemAvailable: 1000 kB\n");
      refuses(start(), "insufficient headroom (memory)");
      assert.equal(report(), null);
    });
    it("refuses beside another run and leaves its plan; the same request attaches", () => {
      started();
      const plan = report();
      refuses(verb(["start", SHA, "2", TARGET]), "a restore is running");
      refuses(verb(["start", OTHER, "1", TARGET]), "a restore is running");
      refuses(verb(["start", SHA, "1", "20261221t081759000000z"]), "a restore is running");
      assert.equal(answer(["start", SHA, "1", TARGET]).state, "running");
      assert.deepEqual(report(), plan);
    });
    it("goes on beside a closed attempt and this verb's own open one", () => {
      box({ records: { [SHA]: record("succeeded", "pull", "up") } });
      assert.equal(JSON.parse(start().out).state, "ready");
      killed();
      assert.equal(JSON.parse(start().out).state, "ready");
    });
  });

  describe("run", () => {
    it("loads the copy into a marked database closed to PUBLIC and leaves the others as they were", () => {
      started();
      assert.equal(verb(["run", SHA]).status, 0);
      assert.deepEqual(state().databases, { ...LIVE(), zitadel_r1: restored() });
      assert.deepEqual(state().containers, []);
      assert.equal(existsSync(join(work(), "scratch")), false);
      assert.equal(report().state, "succeeded");
      assert.equal(answer(["start", SHA, "1", TARGET]).state, "succeeded", "the same request again starts nothing");
    });
    // Without them the throw-away copy could archive into the live cluster's repository,
    // take the box's memory, or recover past the target.
    it("restores to the target with archiving off, both containers memory-capped", () => {
      started();
      assert.equal(verb(["run", SHA]).status, 0);
      const { "ds-zitadel-restore-pgbackrest": restore, "ds-zitadel-restore-copy": copy } = state().runs;
      const has = (args, ...run) => assert.ok(args.some((_, i) => run.every((arg, k) => args[i + k] === arg)), `${run.join(" ")} in ${args.join(" ")}`);
      for (const args of [restore, copy]) {
        has(args, "--memory", "768m");
        has(args, "--memory-swap", "768m");
        has(args, "--oom-score-adj", "1000");
      }
      for (const arg of ["--type=time", "--target=2026-12-21 08:17:59.510000+00", "--target-action=promote", "--archive-mode=off"]) has(restore, arg);
      has(copy, "-c", "archive_mode=off");
    });
    for (const [fail, reason] of [
      ["archive", "archive check failed"],
      ["restore", "the restore failed"],
      ["copy", "the copy did not start"],
      ["target", "copy did not stop at the target"],
      ["dump", "the dump failed"],
      ["load", "the load failed"],
      ["compare", "the loaded database differs from the copy"],
      ["revoke", "the CONNECT restriction is missing"],
    ])
      it(`a failure (${reason}) leaves the cluster as it was`, () => {
        started();
        box({ fail });
        assert.equal(verb(["run", SHA]).status, 1);
        assert.deepEqual({ state: report().state, reason: report().reason }, { state: "failed", reason });
        assert.deepEqual(state().databases, LIVE());
        assert.deepEqual(state().containers, []);
        assert.equal(existsSync(join(work(), "scratch")), false);
      });
    it("a failed CREATE drops nothing: a database that appeared since the plan stays", () => {
      started();
      const theirs = { ...LIVE(), zitadel_r1: { comment: "theirs", connections: 0, public: true, content: {} } };
      box({ databases: theirs });
      assert.equal(verb(["run", SHA]).status, 1);
      assert.equal(report().reason, "the database could not be created");
      assert.deepEqual(state().databases, theirs);
    });
    it("runs only a plan of its own SHA", () => {
      assert.equal(verb(["run", SHA]).status, 2);
      started();
      assert.equal(verb(["run", OTHER]).status, 2);
      assert.deepEqual(state().databases, LIVE());
    });
  });

  describe("status and abort", () => {
    it("a running unit is reported running, and neither verb touches it", () => {
      started();
      box({ containers: ["ds-zitadel-restore-copy"] });
      for (const name of ["status", "abort"]) assert.equal(answer([name, SHA]).state, "running", name);
      assert.deepEqual(state().containers, ["ds-zitadel-restore-copy"]);
      assert.equal(report().state, "running");
    });
    it("a dead run is reported failed and open, and what it left is cleaned", () => {
      killed();
      const { state: verdict, reason, open } = answer(["status", SHA]);
      assert.deepEqual({ verdict, reason, open }, { verdict: "failed", reason: "the restore did not finish", open: true });
      assert.deepEqual(state().containers, ["ds-data-prod-postgres-1"]);
      assert.equal(existsSync(join(work(), "scratch")), false);
      assert.equal(report().state, "failed");
    });
    it("a run that ends while status asks keeps its own verdict", () => {
      started();
      box({ endsNow: true });
      assert.equal(answer(["status", SHA]).state, "succeeded");
      assert.equal(report().state, "succeeded");
    });
    it("only this step's running attempt is open, so nothing else is closed", () => {
      started();
      assert.equal(verb(["run", SHA]).status, 0);
      const open = (records) => {
        box({ units: [], records });
        return answer(["status", SHA]).open;
      };
      assert.equal(open({ [SHA]: record("running", "zitadel-restore") }), true);
      assert.equal(open({ [SHA]: record("running", "zitadel-restore", "up") }), false);
      assert.equal(open({ [SHA]: record("succeeded", "zitadel-restore") }), false);
      assert.equal(open({ [OTHER]: record("running", "zitadel-restore") }), false);
      assert.equal(open({}), false);
    });
    it("answers absent for a SHA without a restore, and leaves another SHA's plan", () => {
      killed();
      assert.deepEqual(answer(["status", OTHER]), { sha: OTHER, state: "absent", open: false });
      answer(["abort", OTHER]);
      assert.equal(report().state, "running");
    });
    it("abort closes the plan of a unit that never started", () => {
      killed();
      assert.equal(answer(["abort", SHA]).state, "failed");
      assert.equal(report().state, "failed");
    });
  });

  describe("drop", () => {
    const drop = (number = "1") => verb(["drop", SHA, number]);
    it("removes a restored database, its report with it, and nothing else", () => {
      started();
      assert.equal(verb(["run", SHA]).status, 0);
      box({ units: [], databases: { ...state().databases, zitadel_r2: restored() } });
      assert.equal(drop("2").status, 0);
      assert.equal(report().database, "zitadel_r1", "another database's report stays");
      assert.equal(JSON.parse(drop().out).state, "removed");
      assert.deepEqual(state().databases, LIVE());
      assert.equal(report(), null);
    });
    for (const [title, database, reason] of [
      ["without a mark", restored({ comment: null }), "the database was not made by this verb"],
      ["with another's comment", restored({ comment: "ds-zitadel-restored by hand" }), "the database was not made by this verb"],
      ["with a connection, as the one Zitadel uses has", restored({ connections: 1 }), "the database has connections"],
    ])
      it(`refuses a database ${title}`, () => {
        const databases = { ...LIVE(), zitadel_r1: database };
        box({ databases });
        refuses(drop(), reason);
        assert.deepEqual(state().databases, databases);
      });
    it("refuses a name that does not exist or is off the pattern", () => {
      refuses(drop(), "the database does not exist");
      for (const bad of ["", "0", "zitadel", "ds_prod", "1;"]) assert.equal(drop(bad).status, 2, bad);
      assert.deepEqual(state().databases, LIVE());
    });
    it("refuses beside a release step or a rehearsal", () => {
      const databases = { ...LIVE(), zitadel_r1: restored() };
      box({ databases, releaseStep: true });
      refuses(drop(), "a release step is running");
      box({ releaseStep: false, rehearsals: ["ds-rehearse-aaaaaaaaaaaa.service"] });
      refuses(drop(), "a rehearsal is running");
      assert.deepEqual(state().databases, databases);
    });
  });
});
