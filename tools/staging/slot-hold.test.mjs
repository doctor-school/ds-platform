import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { parse } from "yaml";

import {
  ACTIONS_RUN_HOLD_MS,
  HOLD_REFUSED_EXIT,
  OPERATOR_HOLD_MS,
  SLOT_HOLD_PATH,
  actionsRunHold,
  clearHoldScript,
  convergeHoldCheck,
  holdRecord,
  holdRefusal,
  operatorHolder,
  parseHold,
  parseTakeResult,
  readCandidateRuns,
  readHoldScript,
  reclaimHoldScript,
  slotHoldDecision,
  takeHoldScript,
} from "./slot-hold.mjs";
import { PART_NAMES, PART_QUEUE_MINUTES } from "./suite-parts.mjs";

const T0 = Date.parse("2026-11-19T09:00:00Z");
const ME = operatorHolder({ user: "anton", host: "ws-1", pid: 4242 });
const OTHER = operatorHolder({ user: "agent", host: "ws-2", pid: 7 });

test("free: no hold on record → proceed", () => {
  assert.deepEqual(slotHoldDecision({ hold: null, now: T0, self: ME }), { action: "proceed" });
  assert.equal(parseHold(""), null);
  assert.equal(parseHold(undefined), null);
});

test("held: another holder's live hold → refuse, naming the holder and since when", () => {
  const hold = parseHold(JSON.stringify(holdRecord({ holder: OTHER, now: T0 })));
  const d = slotHoldDecision({ hold, now: T0 + 10 * 60 * 1000, self: ME });
  assert.equal(d.action, "refuse");
  assert.equal(d.holder, OTHER);
  assert.equal(d.since, "2026-11-19T09:00:00.000Z");
  assert.match(d.reason, /operator agent@ws-2 e2e:stage main \(pid 7\) since 2026-11-19T09:00:00.000Z/);
  assert.match(holdRefusal(d, "e2e:stage"), /^e2e:stage refuses: slot main is held by operator agent@ws-2/);
});

test("held: the converge (no self) refuses an operator hold too", () => {
  const hold = parseHold(JSON.stringify(holdRecord({ holder: OTHER, now: T0 })));
  assert.equal(slotHoldDecision({ hold, now: T0 + 1000 }).action, "refuse");
});

test("own hold → proceed", () => {
  const hold = parseHold(JSON.stringify(holdRecord({ holder: ME, now: T0 })));
  assert.equal(slotHoldDecision({ hold, now: T0 + 1000, self: ME }).action, "proceed");
});

test("stale: a hold past its bound → reclaim, naming whose hold it overrides", () => {
  const hold = parseHold(JSON.stringify(holdRecord({ holder: OTHER, now: T0 })));
  const atBound = slotHoldDecision({ hold, now: T0 + OPERATOR_HOLD_MS, self: ME });
  assert.equal(atBound.action, "reclaim");
  assert.match(atBound.reason, /operator agent@ws-2 .* went stale at 2026-11-19T11:00:00.000Z/);
  assert.equal(slotHoldDecision({ hold, now: T0 + OPERATOR_HOLD_MS - 1, self: ME }).action, "refuse");
});

test("an unreadable record never wedges the slot: reclaim", () => {
  for (const text of ["{", "[]", '{"slot":"main","holder":"x;rm -rf /","since":"a","until":"b"}']) {
    const hold = parseHold(text);
    assert.deepEqual(hold, { unreadable: true });
    assert.equal(slotHoldDecision({ hold, now: T0, self: ME }).action, "reclaim");
  }
});

test("holdRecord refuses a holder name with shell metacharacters", () => {
  assert.throws(() => holdRecord({ holder: "a'; rm -rf / #", now: T0 }), /bad slot holder/);
  assert.equal(operatorHolder({ user: "a'b$c", host: "h;x", pid: "z" }), "operator abc@hx e2e:stage main (pid 0)");
});

const job = (name, status = "completed", conclusion = "success", startedAt = "2026-11-19T09:54:00Z") => ({
  name: `stage / ${name}`,
  status,
  conclusion,
  startedAt,
});
// The PR-slot jobs of stage.yml are listed as skipped in every Main candidate run.
const SLOT_JOB = job("slot-gate", "completed", "skipped");
/** The parts of the suite: all in one state, but for the ones named in `over`. */
const parts = (state, over = {}) =>
  PART_NAMES.map((name) => job(`suite-${name}`, ...(over[name] ?? state)));
