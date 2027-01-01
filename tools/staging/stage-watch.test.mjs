import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { setImmediate as turn, setTimeout as sleep } from "node:timers/promises";

import {
  realEffects,
  renderPrVerdictComment,
  runE2eStage,
  suiteStatusDescription,
} from "./e2e-stage.mjs";
import { lossRule, runUntil, WATCH, watchStage } from "./stage-watch.mjs";
import { encodePartResult, PART_NAMES } from "./suite-parts.mjs";
import { mergeParts, partsFromEnv } from "./suite-verdict.mjs";

/** The watch over the path to the stage while a part of its suite runs (#5306, spec §6.5). */
const SHA = "e".repeat(40);
const MINUTE = 60_000;
/** When a test that waits for an event is given up; no outcome depends on it. */
const GIVE_UP = 4 * MINUTE;

/** The minute in which a run of answers ends the part (true = no answer), or null. */
const endsAt = (answers) => {
  const lost = lossRule();
  for (const [n, noAnswer] of answers.entries())
    if (lost(noAnswer)) return ((n + 1) * WATCH.everyMs) / MINUTE;
  return null;
};
const minutes = (n) => Math.round((n * MINUTE) / WATCH.everyMs);
const repeat = (n, one) => Array.from({ length: n }, (_, i) => one(i));

describe("5306: what counts as a lost stage", () => {
  it("a clean break: the part ends within a few minutes", () => {
    const at = endsAt([...repeat(100, () => false), ...repeat(100, () => true)]) - (100 * WATCH.everyMs) / MINUTE;
    assert.ok(at >= 2 && at <= 4, `${at} min`);
  });

  it("the pattern of run 52888941752, every second connection lost: within 10 minutes", () => {
    const at = endsAt(repeat(200, (i) => i % 2 === 1));
    assert.ok(at <= 6, `${at} min`);
    // Not evenly spread: three answers in a row, then four losses.
    assert.ok(endsAt(repeat(200, (i) => i % 7 > 2)) <= 6);
    // Two lost of five.
    assert.ok(endsAt(repeat(200, (i) => i % 5 < 2)) <= 8);
  });

  it("a short loss ends nothing: one request, or two whole minutes, however often in an hour", () => {
    assert.equal(endsAt([true]), null);
    const loss = [...repeat(minutes(2), () => true), ...repeat(minutes(8), () => false)];
    assert.equal(endsAt(repeat(6, () => loss).flat()), null);
    // Every tenth request of a part that uses its whole time limit.
    assert.equal(endsAt(repeat(minutes(75), (i) => i % 10 === 0)), null);
  });
});

/**
 * A small stage. `mode(n, tested)` says how it treats its nth connection: a status, "hang" or a
 * wait in ms; `tested` is true once a test of `runPart` has asked it.
 *
 * `ask` is the health read of the watch. How fast the machine is plays no part in it: an
 * answer has half a minute, and a request that the stage hangs is given up when the stage
 * has taken it, not after a time.
 */
