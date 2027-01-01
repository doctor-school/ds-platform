import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import {
  compactTally,
  keyJourneyVerdict,
  PROVIDER_FAILURE_ANNOTATION,
  realEffects,
  renderPrVerdictComment,
  reportDirTally,
  runE2eStage,
  STATUS_VERDICT_FILE,
  suiteStatusDescription,
  suiteStatusDescriptionFromDir,
} from "./e2e-stage.mjs";
import { foldRepeat, foldSecondTry, SECOND_TRY_MAX, secondTryPlan, testListLines } from "./second-try.mjs";
import { decodePartResult, encodePartResult, PART_NAMES } from "./suite-parts.mjs";
import { mergeParts } from "./suite-verdict.mjs";

/**
 * The second try of a failed stage test (#5158, spec §6.5). The runs below are real
 * Playwright runs on a small fixture project, started by the runner's own code: only the
 * `pnpm … playwright test` prefix of its command line is replaced.
 */
const SHA = "d".repeat(40);
const require = createRequire(new URL("../../packages/e2e/package.json", import.meta.url));
const PLAYWRIGHT = require.resolve("@playwright/test");
const CLI = require.resolve("@playwright/test/cli");
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** `runs(name)` counts the executions of a test over both processes. */
const HEAD = `
const { test } = require(${JSON.stringify(PLAYWRIGHT)});
const { appendFileSync, readFileSync } = require("node:fs");
const runs = (name) => {
  appendFileSync(__dirname + "/runs.log", name + "\\n");
  return readFileSync(__dirname + "/runs.log", "utf8").split("\\n").filter((l) => l === name).length;
};
const fail = () => { throw new Error("secret https://stage.example.test/?code=1"); };
`;
const FLAKY = `test("flaky", () => { if (runs("flaky") === 1) fail(); });`;
const BROKEN = `test("broken", () => { runs("broken"); fail(); });`;
const GOOD = `test("good", () => { runs("good"); });`;
/** `vanishes` exists in the first process only. */
const DIES = `${FLAKY}
if (!require("node:fs").existsSync(__dirname + "/gone")) test("vanishes", () => {
  require("node:fs").writeFileSync(__dirname + "/gone", ""); fail(); });`;
const SERIAL = (last) => `
test.describe("group", () => {
  test.describe.configure({ mode: "serial" });
  test("opens", () => { runs("opens"); });
  test("answers", () => { if (runs("answers") === 1) fail(); });
  test("closes", () => { runs("closes"); ${last} });
});`;

const ENV = {
  CI: "1",
  GITHUB_ACTIONS: "true",
  STAGE_BASE_DOMAIN: "stage.example.test",
  E2E_HTTP_USER: "u",
  E2E_HTTP_PASS: "p",
  // The part `staff` refuses to start without the values of its accounts.
  DS_STAGE_AGENT_ADMIN_PASSWORD: "p",
  DS_STAGE_AGENT_ADMIN_TOTP_SECRET: "t",
  DS_STAGE_AGENT_COMMITTEE_PASSWORD: "p",
  DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET: "t",
};
const TIER = {
  name: "live/doctor/events-live",
  host: "doctor",
  pkg: "@ds/doctor",
  config: "playwright.config.cjs",
  rootDir: ".",
  prepare: ["exec", "bddgen"],
  gated: [],
};