/** The second (#5284) or third (#5306) jobs: all skipped, but for the ones named in `over`. */
const others = (suffix) => (over = {}) => [
  job(`converge-${suffix}`, ...(over.converge ?? ["completed", "skipped"])),
  ...PART_NAMES.map((name) => job(`suite-${name}-${suffix}`, ...(over[name] ?? ["completed", "skipped"]))),
];
const again = others("again");
const third = others("third");
const SUITE_RUNS = [SLOT_JOB, job("converge"), ...parts(["in_progress", ""])];
const run = (over) => ({
  databaseId: 44500619750,
  status: "in_progress",
  createdAt: "2026-11-19T09:00:00Z",
  displayTitle: "Main candidate 44fc3bddf",
  url: "https://github.com/o/r/actions/runs/44500619750",
  jobs: SUITE_RUNS,
  ...over,
});
const at = (iso, hold) => slotHoldDecision({ hold, now: Date.parse(iso), self: ME });

test("Actions: a Main candidate run whose stage part is live holds the slot → the operator run refuses naming it", () => {
  const hold = actionsRunHold([run({ status: "completed", databaseId: 1 }), run()]);
  const d = at("2026-11-19T10:20:00Z", hold);
  assert.equal(d.action, "refuse");
  assert.match(d.reason, /Actions run 44500619750 \(Main candidate 44fc3bddf, in_progress\)/);
  assert.match(d.reason, /since 2026-11-19T09:54:00.000Z/);
});

test("5127: every moment of the stage part holds the slot, the ones between its jobs included", () => {
  for (const jobs of [
    [job("converge", "pending", "")],
    [job("converge", "queued", "")],
    [SLOT_JOB, job("converge", "in_progress", "")],
    // No part is listed yet.
    [SLOT_JOB, job("converge")],
    [SLOT_JOB, job("converge"), ...parts(["queued", ""])],
    // 5178: until the LAST part ends, whichever that is and however the others ended.
    ...PART_NAMES.map((last) => [
      job("converge"),
      ...parts(["completed", "failure"], { [last]: ["in_progress", ""] }),
    ]),
    [job("converge"), ...parts(["completed"]).slice(1), ...again()],
    // 5284: a first job that ended green may have found no path; its second decides.
    [job("converge"), ...parts(["completed"])],
    [job("converge"), job("converge-again", "in_progress", "")],
    ...PART_NAMES.map((name) => [
      job("converge"),
      ...parts(["completed"]),
      ...again({ [name]: ["in_progress", ""] }),
    ]),
    // 5306: the same for a second job that ended green: its third is not listed yet, waits or runs.
    [job("converge"), job("converge-again"), job("converge-third", "queued", "")],
    ...PART_NAMES.flatMap((name) =>
      [third().filter((j) => !j.name.includes(name)), third({ [name]: ["queued", ""] }), third({ [name]: ["in_progress", ""] })].map(
        (last) => [job("converge"), ...parts(["completed"]), ...again({ [name]: ["completed", "success"] }), ...last],
      ),
    ),
  ])
    assert.notEqual(actionsRunHold([run({ jobs })]), null, JSON.stringify(jobs));
});

test("5127: a Main candidate run does not hold the slot before its stage part starts nor after it ends", () => {
  const ci = { name: "ci / core", status: "in_progress", conclusion: "", startedAt: "2026-11-19T09:10:00Z" };
  for (const jobs of [
    [],
    [ci],
    [ci, { ...ci, name: "images / build (api)" }],
    [ci, SLOT_JOB, job("converge"), ...parts(["completed"]), ...again()],
    [ci, SLOT_JOB, job("converge"), ...parts(["completed"]), ...again({ doors: ["completed", "failure"] })],
    ...["success", "failure"].map((end) => [
      ci, SLOT_JOB, job("converge"), ...parts(["completed"]), ...again({ doors: ["completed", "success"] }), ...third({ doors: ["completed", end] }),
    ]),
    [ci, SLOT_JOB, job("converge"), ...parts(["completed"]), ...again({ doors: ["completed", "success"] }), ...third()],
    [ci, SLOT_JOB, job("converge"), ...parts(["completed", "skipped"]), ...again({ converge: ["completed", "failure"] })],
    [ci, SLOT_JOB, job("converge"), ...parts(["completed", "failure"])],
    [ci, SLOT_JOB, job("converge", "completed", "failure"), ...parts(["completed", "skipped"])],
    [ci, SLOT_JOB, job("converge", "completed", "cancelled")],
  ])
    assert.equal(actionsRunHold([run({ jobs })]), null, JSON.stringify(jobs));
  assert.equal(actionsRunHold([]), null);
  assert.equal(actionsRunHold([run({ status: "completed" })]), null);
});