async function stage(mode) {
  let n = 0;
  let tested = false;
  let giveUp = () => {};
  const sockets = new Set();
  const server = createServer((req, res) => {
    const byTest = req.url.endsWith("?test");
    tested ||= byTest;
    const how = req.socket.how;
    if (how === "hang") return void (byTest || giveUp());
    if (how > 1000) return void setTimeout(() => res.writeHead(200).end("late"), how - 1000);
    res.writeHead(how).end(JSON.stringify({ version: SHA }));
  });
  server.on("connection", (socket) => {
    socket.how = mode(n, tested);
    n += 1;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const ask = async (url, headers) => {
    const hung = new AbortController();
    giveUp = () => hung.abort();
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.any([hung.signal, AbortSignal.timeout(30_000)]) });
      return { status: res.status };
    } catch (error) {
      return { status: 0, lost: hung.signal.aborted || error.name === "TimeoutError", error: "no answer in time" };
    }
  };
  return {
    ask,
    url: `http://127.0.0.1:${server.address().port}/v1/health`,
    connections: () => n,
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

/**
 * Counts the requests of a watch. `counted(n)` resolves when the watch has counted n answers:
 * it asks for the next one only then.
 */
function counting(ask) {
  const asked = [];
  const waiting = [];
  return {
    asked,
    counted: (n) => new Promise((resolve) => waiting.push({ n, resolve })),
    fetchHealth: (url, headers) => {
      for (const { n, resolve } of waiting) if (asked.length >= n) resolve();
      asked.push([url, headers]);
      return ask(url, headers);
    },
  };
}

describe("5306: the watch asks the stage beside the tests", { timeout: GIVE_UP }, () => {
  // The timers of the watch do not keep a process alive, as a stage or a Playwright does.
  let alive;
  before(() => (alive = setInterval(() => {}, 1000)));
  after(() => clearInterval(alive));
  /** Watches until the stage is lost or `answers` requests were counted. */
  const watched = async (mode, answers) => {
    const box = await stage(mode);
    const lines = [];
    const { counted, fetchHealth } = counting(box.ask);
    const enough = counted(answers);
    const watch = watchStage({
      url: box.url,
      fetchHealth,
      log: (line) => lines.push(line),
      rule: { everyMs: 20, last: 9, lost: 3 },
    });
    await Promise.race([enough, once(watch.signal, "abort")]);
    watch.stop();
    await box.close();
    return { lost: watch.signal.aborted, connections: box.connections(), lines };
  };
  /** A watch whose every request is dealt with at once, by `answer`. */
  const quick = (answer, rule) => {
    const lines = [];
    const { asked, counted, fetchHealth } = counting(async () => answer);
    return { lines, asked, counted, watch: watchStage({ url: "u", fetchHealth, log: (line) => lines.push(line), rule }) };
  };

  it("a stage that stops answering is lost, one that answers every second connection too", async () => {
    for (const mode of [(n) => (n < 3 ? 401 : "hang"), (n) => (n % 2 ? "hang" : 401)]) {
      const { lost, lines } = await watched(mode, 30);
      assert.equal(lost, true);
      assert.match(lines.join("\n"), /lost the stage: 3 of the last \d+ requests got no answer/);
    }
  });

  it("each request makes a connection of its own: a kept one would hide the loss", async () => {
    const { lost, connections, lines } = await watched(() => 401, 6);
    assert.equal(lost, false);
    assert.deepEqual(lines, ["stage watch: 0 of 6 requests got no answer"]);
    assert.ok(connections >= 6, `${connections}`);
  });

  it("an answer of any kind is an answer: a 401, a real 500, a 502 or 503 of the edge, a slow one", async () => {
    for (const how of [200, 401, 404, 500, 502, 503, 504, 1020]) {
      const { lost, lines } = await watched(() => how, 4);
      assert.equal(lost, false, String(how));
      assert.deepEqual(lines, ["stage watch: 0 of 4 requests got no answer"], String(how));
    }
  });

  it("5178: the closing count is printed once also when no request was lost: the watch ran", async () => {
    const { lines, asked, counted, watch } = quick({ status: 401 }, { ...WATCH, everyMs: 5 });
    await counted(5);
    // The answer that is on its way is counted within this turn.
    await turn();
    assert.deepEqual(lines, [], "nothing before the end");
    watch.stop();
    watch.stop();
    assert.deepEqual(lines, [`stage watch: 0 of ${asked.length} requests got no answer`]);
  });

  it("asks without the password, so the edge itself answers and a slow api plays no part", async () => {
    const { asked, counted, watch } = quick({ status: 401 }, { ...WATCH, everyMs: 5 });
    await counted(5);
    watch.stop();
    const before = asked.length;
    assert.ok(asked.every(([url, headers]) => url === "u" && !("authorization" in headers)));
    // As long as another watch takes for ten requests.
    const other = quick({ status: 401 }, { ...WATCH, everyMs: 5 });
    await other.counted(10);
    other.watch.stop();
    assert.equal(asked.length, before, "it asks no more once the tests have ended");
  });

  it("a bad certificate or address of ours is no lost stage", async () => {
    const answer = { status: 0, lost: false, error: "fetch failed: CERT_HAS_EXPIRED" };
    const { counted, watch } = quick(answer, { everyMs: 1, last: 9, lost: 3 });
    await counted(18);
    assert.equal(watch.signal.aborted, false);
    watch.stop();
  });
});

const require = createRequire(new URL("../../packages/e2e/package.json", import.meta.url));
const PLAYWRIGHT = require.resolve("@playwright/test");
const CLI = require.resolve("@playwright/test/cli");
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const TIER = {
  name: "live/doctor/room",
  host: "doctor",
  pkg: "@ds/doctor",
  config: "playwright.config.cjs",
  rootDir: ".",
  gated: [],
};

/**
 * One part for real: the runner's own code, its own way to start and to end a process
 * group, and a Playwright whose tests ask the small stage. Shortened: a request every
 * 100 ms instead of 10 s; 15 lost of the last 45 as in stage.yml. A test's own limit is 60 s:
 * a part that does not end its tests at a loss takes at least that long.
 *
 * A test may wait for the watch: `reached("counted-15")` or `reached("one-lost")`.
 */
async function runPart(mode, { source, rule = { ...WATCH, everyMs: 100 } } = {}) {
  const box = await stage(mode);
  const root = mkdtempSync(path.join(tmpdir(), "ds-5306-"));
  dirs.push(root);
  writeFileSync(
    path.join(root, "probe.spec.cjs"),
    `const { test, expect } = require(${JSON.stringify(PLAYWRIGHT)});
const reached = async (mark) => { while (!require("node:fs").existsSync(__dirname + "/" + mark)) await new Promise((r) => setTimeout(r, 50)); };
const ask = async () => { const res = await fetch(${JSON.stringify(`${box.url}?test`)}, { headers: { connection: "close" } }); await res.text(); return res.status; };
${source}`,
  );
  writeFileSync(
    path.join(root, "playwright.config.cjs"),
    `module.exports = { testDir: __dirname, testMatch: "*.spec.cjs", workers: 2, retries: 0, fullyParallel: true, timeout: 60_000,
  outputDir: __dirname + "/out", projects: [{ name: "academy" }],
  reporter: [["json", { outputFile: process.env.E2E_REPORT_DIR + "/results.json" }]] };`,
  );
  const reportDir = path.join(root, "report");
  mkdirSync(reportDir);
  const partFile = path.join(root, "part.json");
  const lines = [];
  const started = [];
  let lostAt;
  const code = await runE2eStage(
    ["main", "--expect-sha", SHA, "--report-dir", reportDir, "--part", "content", "--part-result", partFile],
    {
      env: { CI: "1", GITHUB_ACTIONS: "true", STAGE_BASE_DOMAIN: "stage.example.test", E2E_HTTP_USER: "u", E2E_HTTP_PASS: "p" },
      liveTiers: [TIER],
      effects: {
        ...realEffects,
        readKeyJourneys: () => [],
        fetchHealth: async () => ({ status: 200, body: JSON.stringify({ version: SHA }) }),
        issueState: () => "OPEN",
        log: (line) => {
          lines.push(line);
          if (line.startsWith("stage watch: no answer")) writeFileSync(path.join(root, "one-lost"), "");
        },
        watchStage: ({ log }) => {
          const { counted, fetchHealth } = counting(box.ask);
          void counted(15).then(() => writeFileSync(path.join(root, "counted-15"), ""));
          const watch = watchStage({ url: box.url, fetchHealth, log, rule });
          watch.signal.addEventListener("abort", () => (lostAt = Date.now()));
          return watch;
        },
        run: (argv, options) => {
          started.push(argv.some((a) => a.includes("second-try.txt")) ? "second try" : argv.includes("test:e2e") ? "suite" : "live");
          const list = argv.filter((a) => a.includes("second-try.txt") || a === "--workers=1");
          return runUntil(["node", CLI, "test", "-c", "playwright.config.cjs", ...list].join(" "), {
            ...options,
            cwd: root,
            env: { ...process.env, FORCE_COLOR: "0", ...options.env },
            stdio: "ignore",
          });
        },
      },
    },
  );
  const endedAt = Date.now();
  await box.close();
  return {
    code,
    started,
    out: lines.join("\n"),
    afterLoss: lostAt === undefined ? undefined : endedAt - lostAt,
    data: JSON.parse(readFileSync(partFile, "utf8")),
  };
}
const TESTS = (n, body) => `for (let i = 0; i < ${n}; i += 1) test("t" + i, async () => { ${body} });`;

// `runUntil` ends a process group, which Windows does not have; the runner uses it in Actions only.
const REAL = { concurrency: true, skip: process.platform === "win32" };
describe("5306: a part that lost the stage, by a real Playwright run", REAL, () => {
  it("ends soon, red, with what it had, no second try and no further leg", { timeout: GIVE_UP }, async () => {
    // Not before a test had its answer: on a slow machine the watch asks many times until then,
    // and a part without any ended test has no pass to keep (#5338).
    const cases = [
      ["a clean break", (n, tested) => (tested ? "hang" : 200)],
      ["every second connection lost", (n, tested) => (tested && n % 2 ? "hang" : 200)],
    ];
    await Promise.all(cases.map(async ([label, mode]) => {
      const r = await runPart(mode, { source: `test("first", () => {});${TESTS(40, "expect(await ask()).toBe(200);")}` });
      assert.equal(r.code, 1, label);
      assert.deepEqual(r.started, ["suite"], `${label}: ${r.out}`);
      assert.equal(r.data.lost, true, label);
      // 40 tests of 60 s each on 2 workers would have taken minutes.
      assert.ok(r.afterLoss < 30_000, `${label}: ${r.afterLoss} ms after the loss`);
      assert.match(r.out, /lost the stage: 15 of the last \d+ requests got no answer/);
      assert.match(r.out, /^stage watch: ended \d+ Playwright worker\(s\) that did not stop within 5 s$/m, label);
      const titles = JSON.stringify(r.data.reports.suite);
      assert.match(titles, /"status":"passed"/, `${label}: the report written so far is kept`);
      const merged = mergeParts({ parts: { content: { result: "failure", data: r.data } } });
      assert.match(merged.description, /part content lost the stage/);
    }));
  });

  it("a short loss costs the second try of the test it hit, and nothing else", { timeout: GIVE_UP }, async () => {
    // One connection of the test's own fails once; the watch loses single requests around it.
    const r = await runPart((n) => (n % 10 === 9 ? "hang" : 200), {
      source: `const { existsSync, writeFileSync } = require("node:fs");
test("hit", async () => { const seen = existsSync(__dirname + "/seen"); writeFileSync(__dirname + "/seen", ""); expect(seen).toBe(true); });
test("beside", () => reached("one-lost"));`,
    });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.started, ["suite", "second try", "live"]);
    assert.equal(r.data.lost, undefined);
    assert.match(r.out, /stage watch: [1-9]\d* of \d+ requests got no answer/);
  });

  it("a red or slow product is red by its tests, never by the connection", { timeout: GIVE_UP }, async () => {
    await Promise.all([500, 503, 1100].map(async (how) => {
      const r = await runPart(() => how, {
        source: TESTS(2, `await reached("counted-15"); expect(await ask()).toBe(201);`),
      });
      assert.equal(r.code, 1);
      assert.equal(r.data.lost, undefined, String(how));
      assert.ok(r.started.includes("second try"));
      assert.doesNotMatch(r.out, /lost the stage/);
    }));
  });

  it("5338: ends soon and keeps its report when Playwright loses the interrupt", { timeout: GIVE_UP }, async () => {
    // Playwright 1.66 forgets a stop that reaches a worker while it removes the output folder of
    // the test it is about to start, and runs that test to its limit. Here that removal lasts
    // until the worker has taken the stop.
    const root = mkdtempSync(path.join(tmpdir(), "ds-5338-"));
    dirs.push(root);
    const removing = path.join(root, "removing");
    writeFileSync(
      path.join(root, "probe.spec.cjs"),
      `const { test } = require(${JSON.stringify(PLAYWRIGHT)});
const fs = require("node:fs");
const { rm } = fs.promises;
const stopped = new Promise((resolve) => process.on("message", ({ method }) => method === "__stop__" && resolve()));
let ran = false;
if (process.env.TEST_WORKER_INDEX) fs.promises.rm = async (...args) => {
  if (ran) { fs.writeFileSync(${JSON.stringify(removing)}, JSON.stringify([process.ppid, process.pid])); await stopped; }
  return rm(...args);
};
test("first", () => {});
test("second", async () => { ran = true; });
test("third", () => new Promise((r) => setTimeout(r, 90_000)));`,
    );
    writeFileSync(
      path.join(root, "playwright.config.cjs"),
      `module.exports = { testDir: __dirname, testMatch: "*.spec.cjs", workers: 1, retries: 0, timeout: 60_000, preserveOutput: "always",
  outputDir: __dirname + "/out", reporter: [["json", { outputFile: __dirname + "/results.json" }]] };`,
    );
    const stop = new AbortController();
    const lines = [];
    let lostAt;
    const poll = setInterval(() => {
      if (!existsSync(removing) || readFileSync(removing, "utf8") === "") return;
      clearInterval(poll);
      lostAt = Date.now();
      stop.abort();
    }, 20);
    const { status } = await runUntil(["node", CLI, "test", "-c", "playwright.config.cjs"].join(" "), {
      stop: stop.signal, log: (line) => lines.push(line), cwd: root, stdio: "ignore", env: { ...process.env, FORCE_COLOR: "0" },
    });
    clearInterval(poll);
    const afterLoss = Date.now() - lostAt;
    assert.notEqual(status, 0);
    assert.ok(afterLoss < 30_000, `${afterLoss} ms after the loss`);
    const { suites } = JSON.parse(readFileSync(path.join(root, "results.json"), "utf8"));
    const ends = suites[0].specs.map(({ title, tests }) => [title, tests[0].status]);
    assert.deepEqual(ends, [["first", "expected"], ["second", "expected"], ["third", "skipped"]]);
    // 0 here means that Playwright no longer forgets the stop: then nothing needs to end a worker.
    assert.deepEqual(lines, ["stage watch: ended 1 Playwright worker(s) that did not stop within 5 s"]);
    for (const pid of JSON.parse(readFileSync(removing, "utf8")))
      assert.throws(() => process.kill(pid, 0), /ESRCH/, "nothing is left running");
  });

  it("5341: the log says so when ps fails or runs out of time", { timeout: GIVE_UP }, async () => {
    const cases = [
      ["exit 3", "exit 3"],
      ["exec sleep 120", "ETIMEDOUT"],
    ];
    await Promise.all(cases.map(async ([body, why]) => {
      const root = mkdtempSync(path.join(tmpdir(), "ds-5341-"));
      dirs.push(root);
      writeFileSync(path.join(root, "ps"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      // In a process of its own, because its PATH has another `ps`. The command does not hear
      // the interrupt and ends when the log has a line.
      const script = `import { existsSync, writeFileSync } from "node:fs";
import { runUntil } from ${JSON.stringify(new URL("./stage-watch.mjs", import.meta.url).href)};
const stop = new AbortController();
const ends = runUntil('trap "" INT; : > deaf; until [ -e logged ]; do sleep 0.1; done; exit 1', {
  stop: stop.signal, cwd: ${JSON.stringify(root)}, stdio: "ignore",
  log: (line) => { console.log(line); writeFileSync(${JSON.stringify(path.join(root, "logged"))}, ""); },
});
while (!existsSync(${JSON.stringify(path.join(root, "deaf"))})) await new Promise((r) => setTimeout(r, 20));
stop.abort();
await ends;`;
      const at = Date.now();
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
        env: { ...process.env, PATH: `${root}:${process.env.PATH}` }, stdio: ["ignore", "pipe", "inherit"],
      });
      let out = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      await once(child, "close");
      assert.deepEqual(out.trim().split("\n"), [
        `stage watch: ps did not list the Playwright workers (${why})`,
        "stage watch: ended 0 Playwright worker(s) that did not stop within 5 s",
      ]);
      // The ps that hangs would have taken 120 s.
      assert.ok(Date.now() - at < 60_000, `${Date.now() - at} ms`);
    }));
  });

  it("5341: the runner's own way to start a command hands its log on", async () => {
    const stop = new AbortController();
    const lines = [];
    const ends = realEffects.run(["sleep", "30"], { env: {}, stop: stop.signal, log: (line) => lines.push(line) });
    stop.abort();
    assert.notEqual((await ends).status, 0);
    assert.deepEqual(lines, ["stage watch: ended 0 Playwright worker(s) that did not stop within 5 s"]);
  });

  it("a process that does not end on the first word is ended by force", { timeout: GIVE_UP }, async () => {
    const root = mkdtempSync(path.join(tmpdir(), "ds-5306-"));
    dirs.push(root);
    const stop = new AbortController();
    // The child of a child holds on, as a shell between pnpm and Playwright may. (A browser is
    // no such child: Playwright starts it in a process group of its own.)
    const ends = runUntil(`sh -c 'trap "" INT; : > deaf; sleep 60 & wait; sleep 60'`, { stop: stop.signal, graceMs: 500, cwd: root, stdio: "ignore" });
    while (!existsSync(path.join(root, "deaf"))) await sleep(20);
    const at = Date.now();
    stop.abort();
    const { status } = await ends;
    assert.notEqual(status, 0);
    assert.ok(Date.now() - at < 30_000, `${Date.now() - at} ms`);
    // Once lost, nothing more is started.
    assert.notEqual((await runUntil("true", { stop: stop.signal })).status, 0);
  });

  it("without a loss the exit code is the command's own", async () => {
    const stop = new AbortController().signal;
    for (const status of [0, 1, 7]) assert.equal((await runUntil(`exit ${status}`, { stop })).status, status);
  });
});