/** Runs `suite`, `live` and `axe` (sources of the fixture spec of each leg). */
async function run({ suite = GOOD, live, axe, config = "", args = [], part, files = {} }) {
  const root = mkdtempSync(path.join(tmpdir(), "ds-5158-"));
  dirs.push(root);
  const project = (leg, source) => {
    const dir = path.join(root, `project-${leg}`);
    mkdirSync(dir);
    writeFileSync(path.join(dir, "probe.spec.cjs"), HEAD + source);
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), HEAD + text);
    writeFileSync(
      path.join(dir, "playwright.config.cjs"),
      `${config}
module.exports = { testDir: __dirname, testMatch: "*.spec.cjs", workers: 2, retries: 0,
  outputDir: __dirname + "/out", projects: [{ name: "academy" }],
  reporter: [["json", { outputFile: process.env.E2E_REPORT_DIR + "/results.json" }]] };`,
    );
    return dir;
  };
  const projects = {
    suite: project("suite", suite),
    ...(live ? { live: project("live", live) } : {}),
    ...(axe ? { axe: project("axe", axe) } : {}),
  };
  const calls = [];
  const lines = [];
  const reportDir = path.join(root, "report");
  const partFile = path.join(root, "part.json");
  const code = await runE2eStage(
    [
      "main",
      "--expect-sha",
      SHA,
      "--report-dir",
      reportDir,
      ...(part ? ["--part", part, "--part-result", partFile] : []),
      ...args,
    ],
    {
      env: ENV,
      liveTiers: live ? [TIER] : [],
      effects: {
        ...realEffects,
        readKeyJourneys: () => [],
        fetchHealth: async () => ({ status: 200, body: JSON.stringify({ version: SHA }) }),
        issueState: () => (axe ? "CLOSED" : "OPEN"),
        watchStage: () => ({ signal: new AbortController().signal, stop: () => {} }),
        log: (line) => lines.push(line),
        run: (argv, { env }) => {
          const leg = argv.includes("test:e2e") ? "suite" : argv.includes("test:axe") ? "axe" : argv.includes("a11y/room-axe") ? "room-axe" : "live";
          calls.push({ leg, argv, env });
          if (argv.includes("bddgen") || leg === "room-axe") return { status: 0 };
          const from = { suite: "test:e2e", axe: "test:axe", live: "test" }[leg];
          const flags = argv.slice(argv.indexOf(from) + 1).filter((a) => !a.startsWith("--config="));
          return spawnSync(process.execPath, [CLI, "test", "-c", "playwright.config.cjs", ...flags], {
            cwd: projects[leg],
            env: { ...process.env, FORCE_COLOR: "0", ...env },
            encoding: "utf8",
          });
        },
      },
    },
  );
  const read = (file) => JSON.parse(readFileSync(path.join(reportDir, file), "utf8"));
  const verdict = read(STATUS_VERDICT_FILE);
  const count = (leg = "suite") => {
    const log = path.join(projects[leg], "runs.log");
    const names = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
    return Object.fromEntries([...new Set(names)].sort().map((n) => [n, names.filter((x) => x === n).length]));
  };
  return {
    code,
    calls: (leg) => calls.filter((call) => call.leg === leg),
    count,
    out: lines.join("\n"),
    reportDir,
    read,
    verdict,
    data: part ? JSON.parse(readFileSync(partFile, "utf8")) : undefined,
    status: suiteStatusDescription({ suite: read("results.json"), verdict }),
  };
}

const outcomes = (report) => {
  const found = {};
  const walk = (suite) => {
    for (const spec of suite.specs ?? [])
      for (const test of spec.tests) found[spec.title] = [test.status, ...test.results.map((r) => r.status)];
    for (const child of suite.suites ?? []) walk(child);
  };
  report.suites.forEach(walk);
  return found;
};

