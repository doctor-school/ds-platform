// restore-zitadel.py (#4932): what decides, without a box. The restore, the load and
// every refusal were run for real against PostgreSQL 17 + pgBackRest (PR of #4932).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HARNESS = resolve(dirname(fileURLToPath(import.meta.url)), "../../infra/deploy/bin/restore-zitadel.py");
const PYTHON = ["python3", "python"].find((p) => spawnSync(p, ["-c", "import sys; assert sys.version_info >= (3, 8)"]).status === 0);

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

describe("4932: restore-zitadel.py", { skip: !PYTHON && "needs python3" }, () => {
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