test("5127: the runs come from main-candidate.yml, a live one with its jobs; a failed read is unknown", () => {
  const { jobs, ...listed } = run();
  const calls = [];
  const gh = (fail) => (argv) => {
    calls.push(argv.join(" "));
    if (argv[2] === fail) return { status: 1, stdout: "" };
    const out = argv[2] === "list" ? [listed, { ...listed, databaseId: 2, status: "completed" }] : { jobs };
    return { status: 0, stdout: JSON.stringify(out) };
  };
  assert.deepEqual(actionsRunHold(readCandidateRuns(gh())), actionsRunHold([run()]));
  assert.match(calls[0], /^gh run list --workflow main-candidate\.yml /);
  assert.deepEqual(calls.slice(1), ["gh run view 44500619750 --json jobs"]);
  for (const fail of ["list", "view"]) assert.equal(readCandidateRuns(gh(fail)), undefined, fail);
});

test("Actions: a stage part live past every job limit is stale → reclaim", () => {
  const now = Date.parse("2026-11-19T09:54:00Z") + ACTIONS_RUN_HOLD_MS;
  assert.equal(slotHoldDecision({ hold: actionsRunHold([run()]), now, self: ME }).action, "reclaim");
});

test("5127: the stale bound counts from the stage part, not from a run that waited for hours", () => {
  const hold = actionsRunHold([run({ createdAt: "2026-11-19T02:00:00Z" })]);
  assert.equal(at("2026-11-19T10:20:00Z", hold).action, "refuse");
  // A re-run of the failed suite: the converge is the first attempt's, a day old.
  const rerun = [
    job("converge", "completed", "success", "2026-11-18T09:54:00Z"),
    ...parts(["completed", "success", "2026-11-18T10:10:00Z"], { doors: ["in_progress", ""] }),
  ];
  assert.equal(at("2026-11-19T10:20:00Z", actionsRunHold([run({ jobs: rerun })])).action, "refuse");
});