describe("5306: the words of the verdict", () => {
  const report = (failed = 0) => ({
    suites: [{ title: "a", file: "a", specs: [
      { title: "t", file: "a", tests: [{ projectName: "academy", status: "expected", expectedStatus: "passed", results: [{ status: "passed" }] }] },
      ...Array.from({ length: failed }, (_, i) => ({ title: `f${i}`, file: "a", tests: [{ projectName: "academy", status: "unexpected", expectedStatus: "passed", results: [{ status: "timedOut" }] }] })),
    ] }],
  });
  const env = (lost, over = {}) =>
    Object.fromEntries(
      PART_NAMES.flatMap((name) => {
        const gone = lost.includes(name);
        const data = {
          part: name, slot: "main", sha: SHA, healthUrl: "u", axeNote: "a",
          legs: [{ name: "suite", ok: !gone }], live: [], verdict: gone ? { exited: ["live/doctor/room"], suiteExited: true } : {},
          reports: { suite: report(gone ? 12 : 0) }, ...(gone ? { lost: true } : {}), ...over,
        };
        return [[`PART_${name.toUpperCase()}`, gone ? "failure" : "success"], [`REPORT_${name.toUpperCase()}`, encodePartResult(data)]];
      }),
    );
  const merged = (lost, over, more) => mergeParts({ parts: partsFromEnv(env(lost, over)), sha: SHA, ...more });

  it("the status and the block name the lost connection of that part, and only that as the cause", () => {
    const one = merged(["content"]);
    assert.equal(one.ok, false);
    assert.equal(one.description, `${PART_NAMES.length} passed, 12 failed, 0 skipped; part content lost the stage`);
    assert.match(one.block, /part content \(lost the stage during its tests\) FAIL/);
    assert.match(merged(["staff", "content"]).description, /; parts staff, content lost the stage$/);
  });

  it("the key journeys the part still owed are no cause of their own", () => {
    const citations = [{ rows: ["A1"], leg: "suite", project: "academy", file: "x", title: ["y"] }];
    const { description, ok } = merged(["content"], {}, { citations });
    assert.equal(ok, false);
    assert.doesNotMatch(description, /key-journey/);
  });

  it("a part that lost the stage is red even with every test it ran green", () => {
    const { ok, description } = merged(["content"], { legs: [{ name: "suite", ok: true }] });
    assert.equal(ok, false);
    assert.match(description, /part content lost the stage/);
  });

  it("a job that was cancelled, or ran another commit, keeps that as its reason", () => {
    const cancelled = mergeParts({ parts: partsFromEnv({ ...env(["content"]), PART_CONTENT: "cancelled" }), sha: SHA });
    assert.match(cancelled.description, /no verdict of part content \(cancelled\)/);
  });

  it("the status keeps those words within the 140 characters GitHub takes", () => {
    const many = Array.from({ length: 20 }, (_, i) => `live/academy/some-long-tier-${i}`);
    const description = suiteStatusDescription({
      suite: report(3),
      live: many.map((name) => ({ name, report: report(1) })),
      verdict: { parts: ["doors (cancelled)"], died: many, exited: many, axeBlocking: ["axe/academy"], lost: ["staff", "doors", "content"], unstable: [1, 2] },
    });
    assert.ok(description.length <= 140, `${description.length}: ${description}`);
    assert.match(description, /staff, doors, content lost (the )?stage/);
  });

  it("the comment on a PR names it", () => {
    const { block, tally, ok } = merged(["doors"]);
    const comment = renderPrVerdictComment({ runId: 1, runUrl: "u", slot: "pr-7", sha: SHA, passed: ok, verdictBlock: block, tally });
    assert.match(comment, /— FAIL/);
    assert.match(comment, /part doors \(lost the stage during its tests\) FAIL/);
  });
});