describe("5158: the second try, by real Playwright runs", () => {
  it("a test that fails and then passes does not hold the run, and is named", async () => {
    const r = await run({ suite: `${GOOD}\n${FLAKY}` });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.count(), { flaky: 2, good: 1 }, "only the failed test runs again");
    assert.equal(r.status, "2 passed, 0 failed, 0 skipped; 1 passed on the second try");
    assert.deepEqual(r.verdict.unstable, [
      { leg: "suite", project: "academy", file: "probe.spec.cjs", title: ["flaky"] },
    ]);
    assert.match(r.out, /second try: +1 test passed on it, not on the first\n +- suite: \[academy\] probe\.spec\.cjs > flaky/);
    assert.match(r.out, /verdict: +PASS/);
    assert.doesNotMatch(r.out, /secret|https:\/\/stage\.example\.test\/\?/);
    const [, second] = r.calls("suite");
    assert.ok(second.argv.includes("--workers=1"));
    assert.deepEqual(second.env, r.calls("suite")[0].env, "the same env and accounts");

    // The first attempt stays beside the merged report, and no test is counted twice.
    assert.deepEqual(outcomes(r.read("suite-attempt-1/results.json")).flaky, ["unexpected", "failed"]);
    assert.deepEqual(Object.keys(outcomes(r.read("second-try.json"))), ["flaky"]);
    assert.deepEqual(outcomes(r.read("results.json")), {
      flaky: ["expected", "failed", "passed"],
      good: ["expected", "passed"],
    });
    const { passed, failed, secondTry } = reportDirTally(r.reportDir);
    assert.deepEqual({ passed, failed, secondTry }, { passed: 2, failed: 0, secondTry: 1 });
  });

  it("a test that fails twice holds the run; one beside it that recovered is still named", async () => {
    const r = await run({ suite: `${BROKEN}\n${FLAKY}` });
    assert.equal(r.code, 1);
    assert.deepEqual(r.count(), { broken: 2, flaky: 2 }, "one second try, never a third");
    assert.equal(r.status, "1 passed, 1 failed, 0 skipped; 1 passed on the second try");
    assert.match(r.out, /verdict: +FAIL/);
  });

  it("a serial group runs again whole, with the test that did not run because of the failure", async () => {
    const r = await run({ suite: `${GOOD}\n${SERIAL("")}` });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.count(), { answers: 2, closes: 1, good: 1, opens: 2 });
    assert.deepEqual(outcomes(r.read("results.json")), {
      good: ["expected", "passed"],
      opens: ["expected", "passed"],
      answers: ["expected", "failed", "passed"],
      closes: ["expected", "passed"],
    });
    assert.deepEqual(r.verdict.unstable.map((t) => t.title), [["group", "answers"]]);
  });

  it("a test of the group that fails when it runs at last holds the run", async () => {
    const r = await run({ suite: SERIAL("fail();") });
    assert.equal(r.code, 1);
    assert.match(r.status, /^2 passed, 1 failed, 0 skipped/);
  });

  it("the tests a failed beforeAll kept from running run too", async () => {
    const r = await run({
      suite: `test.describe("hook", () => {
        test.beforeAll(() => { if (runs("hook") === 1) fail(); });
        test("one", () => { runs("one"); });
        test("two", () => { runs("two"); });
      });`,
    });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.count(), { hook: 2, one: 1, two: 1 });
  });

  it("a second try that dies is a failure of its tests, never a pass", async () => {
    const r = await run({
      suite: FLAKY,
      config: `if (process.argv.some((a) => a.includes("second-try"))) throw new Error("no config");`,
    });
    assert.equal(r.code, 1);
    assert.equal(r.status, "0 passed, 1 failed, 0 skipped");
    assert.deepEqual(r.verdict.unstable, []);
    assert.match(r.out, /second try: suite — it gave no usable result; its tests stay failed/);
  });

  it("a second try that runs fewer tests than asked is a failure, although its exit is 0", async () => {
    const r = await run({
      suite: DIES,
    });
    assert.equal(r.code, 1);
    assert.equal(r.status, "0 passed, 2 failed, 0 skipped");
    assert.deepEqual(r.verdict.unstable, []);
  });

  it("a failed test that skips itself on the second try is not a pass", async () => {
    const r = await run({ suite: `test("hides", () => { test.skip(runs("hides") > 1); fail(); });` });
    assert.equal(r.code, 1);
    assert.equal(r.status, "0 passed, 1 failed, 0 skipped");
  });

  it("finds tests by titles a list cannot hold word for word", async () => {
    const r = await run({
      suite: `test.describe("a › b", () => {
        test(" c > d ", () => { if (runs("odd") === 1) fail(); });
      });
      test("[x] 1:2 # «е»", () => { if (runs("marks") === 1) fail(); });`,
    });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.count(), { marks: 2, odd: 2 });
  });

  it("finds a test that a shared helper declares: the report names the helper, not the spec", async () => {
    const r = await run({
      suite: `require("./shared.cjs").declare(); ${GOOD}`,
      files: {
        "shared.cjs": `exports.declare = () => test.describe("shared", () => {
          test.describe.configure({ mode: "serial" });
          test("first", () => { runs("first"); });
          test("second", () => { if (runs("second") === 1) fail(); });
        });`,
      },
    });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.count(), { first: 2, good: 1, second: 2 });
    assert.equal(r.verdict.unstable[0].file, "shared.cjs", "the name the key-journey register uses");
  });

  it("more than 10 failed tests get no second try; 10 get one", async () => {
    const many = (n) => `for (let i = 0; i < ${n}; i += 1) test("t" + i, () => { if (runs("t" + i) === 1) fail(); });`;
    assert.equal(SECOND_TRY_MAX, 10);
    const [ten, eleven] = await Promise.all([run({ suite: many(10) }), run({ suite: many(11) })]);
    assert.equal(ten.code, 0, ten.out);
    assert.equal(eleven.code, 1);
    assert.equal(eleven.calls("suite").length, 1);
    assert.match(eleven.out, /second try: none for suite — 11 failed tests in this run, over 10/);
  });

  it("the limit is the part's, not the leg's", async () => {
    const six = `for (let i = 0; i < 6; i += 1) test("t" + i, () => { if (runs("t" + i) === 1) fail(); });`;
    const r = await run({ suite: six, live: six });
    assert.equal(r.code, 1);
    assert.equal(r.calls("suite").length, 2);
    assert.equal(r.calls("live").filter((c) => !c.argv.includes("bddgen")).length, 1);
  });

  it("an error outside the tests and a leg that died before them get no second try", async () => {
    const outside = await run({ suite: FLAKY, files: { "bad.spec.cjs": "throw new Error('import');" } });
    assert.equal(outside.code, 1);
    assert.equal(outside.calls("suite").length, 1);
  });

  it("covers a live leg, its prepare step included, and an axe leg", async () => {
    const r = await run({ live: `${GOOD}\n${FLAKY}`, axe: FLAKY });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.calls("live").map(({ argv }) => argv.includes("bddgen")), [true, false, true, false]);
    assert.deepEqual(r.count("live"), { flaky: 2, good: 1 });
    assert.deepEqual(r.count("axe"), { flaky: 2 });
    assert.deepEqual(r.verdict.unstable.map((t) => t.leg).sort(), ["axe/academy", "live/doctor/events-live"]);
    assert.ok(existsSync(path.join(r.reportDir, "live-doctor-events-live-attempt-1/results.json")));
    assert.ok(existsSync(path.join(r.reportDir, "axe-academy-attempt-1/results.json")));
  });

  // --- the verdict over the parts, from the file a real part wrote -------------
  const cite = (title) => ({ rows: ["D1"], leg: "suite", file: "probe.spec.cjs", project: "academy", title });
  const merged = async (suite, ...titles) => {
    const r = await run({ suite, part: "staff" });
    const parts = Object.fromEntries(
      PART_NAMES.map((name) => [
        name,
        name === "staff"
          ? { result: r.code === 0 ? "success" : "failure", data: decodePartResult(encodePartResult(r.data)) }
          : {
              result: "success",
              data: { ...r.data, part: name, legs: [{ name: "suite", ok: true }], verdict: {}, reports: {} },
            },
      ]),
    );
    return { ...mergeParts({ parts, sha: SHA, citations: titles.map(cite) }), handed: JSON.stringify(parts) };
  };

  it("merged: a key journey that passed on the second try counts as passed", async () => {
    const v = await merged(`${GOOD}\n${FLAKY}`, ["flaky"]);
    assert.equal(v.ok, true, v.block);
    assert.equal(v.description, "2 passed, 0 failed, 0 skipped; 1 passed on the second try");
    assert.deepEqual(v.unstable, [
      { leg: "suite", project: "academy", file: "probe.spec.cjs", title: ["flaky"], part: "staff" },
    ]);
    assert.doesNotMatch(v.handed, /secret|\?code=/);
    const comment = renderPrVerdictComment({ runId: 1, runUrl: "u", slot: "pr-1", passed: true, verdictBlock: v.block, tally: v.tally });
    assert.match(comment, /passed 2 · failed 0 · flaky 0 · skipped 0 · on the second try 1/);
    assert.match(comment, /- suite: \[academy\] probe\.spec\.cjs > flaky/);
  });

  it("merged: a key journey, or any other test, that failed twice is red", async () => {
    const cited = await merged(BROKEN, ["broken"]);
    assert.equal(cited.ok, false);
    assert.match(cited.description, /1 failed.*key-journey D1 failed/);
    const uncited = await merged(`${GOOD}\n${BROKEN}`, ["good"]);
    assert.equal(uncited.ok, false, "the register decides nothing here");
    assert.equal(uncited.journeyFailures.length, 0);
  });

  it("merged: a key journey whose second try died is red", async () => {
    const v = await merged(DIES, ["vanishes"]);
    assert.equal(v.ok, false);
    assert.match(v.description, /2 failed.*key-journey D1 failed/);
  });

  it("merged: every test of a serial group that ran again whole counts as passed", async () => {
    const v = await merged(SERIAL(""), ["group", "opens"], ["group", "answers"], ["group", "closes"]);
    assert.equal(v.ok, true, v.block);
  });
});