// The box scripts run for real in a scratch dir (as root on the box; here the
// test user owns the dir). Two takes, a reclaim race and a foreign clear are the cases.
const bash = (script) => {
  const r = spawnSync("bash", ["-c", script], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const scratch = () => mkdtempSync(path.join(tmpdir(), "slot-hold-")).replace(/\\/g, "/");
const onDisk = (dir) => {
  try {
    return readFileSync(`${dir}/main.json`, "utf8").trim();
  } catch {
    return "";
  }
};

test("box scripts: the read prints the record through sudo, or nothing", () => {
  assert.equal(readHoldScript(), `if sudo test -f ${SLOT_HOLD_PATH}; then sudo cat ${SLOT_HOLD_PATH}; fi`);
});

test("S1: the take is create-if-absent — the second of two takes is told who holds", () => {
  const dir = scratch();
  const mine = holdRecord({ holder: ME, now: T0 });
  const other = holdRecord({ holder: OTHER, now: T0 });
  assert.deepEqual(parseTakeResult(bash(takeHoldScript(mine, dir))), { taken: true });
  const second = parseTakeResult(bash(takeHoldScript(other, dir)));
  assert.equal(second.taken, false);
  assert.equal(parseHold(second.held).holder, ME);
  assert.equal(parseHold(onDisk(dir)).holder, ME, "the first take stands");
});

test("S1: a reclaim replaces only the stale record it decided on", () => {
  const dir = scratch();
  const stale = holdRecord({ holder: OTHER, now: T0 - OPERATOR_HOLD_MS - 1 });
  bash(takeHoldScript(stale, dir));
  const staleText = onDisk(dir);
  const mine = holdRecord({ holder: ME, now: T0 });
  assert.deepEqual(parseTakeResult(bash(reclaimHoldScript(staleText, mine, dir))), { taken: true });
  assert.equal(parseHold(onDisk(dir)).holder, ME);
  // A second reclaimer that decided on the same stale record loses: the hold is now mine.
  const late = holdRecord({ holder: OTHER, now: T0 });
  const lost = parseTakeResult(bash(reclaimHoldScript(staleText, late, dir)));
  assert.equal(lost.taken, false);
  assert.equal(parseHold(lost.held).holder, ME);
  assert.equal(parseHold(onDisk(dir)).holder, ME, "the fresh hold is put back");
  // A reclaim of a record that is gone takes the free slot.
  const free = scratch();
  assert.deepEqual(parseTakeResult(bash(reclaimHoldScript(staleText, mine, free))), { taken: true });
});

test("S1: a clear drops its own record only", () => {
  const dir = scratch();
  const mine = holdRecord({ holder: ME, now: T0 });
  bash(takeHoldScript(mine, dir));
  bash(clearHoldScript(holdRecord({ holder: OTHER, now: T0 }), dir));
  assert.equal(parseHold(onDisk(dir)).holder, ME);
  bash(clearHoldScript(mine, dir));
  assert.equal(onDisk(dir), "");
  assert.deepEqual(readdirSync(dir), [], "no temp or aside file is left behind");
});

test("parseTakeResult: anything but `taken` / `held` is an error", () => {
  assert.throws(() => parseTakeResult("garbage"), /unexpected answer/);
});

test("an operator hold record carries an opaque 8-hex hold id", () => {
  const record = holdRecord({ holder: OTHER, now: T0 });
  assert.match(record.id, /^[0-9a-f]{8}$/);
  assert.notEqual(holdRecord({ holder: OTHER, now: T0 }).id, record.id);
  assert.equal(parseHold(JSON.stringify(record)).id, record.id);
  assert.deepEqual(parseHold(JSON.stringify({ ...record, id: "x; rm" })), { unreadable: true });
});

test("converge path: a live operator hold refuses the converge, naming the holder", () => {
  const record = holdRecord({ holder: OTHER, now: T0, id: "0a1b2c3d" });
  const text = JSON.stringify(record);
  const live = convergeHoldCheck({ text, now: T0 + 60_000, command: "up" });
  // B2: the note the release driver records for `status stage-main`, which stage.yml prints
  // to the PUBLIC Actions log and step summary — an operator hold, its id and since when,
  // never the workstation user or host.
  assert.deepEqual(live.failureNote, {
    phase: "slot-hold",
    reason: "slot main is held by an operator e2e:stage main run (hold 0a1b2c3d) since 2026-11-19T09:00:00.000Z",
  });
  assert.ok(!live.failureNote.reason.includes("agent"), live.failureNote.reason);
  assert.ok(!live.failureNote.reason.includes("ws-2"), live.failureNote.reason);
  assert.ok(live.failureNote.reason.length <= 160);
  assert.match(live.refusal, /^slot up main refuses: slot main is held by operator agent@ws-2 e2e:stage main \(pid 7\) since 2026-11-19T09:00:00.000Z/);
  assert.deepEqual(convergeHoldCheck({ text: "", now: T0, command: "up" }), {});
  const stale = convergeHoldCheck({ text, now: T0 + OPERATOR_HOLD_MS, command: "sync" });
  assert.equal(stale.refusal, undefined);
  assert.match(stale.note, /went stale .*; the converge proceeds$/);
});

test("the Actions stale bound is the job limits of stage.yml and the wait of a part, plus 15 min", () => {
  const { jobs } = parse(
    readFileSync(new URL("../../.github/workflows/stage.yml", import.meta.url), "utf8"),
  );
  const limit = (job) => jobs[job]["timeout-minutes"];
  for (const name of PART_NAMES)
    assert.equal(
      ACTIONS_RUN_HOLD_MS,
      (limit("converge") + PART_QUEUE_MINUTES + limit(`suite-${name}`) + 15) * 60 * 1000,
    );
});

test("B1: a hold refusal has its own exit code, apart from e2e:stage's 1 and 2", () => {
  assert.equal(HOLD_REFUSED_EXIT, 3);
});