it("5306: the runner watches a part in Actions and nothing else, through the edge's own address", async () => {
  const watched = [];
  const base = {
    readKeyJourneys: () => [], boxObservingTests: () => [], removeReport: () => {}, readReport: () => report1, writeFile: () => {},
    fetchHealth: async () => ({ status: 200, body: JSON.stringify({ version: SHA }) }),
    issueState: () => "OPEN", log: () => {}, now: () => new Date(0),
    watchStage: ({ url }) => (watched.push(url), { signal: new AbortController().signal, stop: () => watched.push("stop") }),
    run: (_argv, { stop }) => (watched.push(stop === undefined ? "unwatched" : "run"), { status: 0 }),
  };
  const report1 = { suites: [] };
  const env = { CI: "1", GITHUB_ACTIONS: "true", STAGE_BASE_DOMAIN: "stage.example.test", E2E_HTTP_USER: "u", E2E_HTTP_PASS: "p" };
  const run = (argv, more = {}) =>
    runE2eStage([...argv, "--report-dir", "/tmp/r"], { env: { ...env, ...more }, liveTiers: [], effects: base });
  const part = ["pr-7", "--local", "--part", "doors", "--part-result", "/tmp/r.json"];
  await run(part);
  assert.deepEqual(watched, ["https://api-pr-7.stage.example.test/v1/health", "run", "stop"]);
  // A part run by hand keeps the terminal of its operator, whose Ctrl+C must reach Playwright.
  for (const [argv, more] of [[["pr-7", "--local"]], [part, { GITHUB_ACTIONS: undefined }], [part, { GITHUB_ACTIONS: "" }]]) {
    watched.length = 0;
    await run(argv, more);
    assert.deepEqual([...new Set(watched)], ["unwatched"]);
  }
});