/** Fails on an outage of Kinescope while `runs(name)` is in `on`, else runs `then`. */
const VIDEO = (name, on, then = "") => `test("${name}", () => {
  const n = runs("${name}");
  if (${JSON.stringify(on)}.includes(n)) {
    test.info().annotations.push({ type: ${JSON.stringify(PROVIDER_FAILURE_ANNOTATION)},
      description: JSON.stringify({ provider: "Kinescope", step: "plays", evidence: ["502 x"] }) });
    fail();
  }
  ${then}
});`;

describe("5178: a repeat over a provider outage runs the failed tests alone, by real Playwright runs", () => {
  const LEG = "live-doctor-events-live";
  const outage = async (live, over = {}) => {
    const r = await run({ live, ...over });
    const launches = r.calls("live").filter(({ argv }) => !argv.includes("bddgen"));
    const report = r.read(`${LEG}/results.json`);
    const journey = (...title) =>
      keyJourneyVerdict(
        [{ rows: ["D16"], leg: TIER.name, file: "probe.spec.cjs", project: "academy", title }],
        new Map([[TIER.name, report]]),
      ).ok;
    return {
      ...r,
      launches: launches.length,
      launchArgs: launches.map(({ argv }) => argv),
      report,
      journey,
      status: suiteStatusDescriptionFromDir(r.reportDir, [TIER]),
    };
  };

  it("green on the first repeat: every test counts once, as after a repeat of the whole leg", async () => {
    const r = await outage(`${GOOD}\n${VIDEO("video", [1])}`);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.count("live"), { good: 1, video: 2 }, "only the failed test runs again");
    // What a leg that passed at once reports, and so what a whole green repeat left.
    assert.deepEqual(outcomes(r.report), { good: ["expected", "passed"], video: ["expected", "passed"] });
    assert.equal(r.status, "3 passed, 0 failed, 0 skipped; Kinescope outage: 1 repeat");
    assert.deepEqual([r.journey("good"), r.journey("video")], [true, true]);
    assert.deepEqual(r.verdict.unstable, [], "no Issue about a flaky test");
    assert.deepEqual(r.verdict.providers, [{ provider: "Kinescope", repeats: 1, down: false }]);
    assert.ok(r.launchArgs[1].includes("--workers=1"));
    const { passed, failed, secondTry } = reportDirTally(r.reportDir);
    assert.deepEqual({ passed, failed, secondTry }, { passed: 3, failed: 0, secondTry: 0 });
    assert.deepEqual(outcomes(r.read(`${LEG}-attempt-1/results.json`)).video, ["unexpected", "failed"]);
    assert.deepEqual(Object.keys(outcomes(r.read(`${LEG}/repeat.json`))), ["video"]);
  });

  it("green on the second repeat; a test that recovered on the first does not run a third time", async () => {
    const r = await outage(`${GOOD}\n${VIDEO("one", [1])}\n${VIDEO("two", [1, 2])}`);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.count("live"), { good: 1, one: 2, two: 3 });
    assert.equal(r.status, "4 passed, 0 failed, 0 skipped; Kinescope outage: 2 repeats");
    assert.deepEqual(r.verdict.unstable, []);
    assert.ok(existsSync(path.join(r.reportDir, `${LEG}-attempt-1/results.json`)));
    assert.deepEqual(outcomes(r.read(`${LEG}-attempt-2/results.json`)), {
      good: ["expected", "passed"],
      one: ["expected", "passed"],
      two: ["unexpected", "failed"],
    });
  });

  it("red after both repeats: the provider is still down, and there is no second try", async () => {
    const r = await outage(`${GOOD}\n${VIDEO("video", [1, 2, 3])}`);
    assert.equal(r.code, 1);
    assert.deepEqual(r.count("live"), { good: 1, video: 3 });
    assert.equal(
      r.status,
      "2 passed, 1 failed (live/doctor/events-live), 0 skipped; Kinescope still down: 2 repeats",
    );
    assert.deepEqual([r.journey("good"), r.journey("video")], [true, false]);
  });

  it("another failure on the repeat has failed twice: red, and no second try", async () => {
    const r = await outage(`${GOOD}\n${VIDEO("video", [1], "if (n === 2) fail();")}`);
    assert.equal(r.code, 1);
    assert.deepEqual(r.count("live"), { good: 1, video: 2 });
    assert.match(r.status, /^2 passed, 1 failed .*; Kinescope outage: 1 repeat$/);
    assert.deepEqual(r.verdict.unstable, []);
  });

  const GROUP = (first, video) => `test.describe("group", () => {
    test.describe.configure({ mode: "serial" });
    test("opens", () => { ${first} });
    ${video}
    test("closes", () => { runs("closes"); });
  });`;

  it("a serial group repeats whole, with the test the outage kept from running", async () => {
    const r = await outage(`${GOOD}\n${GROUP('runs("opens");', VIDEO("video", [1]))}`);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.count("live"), { closes: 1, good: 1, opens: 2, video: 2 });
    assert.deepEqual(outcomes(r.report), {
      good: ["expected", "passed"],
      opens: ["expected", "passed"],
      video: ["expected", "passed"],
      closes: ["expected", "passed"],
    });
    assert.deepEqual(["opens", "video", "closes"].map((t) => r.journey("group", t)), [true, true, true]);
    assert.deepEqual(r.verdict.unstable, []);
  });

  it("a test of the group that first fails on the repeat, for a reason of ours, gets its one second try", async () => {
    const r = await outage(GROUP('if (runs("opens") === 2) fail();', VIDEO("video", [1])));
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.count("live"), { closes: 1, opens: 3, video: 2 });
    assert.deepEqual(r.verdict.unstable.map((t) => t.title), [["group", "opens"]]);
    assert.equal(
      r.status,
      "4 passed, 0 failed, 0 skipped; Kinescope outage: 1 repeat; 1 passed on the second try",
    );
  });

  it("a test that failed on an outage and then only skips itself never makes the leg green", async () => {
    const SKIPS = VIDEO("video", [1], "test.skip(true);");
    const repeat = await outage(`${GOOD}\n${SKIPS}`);
    assert.equal(repeat.code, 1, repeat.out);
    assert.equal(repeat.launches, 2);
    const named = /live\/doctor\/events-live — failed on the outage, then skipped itself, which is no pass: \[academy\] probe\.spec\.cjs > /;
    assert.match(repeat.out, named);
    // The same on the second try of another test of its group.
    const later = await outage(GROUP('if (runs("opens") === 2) fail();', SKIPS));
    assert.equal(later.code, 1, later.out);
    assert.equal(later.launches, 3);
    assert.match(later.out, named);
  });

  it("a repeat that dies leaves the outcomes before it and is red", async () => {
    const r = await outage(`${GOOD}\n${VIDEO("video", [1])}`, {
      config: `if (process.argv.some((a) => a.includes("repeat.txt"))) throw new Error("no config");`,
    });
    assert.equal(r.code, 1);
    assert.equal(r.launches, 2, "no further repeat and no second try");
    assert.match(r.status, /^2 passed, 1 failed .*; Kinescope outage: 1 repeat$/);
    assert.match(r.out, /repeat: live\/doctor\/events-live — it gave no usable result; its tests stay failed/);
  });
});

// --- the rules that need no browser runner ---------------------------------------

const T = (title, status, over = {}) => ({
  title,
  file: "f.spec.ts",
  tests: [
    {
      projectName: "p",
      status: status === "failed" ? "unexpected" : status === "passed" ? "expected" : "skipped",
      expectedStatus: status === "skipped" ? "skipped" : "passed",
      annotations: [],
      results: [{ status: status === "unrun" ? "skipped" : status }],
      ...over,
    },
  ],
});
const R = (...specs) => ({ suites: [{ title: "f.spec.ts", file: "f.spec.ts", specs }] });

describe("5158: what is asked for and what is believed", () => {
  it("asks for nothing without a failed test or beside an error outside the tests", () => {
    assert.equal(secondTryPlan(R(T("a", "passed"))), null);
    assert.equal(secondTryPlan(undefined), null);
    assert.equal(secondTryPlan({ ...R(T("a", "failed")), errors: [{}] }), null);
  });

  it("reads a report written on Windows, where only the title of a file's suite has backslashes", () => {
    const report = (status) => {
      const spec = { ...T("a", status), file: "sign-in-host/f.spec.ts" };
      return { suites: [{ title: "sign-in-host\\f.spec.ts", file: "sign-in-host/f.spec.ts", specs: [spec] }] };
    };
    const plan = secondTryPlan(report("failed"));
    assert.deepEqual(plan.lines, ["[p] › sign-in-host/f.spec.ts › a"]);
    const { ok, recovered } = foldSecondTry({ first: report("failed"), plan, second: report("passed"), status: 0 });
    assert.equal(ok, true);
    assert.deepEqual(recovered, [{ project: "p", file: "sign-in-host/f.spec.ts", title: ["a"] }]);
  });

  it("does not ask for a test skipped on purpose", () => {
    const plan = secondTryPlan(R(T("a", "failed"), T("b", "skipped"), T("c", "unrun")));
    assert.deepEqual(plan.lines, ["[p] › f.spec.ts › a", "[p] › f.spec.ts › c"]);
  });

  it("cuts a title the list format cannot hold: its parent runs instead", () => {
    const lines = (title) => testListLines({ project: "p", spec: "f", file: "f", title });
    assert.deepEqual(lines(["a", "b › c", "d"]), ["[p] › f › a"]);
    assert.deepEqual(lines(["a\nb"]), ["[p] › f"]);
  });

  it("believes only a complete second report", () => {
    const first = R(T("a", "failed"), T("b", "passed"));
    const plan = secondTryPlan(first);
    const fold = (second, status = 0) => foldSecondTry({ first, plan, second, status });
    assert.equal(fold(R(T("a", "passed"))).ok, true);
    for (const [what, second, status] of [
      ["no report", {}, 1],
      ["an error outside the tests", { ...R(T("a", "passed")), errors: [{}] }, 1],
      ["a non-zero exit with no failed test", R(T("a", "passed")), 1],
      ["the test missing", R(T("b", "passed")), 0],
      ["the test twice", R(T("a", "passed"), T("a", "passed")), 0],
      ["the test not run, for no reason", R(T("a", "unrun")), 0],
    ]) {
      const r = fold(second, status);
      assert.equal(r.ok, false, what);
      assert.equal(r.usable, false, what);
      assert.deepEqual(r.recovered, [], what);
      assert.deepEqual(r.report, first, what);
    }
  });

  it("5178: a repeat replaces the outcome, unmarked, and is believed on the same terms", () => {
    const first = R(T("a", "failed"), T("b", "passed"));
    const plan = secondTryPlan(first);
    const fold = (second, status = 0) => foldRepeat({ first, plan, second, status });
    const passed = fold(R(T("a", "passed")));
    assert.deepEqual([passed.ok, passed.report], [true, R(T("a", "passed"), T("b", "passed"))]);
    const failed = fold(R(T("a", "failed")), 1);
    assert.deepEqual([failed.usable, failed.ok, failed.report], [true, false, first]);
    // A list line whose title was cut starts more than was asked.
    const beside = fold(R(T("a", "passed"), T("b", "failed")), 1);
    assert.deepEqual([beside.ok, beside.report], [false, R(T("a", "passed"), T("b", "failed"))]);
    for (const [second, status] of [[undefined, 1], [R(T("b", "passed")), 0], [R(T("a", "unrun")), 0]])
      assert.deepEqual([fold(second, status).usable, fold(second, status).ok], [false, false]);
  });

  it("5178: a neighbour that a cut list line started and that failed is named after a second try too", () => {
    const first = R(T("a", "failed"), T("b", "passed"));
    const second = R(T("a", "passed"), T("b", "failed"));
    const fold = foldSecondTry({ first, plan: secondTryPlan(first), second, status: 1 });
    assert.equal(fold.ok, false);
    assert.deepEqual(fold.recovered.map((t) => t.title), [["a"]]);
    assert.deepEqual(outcomes(fold.report).b, ["unexpected", "passed", "failed"]);
  });

  it("6.7: a key journey accepts one pass, or a marked pass on the second try, and nothing else", () => {
    const citation = { rows: ["D1"], leg: "suite", file: "f.spec.ts", project: "p", title: ["a"] };
    const verdict = (status, results, over = {}) =>
      keyJourneyVerdict(
        [citation],
        new Map([["suite", R(T("a", "passed", { status, results: results.map((s) => ({ status: s })), ...over }))]]),
      ).ok;
    const marked = { secondTry: true };
    assert.equal(verdict("expected", ["passed"]), true);
    assert.equal(verdict("expected", ["failed", "passed"], marked), true);
    assert.equal(verdict("expected", ["timedOut", "passed"], marked), true);
    assert.equal(verdict("expected", ["failed", "passed"]), false, "not marked");
    assert.equal(verdict("flaky", ["failed", "passed"]), false, "a retry inside Playwright");
    assert.equal(verdict("flaky", ["failed", "passed"], marked), false);
    assert.equal(verdict("unexpected", ["failed", "failed"], marked), false);
    assert.equal(verdict("skipped", ["failed", "skipped"], marked), false);
    assert.equal(verdict("expected", ["skipped", "passed"], marked), false);
    assert.equal(verdict("expected", ["failed", "failed", "passed"], marked), false);
    assert.equal(verdict("expected", ["failed", "passed"], { ...marked, expectedStatus: "failed" }), false);
    const twice = R(T("a", "passed"), T("a", "passed"));
    assert.equal(keyJourneyVerdict([citation], new Map([["suite", twice]])).ok, false);
  });

  it("the comment of a run without a second try keeps its words", () => {
    const tally = compactTally({ passed: 1, failed: 0, flaky: 0, skipped: 0, secondTry: 0, failing: [] });
    const body = renderPrVerdictComment({ runId: 1, runUrl: "u", slot: "pr-1", passed: true, tally });
    assert.match(body, /skipped 0$/m);
  });
});
