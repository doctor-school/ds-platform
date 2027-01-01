import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { ATTEMPT_TIMEOUT_MS } from "../deploy/lib/retrying-fetch.mjs";
import {
  assertShellInert,
  axeDecision,
  exitCodeFor,
  liveLegVerdict,
  KEY_JOURNEYS_PATH,
  keyJourneyTests,
  parseE2eArgs,
  PROJECTS,
  planLiveLeg,
  preflightVerdict,
  realEffects,
  releaseCheckExclusion,
  renderVerdictBlock,
  runE2eStage,
  dispatchesToActions,
  dispatchInputs,
  dispatchStageRun,
  compactTally,
  prSlotGate,
  renderPrVerdictComment,
  stagePrPolicyAdmits,
  suiteStoppedReason,
  reportDirTally,
  reportTally,
  runMarker,
  slotRunTitle,
  slotE2eEnv,
  slotLiveEnv,
  slotLiveStandEnv,
  SUMMARY_REPORTER_PATH,
  summarizeReport,
  suiteStatusDescription,
  suiteStatusDescriptionFromDir,
  PROVIDER_FAILURE_ANNOTATION,
  providerOutage,
  statusVerdict,
  STATUS_VERDICT_FILE,
  BOX_REPORTS_ROOT,
  boxReportDir,
  latestReportAttempt,
  REPORT_ATTEMPT_RE,
  reportAttemptKey,
  slotHoldApplies,
  withSlotHold,
} from "./e2e-stage.mjs";
import { holdRecord, operatorHolder } from "./slot-hold.mjs";
import { boxObservingGrep } from "./box-observing.mjs";
import {
  AXE_LEG_CONFIGS,
  GOLDEN_MATERIAL_SLUG,
  GOLDEN_LEARNING_COURSE_SLUG,
  GOLDEN_LEARNING_VOLUME_SCHOOL_SLUGS,
  GOLDEN_LEARNING_CONTENT_COURSE_SLUG,
  GOLDEN_LEARNING_PARTNER_COURSE_SLUG,
  GOLDEN_LEARNING_SOON_SCHOOL_SLUG,
  GOLDEN_SLUGS,
  HERMETIC_CONFIGS,
  GOLDEN_EVENT_SLUGS,
  GOLDEN_LIVE_ENV,
  LIVE_TIERS,
} from "./live-tiers.mjs";

describe("§6.7 register execution guard (#4129)", () => {
  const required = {
    rows: ["A1"],
    leg: "suite",
    file: ".features-gen/academy/004-event/004-scenarios.feature.spec.js",
    project: "academy",
    title: ["Event", "opens the event"],
  };
  const reportFor = (
    status = "expected",
    results = [{ status: "passed" }],
  ) => ({
    suites: [
      {
        title: required.file,
        file: required.file,
        suites: [
          {
            title: "Event",
            specs: [
              {
                file: required.file,
                title: "opens the event",
                tests: [
                  {
                    projectName: "academy",
                    status,
                    expectedStatus: "passed",
                    results,
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });

  for (const [label, report] of [
    ["skipped", reportFor("skipped", [{ status: "skipped" }])],
    ["missing", { suites: [] }],
    ["missing report", undefined],
    ["not executed", reportFor("expected", [])],
    ["expected failure", reportFor("expected", [{ status: "failed" }])],
    ["flaky", reportFor("flaky", [{ status: "failed" }, { status: "passed" }])],
  ]) {
    it(`fails the full release command and names a ${label} cited test`, async () => {
      const { effects, lines } = harness({
        readKeyJourneys: () => [required],
        readReport: (file) => (isLiveReport(file) ? LIVE_GREEN : report),
      });
      const code = await runE2eStage(["main", "--expect-sha", SHA], {
        env: { CI: "1", STAGE_BASIC_AUTH_PASS: "s3cret" },
        effects,
      });
      assert.equal(code, 1);
      assert.match(lines.join("\n"), /A1.*academy.*opens the event/);
    });
  }

  it("accepts an executed cited test beside unrelated skipped tests", async () => {
    const report = reportFor();
    report.suites[0].suites[0].specs.push({
      file: required.file,
      title: "unbound scenario",
      tests: [{ projectName: "academy", status: "skipped", results: [] }],
    });
    const { effects } = harness({
      readKeyJourneys: () => [required],
      readReport: (file) => (isLiveReport(file) ? LIVE_GREEN : report),
    });
    assert.equal(
      await runE2eStage(["main", "--expect-sha", SHA], {
        env: { CI: "1", STAGE_BASIC_AUTH_PASS: "s3cret" },
        effects,
      }),
      0,
    );
  });

  it("does not let the same title in another project or leg satisfy the citation", async () => {
    for (const citation of [
      { ...required, project: "doctor" },
      { ...required, leg: "live/doctor/congress" },
      { ...required, title: ["Other describe", "opens the event"] },
    ]) {
      const { effects } = harness({
        readKeyJourneys: () => [citation],
        readReport: (file) => (isLiveReport(file) ? LIVE_GREEN : reportFor()),
      });
      assert.equal(
        await runE2eStage(["main", "--expect-sha", SHA], {
          env: { CI: "1", STAGE_BASIC_AUTH_PASS: "s3cret" },
          effects,
        }),
        1,
      );
    }
  });

  it("folds real Playwright JSON into the command exit, including skipped and uncollected outline examples", async () => {
    const temp = mkdtempSync(path.join(tmpdir(), "ds-4129-playwright-"));
    try {
      const require = createRequire(
        new URL("../../packages/e2e/package.json", import.meta.url),
      );
      const playwright = require.resolve("@playwright/test");
      const cli = require.resolve("@playwright/test/cli");
      const config = path.join(temp, "playwright.config.cjs");
      writeFileSync(
        config,
        `module.exports = {testDir: __dirname, testMatch: '*.spec.cjs', workers: 1, retries: 0, projects: [{name:'academy'}, {name:'doctor'}], reporter: 'json'};`,
      );
      writeFileSync(
        path.join(temp, "probe.spec.cjs"),
        `
        const {test} = require(${JSON.stringify(playwright)});
        test.describe('Event', () => {
          test.describe('outline', () => {
            for (const example of [1, 2]) test('Example #' + example, () => {
              test.skip(process.env.PROBE_SKIP === '1' && example === 2);
            });
          });
          test.skip('unrelated debt', () => {});
        });
      `,
      );
      const citations = [1, 2].map((n) => ({
        ...required,
        file: "probe.spec.cjs",
        title: ["Event", "outline", `Example #${n}`],
      }));
      for (const mode of ["pass", "skip", "filter"]) {
        const { effects, lines } = harness({
          readKeyJourneys: () => citations,
          removeReport: realEffects.removeReport,
          readReport: realEffects.readReport,
          run: (_argv, { env }) =>
            spawnSync(
              process.execPath,
              [
                cli,
                "test",
                "--config",
                config,
                ...(mode === "filter" ? ["--grep", "Example #1"] : []),
              ],
              {
                env: {
                  ...process.env,
                  PLAYWRIGHT_JSON_OUTPUT_FILE: path.join(temp, "results.json"),
                  PROBE_SKIP: mode === "skip" ? "1" : "0",
                  ...env,
                },
                encoding: "utf8",
              },
            ),
        });
        const code = await runE2eStage(
          ["main", "--expect-sha", SHA, "--report-dir", temp],
          {
            env: { CI: "1", STAGE_BASIC_AUTH_PASS: "s3cret" },
            effects,
            liveTiers: [],
          },
        );
        assert.equal(code, mode === "pass" ? 0 : 1, lines.join("\n"));
        if (mode !== "pass")
          assert.match(lines.join("\n"), /A1.*Example #2.*(?:skipped|not run)/);
      }
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it("does not reuse a previous report when the current runner writes none", async () => {
    const reports = new Map();
    const { effects, lines } = harness({
      readKeyJourneys: () => [required],
      run: () => ({ status: 0 }),
      removeReport: (file) => reports.delete(file),
      readReport: (file) => reports.get(file),
    });
    // A caller may choose --report-dir again; old passing JSON must not certify it.
    const dir = path.resolve("packages/e2e/playwright-report/reused");
    reports.set(path.join(dir, "results.json"), reportFor());
    assert.equal(
      await runE2eStage(["main", "--expect-sha", SHA, "--report-dir", dir], {
        env: { CI: "1", STAGE_BASIC_AUTH_PASS: "s3cret" },
        effects,
        liveTiers: [],
      }),
      1,
    );
    assert.match(lines.join("\n"), /opens the event.*not run/);
  });

  it("rejects an empty, malformed or duplicate machine list", () => {
    const entry = { ...required, titles: [required.title] };
    delete entry.title;
    for (const manifest of [
      {},
      { tests: [] },
      { tests: [{ ...entry, titles: [] }] },
      { tests: [{ ...entry, project: "" }] },
      { tests: [entry, entry] },
    ])
      assert.throws(() => keyJourneyTests(manifest), /key-journey/);
  });

  it("fails a cited live test even when other tests make its leg green", async () => {
    const live = reportFor("skipped", [{ status: "skipped" }]);
    live.suites[0].suites[0].specs.push({
      file: required.file,
      title: "unrelated passing test",
      tests: [
        {
          projectName: "academy",
          status: "expected",
          results: [{ status: "passed" }],
        },
      ],
    });
    const { effects, lines } = harness({
      readKeyJourneys: () => [{ ...required, leg: "live/academy/default" }],
      readReport: (file) => (isLiveReport(file) ? live : reportFor()),
    });
    assert.equal(
      await runE2eStage(["main", "--expect-sha", SHA], {
        env: { CI: "1", STAGE_BASIC_AUTH_PASS: "s3cret" },
        effects,
      }),
      1,
    );
    assert.match(
      lines.join("\n"),
      /A1.*live\/academy\/default.*opens the event.*skipped/,
    );
  });

  it("keeps every register row and status in parity with the machine list", () => {
    const manifest = JSON.parse(readFileSync(KEY_JOURNEYS_PATH, "utf8"));
    const citations = keyJourneyTests(manifest);
    for (const lang of ["en"]) {
      const doc = readFileSync(
        new URL(
          `../../apps/docs/content/specs/tech/2026-09-08-staging-previews-and-regression-contour-${lang}.md`,
          import.meta.url,
        ),
        "utf8",
      );
      const rows = Object.fromEntries(
        doc.split("\n").flatMap((line) => {
          const id = /^\|\s*([DAS]\d+)\s*\|/.exec(line)?.[1];
          const tail =
            /\|\s*(FULL|PARTIAL|NONE)\s*\|\s*(?:#(\d+)|—)\s*\|\s*$/.exec(line);
          return id && tail
            ? [[id, { status: tail[1], gap: tail[2] ? Number(tail[2]) : null }]]
            : [];
        }),
      );
      assert.deepEqual(manifest.rows, rows, `${lang} register rows`);
    }
    for (const [id, row] of Object.entries(manifest.rows)) {
      assert.ok(
        row.status === "NONE" || citations.some((c) => c.rows.includes(id)),
        `${id} needs positive execution evidence`,
      );
    }
    for (const citation of citations) {
      assert.ok(
        citation.leg === "suite" ||
          LIVE_TIERS.some((t) => t.name === citation.leg),
        citation.leg,
      );
      for (const id of citation.rows) assert.ok(manifest.rows[id], id);
    }
  });
});

/**
 * `pnpm e2e:stage <slot>` — the C4 / §8-step-7 regression run over a CONVERGED slot.
 *
 * Everything that touches the world (ssh, the network, `pnpm`, `gh`) is an injected
 * effect, so the whole command is exercised here without a box: the same testability
 * contract `slot.test.mjs` holds for the converge.
 */

describe("parseE2eArgs", () => {
  it("takes the slot and defaults to both projects with the axe leg on", () => {
    assert.deepEqual(parseE2eArgs(["main"]), {
      slot: "main",
      project: undefined,
      grep: undefined,
      axe: true,
      reportDir: undefined,
      expectSha: undefined,
      live: true,
      local: false,
      verdictFile: undefined,
      slotSha: undefined,
      boxObserve: true,
      part: undefined,
      partResult: undefined,
    });
  });

  it("reads --no-live, which keeps every live-tier leg out of a focused run", () => {
    assert.equal(parseE2eArgs(["main", "--no-live"]).live, false);
  });

  it("reads --project, --grep, --no-axe and --report-dir", () => {
    assert.deepEqual(
      parseE2eArgs([
        "pr-2198",
        "--project",
        "doctor",
        "--grep",
        "вход",
        "--no-axe",
        "--local",
        "--report-dir",
        "out",
        "--verdict-file",
        "verdict.txt",
      ]),
      {
        slot: "pr-2198",
        project: "doctor",
        grep: "вход",
        axe: false,
        reportDir: "out",
        expectSha: undefined,
        live: true,
        local: true,
        verdictFile: "verdict.txt",
        slotSha: undefined,
        boxObserve: true,
      part: undefined,
      partResult: undefined,
      },
    );
  });

  it("selects the derived-walks project", () => {
    assert.equal(parseE2eArgs(["main", "--project", "walks"]).project, "walks");
  });

  it("selects the sign-in host's door journeys apart from its plain specs (#3345)", () => {
    // `login` is the Gherkin project of the 003 door scenarios bound with
    // `@host:login`; `sign-in-host` keeps the host's own plain specs.
    assert.equal(parseE2eArgs(["main", "--project", "login"]).project, "login");
    assert.equal(
      parseE2eArgs(["main", "--project", "sign-in-host"]).project,
      "sign-in-host",
    );
    assert.deepEqual(PROJECTS, [
      "academy",
      "doctor",
      "walks",
      "login",
      "sign-in-host",
    ]);
  });

  it("refuses an unknown project, an unknown flag and a missing slot", () => {
    assert.throws(
      () => parseE2eArgs(["main", "--project", "admin"]),
      /academy\|doctor\|walks/,
    );
    assert.throws(() => parseE2eArgs(["main", "--rebuild"]), /--rebuild/);
    assert.throws(() => parseE2eArgs([]), /slot/);
  });

  it("refuses a slot name the converge would refuse", () => {
    assert.throws(() => parseE2eArgs(["Pr-1"]), /Pr-1/);
  });
});

describe("slotE2eEnv", () => {
  it("derives the storefront URLs from the slot name, carries the basic-auth pair and names no admin origin (#4157)", () => {
    assert.deepEqual(
      slotE2eEnv({
        slot: "main",
        baseDomain: "stage.doctor.school",
        user: "stage",
        password: "s3cret",
      }),
      {
        E2E_PORTAL_URL: "https://academy-main.stage.doctor.school",
        E2E_DOCTOR_URL: "https://doctor-main.stage.doctor.school",
        E2E_LOGIN_URL: "https://login-main.stage.doctor.school",
        E2E_HTTP_USER: "stage",
        E2E_HTTP_PASS: "s3cret",
        E2E_SMS_SINK_URL: "https://sms-sink.stage.doctor.school",
      },
    );
  });

  it("hands every slot the one shared SMS sink host, so @sms-reset runs instead of skipping (#2878)", () => {
    const env = slotE2eEnv({
      slot: "pr-7",
      baseDomain: "stage.doctor.school",
      user: "stage",
      password: "x",
    });
    assert.equal(env.E2E_SMS_SINK_URL, "https://sms-sink.stage.doctor.school");
  });

  it("points the portal env at the `academy-` host, never at a `portal-` one", () => {
    const env = slotE2eEnv({
      slot: "pr-7",
      baseDomain: "stage.doctor.school",
      user: "stage",
      password: "x",
    });
    assert.equal(
      env.E2E_PORTAL_URL,
      "https://academy-pr-7.stage.doctor.school",
    );
  });
});

describe("preflightVerdict", () => {
  it("passes a 200 that names the served SHA", () => {
    const sha = "a".repeat(40);
    assert.deepEqual(
      preflightVerdict({ status: 200, body: JSON.stringify({ version: sha }) }),
      {
        ok: true,
        sha,
      },
    );
  });

  it("fails a 401, a non-JSON body and a body with no version", () => {
    assert.equal(preflightVerdict({ status: 401, body: "" }).ok, false);
    assert.match(
      preflightVerdict({ status: 401, body: "" }).reason,
      /HTTP 401/,
    );
    assert.match(
      preflightVerdict({ status: 200, body: "<html>" }).reason,
      /not JSON/,
    );
    assert.match(
      preflightVerdict({ status: 200, body: "{}" }).reason,
      /version/,
    );
  });
});

describe("axeDecision", () => {
  it("runs the axe leg only once #1692 is closed", () => {
    assert.equal(axeDecision({ axe: true, issueState: "CLOSED" }).run, true);
    const open = axeDecision({ axe: true, issueState: "OPEN" });
    assert.equal(open.run, false);
    assert.equal(open.note, "axe leg skipped: #1692 open");
  });

  it("keeps --no-axe and an unreadable issue state off, each with its own reason", () => {
    assert.equal(axeDecision({ axe: false, issueState: "CLOSED" }).run, false);
    assert.match(
      axeDecision({ axe: false, issueState: "CLOSED" }).note,
      /--no-axe/,
    );
    assert.equal(axeDecision({ axe: true, issueState: undefined }).run, false);
    assert.match(
      axeDecision({ axe: true, issueState: undefined }).note,
      /could not be read/,
    );
  });
});

const REPORT = {
  suites: [
    {
      title: "005",
      specs: [
        {
          tests: [
            { projectName: "academy", status: "expected" },
            { projectName: "doctor", status: "expected" },
          ],
        },
        { tests: [{ projectName: "academy", status: "skipped" }] },
      ],
      suites: [
        {
          title: "nested",
          specs: [{ tests: [{ projectName: "doctor", status: "unexpected" }] }],
        },
      ],
    },
  ],
};

describe("summarizeReport", () => {
  it("counts passed/failed/skipped per project through nested suites", () => {
    assert.deepEqual(summarizeReport(REPORT), {
      projects: [
        { project: "academy", passed: 1, failed: 0, skipped: 1 },
        { project: "doctor", passed: 1, failed: 1, skipped: 0 },
      ],
      failed: 1,
      total: 4,
    });
  });

  it("counts a flaky test as a failure — the suite runs with retries: 0", () => {
    const flaky = {
      suites: [
        { specs: [{ tests: [{ projectName: "academy", status: "flaky" }] }] },
      ],
    };
    assert.deepEqual(summarizeReport(flaky).projects, [
      { project: "academy", passed: 0, failed: 1, skipped: 0 },
    ]);
  });

  it("survives an empty report rather than throwing on a run that produced nothing", () => {
    assert.deepEqual(summarizeReport({}), {
      projects: [],
      failed: 0,
      total: 0,
    });
  });
});

describe("exitCodeFor", () => {
  it("maps pre-flight refusal to 2, a failed leg to 1 and an all-green run to 0", () => {
    assert.equal(exitCodeFor({ preflightOk: false, legs: [] }), 2);
    assert.equal(
      exitCodeFor({ preflightOk: true, legs: [{ name: "suite", ok: false }] }),
      1,
    );
    assert.equal(
      exitCodeFor({ preflightOk: true, legs: [{ name: "suite", ok: true }] }),
      0,
    );
  });

  it("is 1 when the run produced no leg at all — a green verdict needs evidence", () => {
    assert.equal(exitCodeFor({ preflightOk: true, legs: [] }), 1);
  });
});

describe("renderVerdictBlock", () => {
  const block = renderVerdictBlock({
    slot: "main",
    healthUrl: "https://api-main.stage.doctor.school/v1/health",
    sha: "b".repeat(40),
    summary: summarizeReport(REPORT),
    legs: [
      { name: "suite", ok: false },
      { name: "axe/academy", ok: true },
    ],
    axeNote: "axe leg skipped: #1692 open",
    reportDir: "packages/e2e/playwright-report/main-20260914T101112Z",
  });

  it("is a fenced block the operator pastes as-is", () => {
    assert.ok(block.startsWith("```text\n"));
    assert.ok(block.trimEnd().endsWith("```"));
  });

  it("names the slot, the served SHA, the per-project counts, the axe note and the report path", () => {
    assert.match(block, /slot:\s+main/);
    // `shortSha` — the repo's one short-sha convention, not a second truncation.
    assert.match(block, new RegExp(`head:\\s+${"b".repeat(7)}\\b`));
    assert.match(block, /academy 1 passed \/ 0 failed \/ 1 skipped/);
    assert.match(block, /doctor 1 passed \/ 1 failed \/ 0 skipped/);
    assert.match(block, /axe leg skipped: #1692 open/);
    assert.match(block, /main-20260914T101112Z/);
    assert.match(block, /verdict:\s+FAIL/);
  });

  it("never carries the basic-auth password", () => {
    assert.equal(block.includes("s3cret"), false);
  });
});

// --- the whole command, with every effect injected ----------------------------

const BOX_ENV = {
  STAGE_BASE_DOMAIN: "stage.doctor.school",
  STAGE_BASIC_AUTH_USER: "stage",
  DS_GOLDEN_PASSWORD_DOCTOR_UNVERIFIED: "box-unverified",
  DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED: "box-verified",
  DS_GOLDEN_PASSWORD_DOCTOR_MFA: "box-mfa",
  DS_GOLDEN_PASSWORD_ADMIN: "box-admin",
  DS_GOLDEN_PASSWORD_DOCTOR_DELETED: "must-not-leak",
  POSTGRES_PASSWORD: "must-not-leak",
};
const SHA = "c".repeat(40);

/** A live leg whose one test passed — the default, so a test about the suite is not
 * also a test about every live leg. */
const LIVE_GREEN = {
  suites: [
    { specs: [{ tests: [{ projectName: "chromium", status: "expected" }] }] },
  ],
};
const isLiveReport = (file) => /live-/.test(path.basename(path.dirname(file)));
const isAxe = (call) =>
  call.argv.includes("test:axe") || call.argv.includes("a11y/room-axe");
const isLive = (call) =>
  call.argv.some((t) => t.startsWith("--config=")) && !isAxe(call);

/** Two box-observing tests, as `box-observing.mjs` derives them. */
const BOX_TESTS = [
  { consumer: "packages/e2e/steps/a.steps.ts", title: "Registration is refused (without consent)" },
  { consumer: "apps/portal/e2e/b.e2e.spec.ts", title: "EARS-7: a record" },
];

/** #4259: slot `main` free — no hold on the box, no live stage part of a run. */
const FREE_SLOT_HOLD = {
  holderName: () => "operator test@ws e2e:stage main (pid 1)",
  readSlotHold: async () => "",
  takeSlotHold: async () => "taken",
  reclaimSlotHold: async () => "taken",
  clearSlotHold: async () => {},
  stageMainRuns: () => [],
  guardSlotHold: () => () => {},
};

function harness(overrides = {}) {
  const calls = [];
  const lines = [];
  const writes = [];
  const effects = {
    readKeyJourneys: () => [],
    boxObservingTests: () => BOX_TESTS,
    removeReport: () => {},
    keepAttempt: () => {},
    readBoxEnv: async () => BOX_ENV,
    fetchHealth: async () => ({
      status: 200,
      body: JSON.stringify({ version: SHA }),
    }),
    run: (argv, options) => {
      calls.push({ argv, env: options.env });
      return { status: 0 };
    },
    readReport: (file) => (isLiveReport(file) ? LIVE_GREEN : REPORT),
    writeFile: (file, content) => writes.push({ file, content }),
    issueState: () => "OPEN",
    log: (line) => lines.push(line),
    now: () => new Date("2026-09-14T10:11:12Z"),
    sleep: async () => {},
    ...FREE_SLOT_HOLD,
    ...overrides,
  };
  return { calls, lines, writes, effects };
}

describe("assertShellInert", () => {
  it("joins tokens that carry no shell meaning", () => {
    assert.equal(
      assertShellInert(["pnpm", "--filter", "@ds/e2e", "test:e2e"]),
      "pnpm --filter @ds/e2e test:e2e",
    );
    assert.equal(
      assertShellInert(["--config=playwright.room.config.ts"]),
      "--config=playwright.room.config.ts",
    );
  });

  it("refuses a token a shell would reinterpret rather than silently mangling it", () => {
    assert.throws(
      () => assertShellInert(["pnpm", "вход|выход"]),
      /shell-unsafe/,
    );
    assert.throws(() => assertShellInert(["pnpm", "a b"]), /shell-unsafe/);
    assert.throws(() => assertShellInert(["pnpm", "$(id)"]), /shell-unsafe/);
  });
});

describe("runE2eStage", () => {
  it("builds the e2e workspace dependencies before the browser suite", () => {
    const packageJson = JSON.parse(
      readFileSync(new URL("../../packages/e2e/package.json", import.meta.url)),
    );
    assert.equal(
      packageJson.scripts["pretest:e2e"],
      "pnpm exec turbo run build --filter=@ds/e2e...",
    );
  });

  it("supplies only the four live golden passwords from the box, with local overrides", async () => {
    const { calls, effects } = harness();
    await runE2eStage(["main"], {
      env: {
        STAGE_BASIC_AUTH_PASS: "s3cret",
        DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED: "operator-verified",
      },
      effects,
    });
    const suiteEnv = calls[0].env;
    assert.equal(
      suiteEnv.DS_GOLDEN_PASSWORD_DOCTOR_UNVERIFIED,
      "box-unverified",
    );
    assert.equal(
      suiteEnv.DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED,
      "operator-verified",
    );
    assert.equal(suiteEnv.DS_GOLDEN_PASSWORD_DOCTOR_MFA, "box-mfa");
    assert.equal(suiteEnv.DS_GOLDEN_PASSWORD_ADMIN, "box-admin");
    assert.equal(suiteEnv.DS_GOLDEN_PASSWORD_DOCTOR_DELETED, undefined);
    assert.equal(suiteEnv.POSTGRES_PASSWORD, undefined);
  });

  it("hands the box's bot-protection test token to the suite as E2E_CAPTCHA_TEST_TOKEN (#2605)", async () => {
    const token = "a".repeat(64);
    const fromBox = harness({
      readBoxEnv: async () => ({
        ...BOX_ENV,
        BOT_PROTECTION_TEST_TOKEN: token,
      }),
    });
    await runE2eStage(["main"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects: fromBox.effects,
    });
    assert.equal(fromBox.calls[0].env.E2E_CAPTCHA_TEST_TOKEN, token);

    const operatorWins = harness({
      readBoxEnv: async () => ({
        ...BOX_ENV,
        BOT_PROTECTION_TEST_TOKEN: token,
      }),
    });
    await runE2eStage(["main"], {
      env: {
        STAGE_BASIC_AUTH_PASS: "s3cret",
        E2E_CAPTCHA_TEST_TOKEN: "operator-token",
      },
      effects: operatorWins.effects,
    });
    assert.equal(
      operatorWins.calls[0].env.E2E_CAPTCHA_TEST_TOKEN,
      "operator-token",
    );

    const none = harness();
    await runE2eStage(["main"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects: none.effects,
    });
    assert.equal(none.calls[0].env.E2E_CAPTCHA_TEST_TOKEN, undefined);
  });

  it("passes the derived URLs and the basic-auth pair to the suite run", async () => {
    const { calls, effects } = harness();
    await runE2eStage(["main"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects,
    });
    const suite = calls[0];
    assert.deepEqual(suite.argv.slice(0, 4), [
      "pnpm",
      "--filter",
      "@ds/e2e",
      "test:e2e",
    ]);
    assert.equal(
      suite.env.E2E_PORTAL_URL,
      "https://academy-main.stage.doctor.school",
    );
    assert.equal(
      suite.env.E2E_DOCTOR_URL,
      "https://doctor-main.stage.doctor.school",
    );
    assert.equal(suite.env.E2E_HTTP_USER, "stage");
    assert.equal(suite.env.E2E_HTTP_PASS, "s3cret");
    assert.match(suite.env.E2E_REPORT_DIR, /main-20260914T101112Z/);
  });

  it("forwards --project on the command line and --grep through the env", async () => {
    const { calls, effects } = harness();
    await runE2eStage(
      ["main", "--project", "academy", "--grep", "вход|выход"],
      {
        env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
        effects,
      },
    );
    // An alternation on a shell command line would be a PIPELINE; the config
    // compiles `E2E_GREP` instead, so the operator's regex stays a regex.
    assert.deepEqual(calls[0].argv.slice(4), [
      "--project",
      "academy",
      "--pass-with-no-tests",
    ]);
    assert.equal(calls[0].env.E2E_GREP, "вход|выход");
    assert.equal(calls[0].argv.join(" ").includes("вход"), false);
  });

  it("lets a --grep select a live leg's test only — the suite leg passes with none (#4517)", async () => {
    const { calls, effects } = harness();
    await runE2eStage(["main"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects,
    });
    assert.equal(calls[0].argv.includes("--pass-with-no-tests"), false);
  });

  it("fails a --grep that selected no test in any leg — an empty selection is never green (#4517)", async () => {
    const { effects, lines } = harness({ readReport: () => ({ suites: [] }) });
    const code = await runE2eStage(["main", "--grep", "no such test"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects,
    });
    assert.equal(code, 1);
    assert.ok(lines.some((line) => line.includes("--grep selected no test")));
  });

  it("hands Playwright an ABSOLUTE report dir — it resolves reporters against the config dir", async () => {
    const { calls, effects } = harness();
    await runE2eStage(["main"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects,
    });
    assert.equal(path.isAbsolute(calls[0].env.E2E_REPORT_DIR), true);
  });

  it("takes the basic-auth pair from E2E_HTTP_USER/PASS when the operator has no ssh", async () => {
    const readBoxEnv = async () => {
      throw new Error("ssh: connect: no route to host");
    };
    const { calls, effects } = harness({ readBoxEnv });
    const code = await runE2eStage(["main"], {
      env: {
        E2E_HTTP_USER: "stage",
        E2E_HTTP_PASS: "s3cret",
        STAGE_BASE_DOMAIN: "stage.doctor.school",
        DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED: "operator-verified",
      },
      effects,
    });
    assert.equal(code, 0);
    assert.equal(calls[0].env.E2E_HTTP_PASS, "s3cret");
    assert.equal(
      calls[0].env.DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED,
      "operator-verified",
    );
  });

  it("refuses with exit 2 and names the URL when the slot does not answer", async () => {
    const { calls, lines, effects } = harness({
      fetchHealth: async () => ({ status: 502, body: "" }),
    });
    const code = await runE2eStage(["main"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects,
    });
    assert.equal(code, 2);
    assert.equal(
      calls.length,
      0,
      "a slot that does not answer is never one this command raises",
    );
    assert.ok(
      lines.some((l) =>
        l.includes("https://api-main.stage.doctor.school/v1/health"),
      ),
    );
  });

  describe("the health read before the tests (#5251)", () => {
    const good = { status: 200, body: JSON.stringify({ version: SHA }) };
    const noAnswer = { status: 0, body: "", lost: true, error: "fetch failed: ECONNRESET" };

    /** Answers in order, the last one repeats; counts the requests and the pauses. */
    async function run(answers, args = ["main"]) {
      const waits = [];
      let requests = 0;
      const h = harness({
        fetchHealth: async () => answers[Math.min(requests++, answers.length - 1)],
        sleep: async (ms) => waits.push(ms),
      });
      const code = await runE2eStage(args, {
        env: { STAGE_BASIC_AUTH_PASS: "s3cret", CI: "true" },
        effects: h.effects,
      });
      return { ...h, code, waits, requests, out: h.lines.join("\n") };
    }

    for (const first of [
      noAnswer,
      { status: 502, body: "" },
      { status: 503, body: "" },
      { status: 504, body: "" },
    ])
      it(`HTTP ${first.status} and then a good answer: the tests run`, async () => {
        const r = await run([first, good]);
        assert.equal(r.code, 0);
        assert.equal(r.requests, 2);
        assert.equal(r.waits.length, 1);
        assert.ok(r.calls.length > 0, "the suite ran");
        assert.match(r.out, new RegExp(`HTTP ${first.status}.*attempt 1 of 4`));
        if (first.error) assert.match(r.out, /ECONNRESET/);
      });

    it("a slot that never answers is refused with the reason and the number of attempts, in about a minute", async () => {
      const r = await run([noAnswer]);
      assert.equal(r.code, 2);
      assert.equal(r.calls.length, 0);
      assert.equal(r.requests, 4);
      assert.match(r.lines.at(-1), /refuses: .*HTTP 0 \(fetch failed: ECONNRESET\), 4 attempts\./);
      const pauses = r.waits.reduce((sum, ms) => sum + ms, 0);
      const total = pauses + r.requests * ATTEMPT_TIMEOUT_MS;
      assert.ok(total >= 45_000 && total <= 65_000, `${total} ms in all`);
    });

    for (const [label, answer, args] of [
      ["401", { status: 401, body: "" }],
      ["404", { status: 404, body: "" }],
      ["500", { status: 500, body: "" }],
      ["a body without a SHA", { status: 200, body: "{}" }],
      ["another SHA", { status: 200, body: JSON.stringify({ version: "d".repeat(40) }) }, ["main", "--expect-sha", SHA]],
      ["another SHA than the PR head", { status: 200, body: JSON.stringify({ version: "d".repeat(40) }) }, ["pr-7", "--local", "--slot-sha", SHA]],
    ])
      it(`${label} is refused after one request`, async () => {
        const r = await run([answer, good], args);
        assert.equal(r.code, 2);
        assert.equal(r.requests, 1);
        assert.deepEqual(r.waits, []);
        assert.equal(r.calls.length, 0);
      });

    /** What the part hands over (#5284): `unreachable` is what starts the second machine. */
    const handedOver = async (answers, args = ["main", "--expect-sha", SHA]) => {
      let part;
      const h = harness({
        fetchHealth: async () => (answers.length > 1 ? answers.shift() : answers[0]),
        sleep: async () => {},
        writeFile: (file, text) => {
          if (file === "part.json") part = JSON.parse(text);
        },
      });
      const code = await runE2eStage(
        [...args, "--part", "doors", "--part-result", "part.json"],
        { env: { STAGE_BASIC_AUTH_PASS: "s3cret", CI: "true" }, effects: h.effects },
      );
      return { code, part };
    };

    it("5284: no answer in any attempt is `unreachable`", async () => {
      const { code, part } = await handedOver([noAnswer]);
      assert.equal(code, 2);
      assert.equal(part.unreachable, true);
      assert.match(part.refusal, /4 attempts/);
    });

    for (const [label, answers] of [
      ["a 401", [{ status: 401, body: "" }]],
      ["a 404", [{ status: 404, body: "" }]],
      ["a 500", [{ status: 500, body: "" }]],
      ["a 502 that stays", [{ status: 502, body: "" }]],
      ["one 503 among lost requests", [noAnswer, { status: 503, body: "" }, noAnswer]],
      ["another SHA", [{ status: 200, body: JSON.stringify({ version: "d".repeat(40) }) }]],
      ["a failure that is not the network's", [{ status: 0, body: "", lost: false, error: "CERT_HAS_EXPIRED" }]],
    ])
      it(`5284: ${label} is a refusal, never \`unreachable\``, async () => {
        const { code, part } = await handedOver(answers);
        assert.equal(code, 2);
        assert.equal(part.unreachable, undefined);
        assert.ok(part.refusal);
      });

    it("5284: only a request that got no reply counts as lost", async (t) => {
      const server = createServer((req, res) => {
        if (req.url === "/hangs-up") return req.socket.destroy();
        res.writeHead(200);
        // A reply that breaks off is a reply.
        res.write("{", () => res.destroy());
      }).listen(0, "127.0.0.1");
      t.after(() => server.close().closeAllConnections());
      await once(server, "listening");
      const base = `http://127.0.0.1:${server.address().port}`;
      const lost = async (url) => {
        const { status, lost } = await realEffects.fetchHealth(url, {});
        assert.equal(status, 0);
        return lost;
      };
      assert.equal(await lost(`${base}/hangs-up`), true);
      assert.equal(await lost(`${base}/breaks-off`), false);
      server.close().closeAllConnections();
      await once(server, "close");
      assert.equal(await lost(base), true, "nothing listens");
      assert.equal(await lost("no-url"), false, "an error of ours");
    });

    it("the real request names the cause of its failure", async () => {
      const server = createServer().listen(0, "127.0.0.1");
      await once(server, "listening");
      const { port } = server.address();
      server.close();
      await once(server, "close");
      const health = await realEffects.fetchHealth(`http://127.0.0.1:${port}/v1/health`, {});
      assert.equal(health.status, 0);
      assert.match(health.error, /ECONNREFUSED/);
    });
  });

  it("skips the axe leg while #1692 is open and still runs the suite", async () => {
    const { calls, lines, effects } = harness();
    await runE2eStage(["main"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects,
    });
    assert.equal(calls.filter(isAxe).length, 0);
    assert.equal(calls[0].argv[2], "@ds/e2e");
    assert.ok(lines.some((l) => l.includes("axe leg skipped: #1692 open")));
  });

  it("adds both axe legs once #1692 is closed", async () => {
    const { calls, effects } = harness({ issueState: () => "CLOSED" });
    await runE2eStage(["main"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects,
    });
    const axe = calls.filter(isAxe);
    assert.equal(axe.length, 2);
    assert.ok(axe[0].argv.join(" ").includes("@ds/portal"));
    assert.ok(axe[1].argv.join(" ").includes("room-axe"));
    assert.equal(
      axe[0].env.E2E_PORTAL_URL,
      "https://academy-main.stage.doctor.school",
    );
  });

  it("runs only the named project's axe leg", async () => {
    const { calls, effects } = harness({ issueState: () => "CLOSED" });
    await runE2eStage(["main", "--project", "doctor"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects,
    });
    const axe = calls.filter(isAxe);
    assert.equal(axe.length, 1);
    assert.ok(axe[0].argv.join(" ").includes("room-axe"));
  });

  it("runs no host axe leg when the derived walks are the selected project", async () => {
    const { calls, effects } = harness({ issueState: () => "CLOSED" });
    await runE2eStage(["main", "--project", "walks"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects,
    });
    assert.equal(calls.length, 1, "walks selects no host: no axe, no live leg");
    assert.deepEqual(calls[0].argv.slice(4), ["--project", "walks"]);
  });

  it("returns 1 and prints the verdict block when a leg fails", async () => {
    const { lines, effects } = harness({ run: () => ({ status: 1 }) });
    const code = await runE2eStage(["main"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects,
    });
    assert.equal(code, 1);
    assert.ok(lines.some((l) => l.includes("```text")));
  });

  it("returns 0 and still prints the verdict block on a green run", async () => {
    const { lines, effects } = harness({
      readReport: () => ({
        suites: [
          {
            specs: [
              { tests: [{ projectName: "academy", status: "expected" }] },
            ],
          },
        ],
      }),
    });
    const code = await runE2eStage(["main"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects,
    });
    assert.equal(code, 0);
    assert.ok(lines.some((l) => l.includes("verdict:     PASS")));
  });
});

// --- the live-tier legs (#3168) ------------------------------------------------

const REPO = new URL("../../", import.meta.url);
const repoFile = (rel) => readFileSync(new URL(rel, REPO), "utf8");
const storefrontConfigs = () =>
  ["apps/portal", "apps/doctor"].flatMap((app) =>
    readdirSync(new URL(`${app}/`, REPO))
      .filter((f) => /^playwright.*\.config\.ts$/.test(f))
      .map((f) => `${app}/${f}`),
  );
const walk = (rel) =>
  readdirSync(new URL(`${rel}/`, REPO), { withFileTypes: true }).flatMap((d) =>
    d.isDirectory()
      ? d.name === "node_modules"
        ? []
        : walk(`${rel}/${d.name}`)
      : [`${rel}/${d.name}`],
  );

/**
 * The names each `requireLiveStandEnv(…)` call passes — an inline array literal or
 * a same-file `const NAME = [ … ]`. Anything else maps to `undefined`, so the
 * inventory test refuses it instead of reading an empty requirement.
 */
function requiredNames(source) {
  const calls = [
    ...source.matchAll(/requireLiveStandEnv\(\s*([\s\S]*?)\)\s*;/g),
  ];
  return calls.map(([, arg]) => {
    let literal = arg.trim();
    if (/^[A-Z_][A-Z0-9_]*$/.test(literal)) {
      const decl = source.match(
        new RegExp(`const ${literal}\\s*=\\s*(\\[[\\s\\S]*?\\])`),
      );
      if (!decl) return undefined;
      literal = decl[1];
    }
    if (!literal.startsWith("[")) return undefined;
    return [...literal.matchAll(/"([A-Z][A-Z0-9_]*)"/g)].map((m) => m[1]);
  });
}

describe("live-tier inventory (#3168) — every storefront config is classified", () => {
  it("lists every apps/{portal,doctor}/playwright*.config.ts exactly once", () => {
    const live = LIVE_TIERS.filter((tier) => tier.host !== "admin").map(
      (tier) => `${tier.app}/${tier.config}`,
    );
    const classified = [
      ...live,
      ...Object.keys(AXE_LEG_CONFIGS),
      ...HERMETIC_CONFIGS,
    ];
    assert.equal(
      new Set(classified).size,
      classified.length,
      "a config is listed twice",
    );
    assert.deepEqual([...classified].sort(), storefrontConfigs().sort());
  });

  it("classifies by the rule: a live config owns no webServer, a hermetic one does", () => {
    for (const config of [
      ...LIVE_TIERS.map((t) => `${t.app}/${t.config}`),
      ...Object.keys(AXE_LEG_CONFIGS),
    ]) {
      assert.equal(/\bwebServer\s*:/.test(repoFile(config)), false, config);
    }
    for (const config of HERMETIC_CONFIGS) {
      assert.equal(/\bwebServer\s*:/.test(repoFile(config)), true, config);
    }
  });

  it("declares every requireLiveStandEnv spec with at least the names it passes", () => {
    const declared = new Map();
    for (const tier of LIVE_TIERS) {
      for (const g of tier.gated)
        declared.set(`${tier.app}/${g.file}`, g.requires);
      for (const f of tier.exclude ?? [])
        declared.set(`${tier.app}/${f}`, null);
    }
    const specs = ["apps/portal/e2e", "apps/doctor/e2e"]
      .flatMap(walk)
      .filter((f) => /\.ts$/.test(f) && !f.includes("/support/"));
    let seen = 0;
    for (const spec of specs) {
      const source = repoFile(spec);
      if (!/requireLiveStandEnv\(/.test(source)) continue;
      seen += 1;
      // The portal a11y dir is the `axe/academy` leg's (playwright.axe.config.ts).
      if (spec.startsWith("apps/portal/e2e/a11y/")) continue;
      assert.ok(
        declared.has(spec),
        `${spec} gates its env but no live leg declares it`,
      );
      const requires = declared.get(spec);
      if (requires === null) continue;
      for (const names of requiredNames(source)) {
        assert.ok(
          names,
          `${spec}: requireLiveStandEnv argument is not a readable literal`,
        );
        for (const name of names) {
          assert.ok(
            requires.includes(name),
            `${spec} requires ${name}; live-tiers.mjs omits it`,
          );
        }
      }
    }
    assert.ok(seen > 0, "the scan found no gated spec — the walk is broken");
  });

  it("gates a generated BDD spec only by the path bddgen writes for a real feature file", () => {
    // A renamed feature leaves its gated path naming nothing: the scenarios would
    // run on a slot instead of being reported «not run» (#3229).
    let seen = 0;
    for (const tier of LIVE_TIERS) {
      for (const g of tier.gated.filter((x) =>
        x.file.startsWith(".features-gen/"),
      )) {
        seen += 1;
        const feature = g.file.match(
          /^\.features-gen\/(.+\.feature)\.spec\.js$/,
        );
        assert.ok(feature, `${tier.name} ${g.file}: not a bddgen output path`);
        assert.doesNotThrow(
          () => repoFile(`${tier.app}/${feature[1]}`),
          `${tier.name} ${g.file}: ${tier.app}/${feature[1]} does not exist`,
        );
      }
    }
    assert.ok(seen > 0, "no gated BDD spec found — the walk is broken");
  });

  it("names the configRequires a config throws on, word for word", () => {
    for (const tier of LIVE_TIERS.filter((t) => t.configRequires)) {
      const source = repoFile(`${tier.app}/${tier.config}`);
      for (const name of tier.configRequires) {
        assert.ok(
          source.includes(`"${name}"`),
          `${tier.config} does not require ${name}`,
        );
      }
    }
  });

  it("covers the #3150 miss: register-live is a doctor leg", () => {
    assert.ok(
      LIVE_TIERS.some(
        (t) =>
          t.host === "doctor" &&
          t.config === "playwright.register-live.config.ts",
      ),
    );
  });
});

describe("slotLiveEnv", () => {
  it("maps the shared IdP and Mailpit hosts of the stand — hostnames, never 127.0.0.1", () => {
    assert.deepEqual(slotLiveEnv({ baseDomain: "stage.doctor.school" }), {
      IDP_ISSUER: "https://id.stage.doctor.school",
      MAILPIT_URL: "https://mailpit.stage.doctor.school",
    });
  });
});

describe("planLiveLeg", () => {
  const TIER = {
    name: "live/doctor/x",
    host: "doctor",
    app: "apps/doctor",
    pkg: "@ds/doctor",
    config: "playwright.x.config.ts",
    rootDir: "e2e",
    exclude: ["e2e/a11y/twin.e2e.spec.ts"],
    gated: [
      { file: "e2e/ok.spec.ts", requires: ["E2E_DOCTOR_URL"] },
      {
        file: "e2e/sub/needs.spec.ts",
        requires: ["E2E_DOCTOR_URL", "B_KEY", "A_KEY"],
      },
    ],
  };

  it("keeps a spec whose env the slot cannot give out of the run, naming what is missing", () => {
    const plan = planLiveLeg(TIER, {
      E2E_DOCTOR_URL: "https://d",
      B_KEY: " ",
    });
    assert.equal(plan.run, true);
    assert.deepEqual(plan.notRun, [
      { file: "e2e/sub/needs.spec.ts", missing: ["B_KEY", "A_KEY"] },
    ]);
    // Lines resolve against the config's rootDir (its top-level testDir).
    assert.deepEqual(plan.invertList, [
      "a11y/twin.e2e.spec.ts",
      "sub/needs.spec.ts",
    ]);
  });

  it("runs the Academy home spec without the bot-protection test token: the 029 home carries no form", () => {
    const tier = LIVE_TIERS.find((t) => t.name === "live/academy/default");
    const file = "e2e/academy-home.e2e.spec.ts";
    assert.ok(!tier.gated.some((g) => g.file === file));
    const plan = planLiveLeg(tier, { E2E_PORTAL_URL: "https://a" });
    assert.ok(!plan.notRun.some((n) => n.file === file));
    assert.ok(!plan.invertList.includes(file));
  });

  it("does not launch a config that throws at load without its env", () => {
    const plan = planLiveLeg(
      { ...TIER, configRequires: ["E2E_DOCTOR_URL", "E2E_EVENTS_LOADED_PATH"] },
      { E2E_DOCTOR_URL: "https://d" },
    );
    assert.equal(plan.run, false);
    assert.equal(plan.reason, "missing env E2E_EVENTS_LOADED_PATH");
  });
});

describe("liveLegVerdict", () => {
  const counts = (...statuses) => ({
    suites: [
      {
        specs: [
          {
            tests: statuses.map((status) => ({
              projectName: "chromium",
              status,
            })),
          },
        ],
      },
    ],
  });
  const PLAN = { run: true, notRun: [], invertList: [] };

  it("reads a leg whose every test skipped as SKIPPED, never green", () => {
    const v = liveLegVerdict({
      name: "l",
      plan: PLAN,
      status: 0,
      report: counts("skipped", "skipped"),
    });
    assert.equal(v.state, "skipped");
    assert.equal(v.ok, true);
    assert.match(v.detail, /0 passed \/ 0 failed \/ 2 skipped/);
  });

  it("fails a leg that ran with a failure, or whose run exited non-zero", () => {
    assert.equal(
      liveLegVerdict({
        name: "l",
        plan: PLAN,
        status: 1,
        report: counts("expected", "unexpected"),
      }).state,
      "fail",
    );
    const crashed = liveLegVerdict({
      name: "l",
      plan: PLAN,
      status: 1,
      report: {},
    });
    assert.equal(crashed.state, "fail");
    assert.equal(crashed.ok, false);
  });

  it("names a runner that died before any test ran instead of printing zero counts", () => {
    for (const report of [{}, undefined, counts()]) {
      const v = liveLegVerdict({ name: "l", plan: PLAN, status: 1, report });
      assert.equal(v.state, "fail");
      assert.equal(v.ok, false);
      assert.match(v.detail, /^runner exited 1 before any test ran/);
      assert.doesNotMatch(v.detail, /ran 0 passed/);
    }
    // A runner that exited non-zero AFTER a test ran keeps its counts.
    assert.match(
      liveLegVerdict({
        name: "l",
        plan: PLAN,
        status: 1,
        report: counts("unexpected"),
      }).detail,
      /^ran 0 passed \/ 1 failed \/ 0 skipped/,
    );
  });

  it("passes a leg with a passed test and no failure, and lists what it did not run", () => {
    const v = liveLegVerdict({
      name: "l",
      plan: { ...PLAN, notRun: [{ file: "e2e/x.spec.ts", missing: ["K"] }] },
      status: 0,
      report: counts("expected", "skipped"),
    });
    assert.equal(v.state, "pass");
    assert.match(v.detail, /ran 1 passed \/ 0 failed \/ 1 skipped/);
    assert.match(v.detail, /not run: e2e\/x\.spec\.ts \(missing K\)/);
  });

  it("reads a config that was never launched as SKIPPED with its reason", () => {
    const v = liveLegVerdict({
      name: "l",
      plan: { run: false, reason: "missing env K", notRun: [] },
    });
    assert.equal(v.state, "skipped");
    assert.equal(v.detail, "skipped — missing env K");
  });
});

describe("runE2eStage — the live legs", () => {
  const ENV = { STAGE_BASIC_AUTH_PASS: "s3cret" };

  it("keeps stage admin credentials out of ambient child-process inheritance", () => {
    const module = new URL("./e2e-stage.mjs", import.meta.url).href;
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
        import assert from "node:assert/strict";
        import { spawnSync } from "node:child_process";
        import { runE2eStageCommand } from ${JSON.stringify(module)};

        const keys = ["DS_STAGE_AGENT_ADMIN_PASSWORD", "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
          "DS_STAGE_AGENT_COMMITTEE_PASSWORD", "DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET"];
        const probe = (overrides = {}) => {
          const child = spawnSync(process.execPath, [
            "-e",
            "console.log(JSON.stringify(Object.keys(process.env).filter(key => /^DS_STAGE_AGENT_(ADMIN|COMMITTEE)_/.test(key)).sort()))"
          ], { encoding: "utf8", env: { ...process.env, ...overrides } });
          assert.equal(child.status, 0, child.stderr);
          return JSON.parse(child.stdout);
        };
        let admin = false;
        const effects = {
          readBoxEnv: async () => {
            assert.deepEqual(probe(), [], "SSH must inherit no stage admin credentials");
            return { STAGE_BASE_DOMAIN: "stage.doctor.school", STAGE_BASIC_AUTH_USER: "stage" };
          },
          fetchHealth: async () => ({ status: 200, body: JSON.stringify({ version: "a".repeat(40) }) }),
          now: () => new Date(),
          log: () => {},
          issueState: () => {
            assert.deepEqual(probe(), [], "gh must inherit no stage admin credentials");
            return "OPEN";
          },
          run: (argv, { env }) => {
            const isAdmin = argv.includes("@ds/admin");
            if (isAdmin) admin = true;
            // 024 V-19 (#4517): the doctor learning leg gets the admin's secrets only.
            const isLearning = argv.includes("--config=playwright.learning-live.config.ts");
            assert.deepEqual(probe(env), isAdmin ? keys : isLearning ? keys.slice(0, 2) : []);
            return { status: 0 };
          },
          writeFile: () => {},
          removeReport: () => {},
          readReport: () => ({}),
        };
        await runE2eStageCommand(["pr-4122", "--local"], { effects });
        assert.ok(admin);
      `,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          STAGE_BASE_DOMAIN: "",
          STAGE_BASIC_AUTH_PASS: "test-basic",
          DS_STAGE_AGENT_ADMIN_PASSWORD: "test-password",
          DS_STAGE_AGENT_ADMIN_TOTP_SECRET: "test-factor",
          DS_STAGE_AGENT_ADMIN_SUB: "test-subject",
          DS_STAGE_AGENT_COMMITTEE_PASSWORD: "committee-password",
          DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET: "committee-factor",
          DS_STAGE_AGENT_COMMITTEE_SUB: "committee-subject",
        },
      },
    );
    assert.equal(child.status, 0, child.stderr);
  });

  it("#5118: the staff legs of `main` keep the accounts of `main`", async () => {
    const env = {
      ...ENV,
      DS_STAGE_AGENT_ADMIN_PASSWORD: "staff-password",
      DS_STAGE_AGENT_ADMIN_TOTP_SECRET: "staff-factor",
      DS_STAGE_AGENT_COMMITTEE_PASSWORD: "committee-password",
      DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET: "committee-factor",
    };
    const { calls, effects } = harness();
    await runE2eStage(["main", "--local"], { env, effects });
    const emails = (name) => [...new Set(calls.map((call) => call.env[name]).filter(Boolean))];
    assert.deepEqual(emails("E2E_STAGE_ADMIN_EMAIL"), ["golden.admin.agent@example.test"]);
    assert.deepEqual(emails("E2E_STAGE_COMMITTEE_EMAIL"), ["golden.committee.agent@example.test"]);
  });

  it("selects the slot admin journeys and scopes the staff credentials to them", async () => {
    const env = {
      ...ENV,
      DS_STAGE_AGENT_ADMIN_PASSWORD: "staff-password",
      DS_STAGE_AGENT_ADMIN_TOTP_SECRET: "staff-factor",
      DS_STAGE_AGENT_COMMITTEE_PASSWORD: "committee-password",
      DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET: "committee-factor",
    };
    const { calls, effects, writes } = harness();
    await runE2eStage(["pr-4122", "--local"], { env, effects });
    const admin = calls.find((call) => call.argv.includes("@ds/admin"));
    assert.ok(admin, "the complete slot run must launch the admin leg");
    assert.ok(admin.argv.includes("--config=playwright.flows.config.ts"));
    const selection = admin.argv.find((arg) => arg.startsWith("--test-list="));
    assert.ok(selection);
    assert.equal(
      writes.find(({ file }) => selection === `--test-list=${file}`)?.content,
      "stage-event-lifecycle.spec.ts\nstage-congress-review.spec.ts\nstage-recording-publish.spec.ts\nstage-feed-post-visibility.spec.ts\nstage-room-poll.spec.ts\nstage-stream-change.spec.ts\nstage-kinescope-broadcast.spec.ts\nlearning-series.spec.ts\n",
    );
    assert.ok(!admin.argv.includes("--pass-with-no-tests"));
    assert.equal(
      admin.env.E2E_ADMIN_URL,
      "https://admin-pr-4122.stage.doctor.school",
    );
    assert.equal(
      admin.env.DS_STAGE_AGENT_ADMIN_PASSWORD,
      env.DS_STAGE_AGENT_ADMIN_PASSWORD,
    );
    assert.equal(
      admin.env.DS_STAGE_AGENT_ADMIN_TOTP_SECRET,
      env.DS_STAGE_AGENT_ADMIN_TOTP_SECRET,
    );
    assert.equal(
      admin.env.E2E_STAGE_COMMITTEE_EMAIL,
      "golden.committee.agent.pr@example.test",
    );
    assert.equal(admin.env.E2E_STAGE_ADMIN_EMAIL, "golden.admin.agent.pr@example.test");
    assert.equal(admin.env.E2E_DOCTOR_CONGRESS_SLUG, "golden-doctor-congress");
    assert.equal(
      admin.env.DS_STAGE_AGENT_COMMITTEE_PASSWORD,
      env.DS_STAGE_AGENT_COMMITTEE_PASSWORD,
    );
    assert.equal(
      admin.env.DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET,
      env.DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET,
    );
    assert.equal(admin.env.PLAYWRIGHT_NO_COPY_PROMPT, "1");
    // 024 V-19 (#4517): the doctor learning leg authors its series as the stage
    // agent admin on the slot's admin host, so it carries the same staff scope.
    const learning = calls.find((call) =>
      call.argv.includes("--config=playwright.learning-live.config.ts"),
    );
    assert.ok(learning, "the complete slot run must launch the doctor learning leg");
    assert.equal(
      learning.env.E2E_ADMIN_URL,
      "https://admin-pr-4122.stage.doctor.school",
    );
    assert.equal(learning.env.E2E_STAGE_ADMIN_EMAIL, admin.env.E2E_STAGE_ADMIN_EMAIL);
    assert.equal(
      learning.env.DS_STAGE_AGENT_ADMIN_PASSWORD,
      env.DS_STAGE_AGENT_ADMIN_PASSWORD,
    );
    assert.equal(
      learning.env.DS_STAGE_AGENT_ADMIN_TOTP_SECRET,
      env.DS_STAGE_AGENT_ADMIN_TOTP_SECRET,
    );
    assert.equal(learning.env.PLAYWRIGHT_NO_COPY_PROMPT, "1");
    assert.equal(learning.env.DS_STAGE_AGENT_COMMITTEE_PASSWORD, undefined);
    assert.equal(learning.env.DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET, undefined);
    // 052 (#5027): the poll scenarios are an admin leg of their own, generated first.
    const polls = calls.filter(({ argv }) => argv.includes("@ds/admin") && argv.some((arg) => arg.includes("playwright.room-polls.config.ts")));
    assert.deepEqual(
      polls.map(({ argv, env }) => [argv.includes("bddgen"), env.E2E_ADMIN_URL]),
      [
        [true, "https://admin-pr-4122.stage.doctor.school"],
        [false, "https://admin-pr-4122.stage.doctor.school"],
      ],
    );
    const staffLegs = [admin, learning, ...polls];
    for (const call of calls.filter((call) => !staffLegs.includes(call))) {
      // A set E2E_ADMIN_URL tells the read-only BDD suite it owns an admin
      // origin, so its @editor-write scenarios run and fail (#4157).
      assert.equal(call.env.E2E_ADMIN_URL, undefined);
      assert.equal(call.env.DS_STAGE_AGENT_ADMIN_PASSWORD, undefined);
      assert.equal(call.env.DS_STAGE_AGENT_ADMIN_TOTP_SECRET, undefined);
      assert.equal(call.env.DS_STAGE_AGENT_COMMITTEE_PASSWORD, undefined);
      assert.equal(call.env.DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET, undefined);
      assert.equal(call.env.PLAYWRIGHT_NO_COPY_PROMPT, undefined);
    }

    const doctor = harness();
    await runE2eStage(["pr-4122", "--local", "--project", "doctor"], {
      env,
      effects: doctor.effects,
    });
    assert.ok(!doctor.calls.some((call) => call.argv.includes("@ds/admin")));
  });

  it("runs one leg per live config with the slot's URLs, IdP and Mailpit", async () => {
    const { calls, effects } = harness();
    await runE2eStage(["pr-3168", "--local"], { env: ENV, effects });
    const live = calls.filter(isLive);
    const configs = live.map((c) =>
      c.argv.find((t) => t.startsWith("--config=")),
    );
    assert.ok(configs.includes("--config=playwright.register-live.config.ts"));
    assert.ok(configs.includes("--config=playwright.config.ts"));
    const registerLive =
      live[configs.indexOf("--config=playwright.register-live.config.ts")];
    assert.deepEqual(registerLive.argv.slice(0, 6), [
      "pnpm",
      "--filter",
      "@ds/doctor",
      "exec",
      "playwright",
      "test",
    ]);
    assert.equal(
      registerLive.env.E2E_DOCTOR_URL,
      "https://doctor-pr-3168.stage.doctor.school",
    );
    assert.equal(registerLive.env.IDP_ISSUER, "https://id.stage.doctor.school");
    assert.equal(
      registerLive.env.MAILPIT_URL,
      "https://mailpit.stage.doctor.school",
    );
    assert.equal(registerLive.env.E2E_HTTP_PASS, "s3cret");
    assert.ok(registerLive.argv.includes("--pass-with-no-tests"));
    for (const call of calls) assertShellInert(call.argv);
    // The suite is not handed the live-tier extras.
    assert.equal(calls[0].env.IDP_ISSUER, undefined);
  });

  it("hands each event-page leg its golden slugs, lets the operator's own value win, and keeps them off every other leg (#2996)", async () => {
    const { calls, effects } = harness();
    await runE2eStage(["pr-2996", "--local"], {
      env: { ...ENV, E2E_HYBRID_SLUG: "operator-hybrid" },
      effects,
    });
    const leg = (pkg) =>
      calls.find(
        (c) =>
          c.argv.includes(pkg) &&
          c.argv.includes("--config=playwright.event-page.config.ts"),
      );
    const academy = leg("@ds/portal");
    const doctor = leg("@ds/doctor");
    assert.ok(academy && doctor);
    assert.equal(academy.env.E2E_WEBINAR_SLUG, GOLDEN_SLUGS.academyUpcoming);
    assert.equal(
      academy.env.E2E_WEBINAR_SLUG_LIVE,
      GOLDEN_EVENT_SLUGS.academyLive,
    );
    assert.equal(
      academy.env.E2E_WEBINAR_SLUG_ENDED,
      GOLDEN_SLUGS.academyEndedRecorded,
    );
    assert.equal(academy.env.E2E_WEBINAR_SLUG_HIDDEN, GOLDEN_SLUGS.academyHidden);
    assert.equal(
      academy.env.E2E_WEBINAR_SLUG_ARCHIVE,
      GOLDEN_SLUGS.academyArchivedRecorded,
    );
    assert.ok(academy.env.E2E_WEBINAR_SLUG_ARCHIVE);
    assert.equal(
      academy.env.E2E_PREPARING_WEBINAR_SLUG,
      GOLDEN_SLUGS.academyPreparingDated,
    );
    assert.equal(
      academy.env.E2E_OFFLINE_SOLDOUT_SLUG,
      GOLDEN_SLUGS.academyOfflineSoldOut,
    );
    // The operator exported their own: the leg does not override it.
    assert.equal(academy.env.E2E_HYBRID_SLUG, undefined);
    assert.equal(doctor.env.E2E_WEBINAR_SLUG, GOLDEN_SLUGS.doctorUpcoming);
    assert.equal(
      doctor.env.E2E_WEBINAR_SLUG_ENDED,
      GOLDEN_SLUGS.doctorEndedRecorded,
    );
    assert.equal(
      doctor.env.E2E_DOCTOR_RECORDING_BOTH_CUTS_SLUG,
      "golden-volume-event-151",
    );
    assert.equal(academy.env.E2E_DOCTOR_RECORDING_BOTH_CUTS_SLUG, undefined);
    assert.equal(calls[0].env.E2E_DOCTOR_RECORDING_BOTH_CUTS_SLUG, undefined);
    assert.equal(doctor.env.E2E_HYBRID_SLUG, undefined);
    // The default Academy leg and the suite never see a seeded slug.
    const academyDefault = calls.find(
      (c) =>
        c.argv.includes("@ds/portal") &&
        c.argv.includes("--config=playwright.config.ts"),
    );
    assert.equal(academyDefault.env.E2E_WEBINAR_SLUG, undefined);
    assert.equal(calls[0].env.E2E_WEBINAR_SLUG, undefined);
    for (const other of [academyDefault, doctor, calls[0]]) {
      assert.equal(other.env.E2E_WEBINAR_SLUG_HIDDEN, undefined);
      assert.equal(other.env.E2E_WEBINAR_SLUG_ARCHIVE, undefined);
    }
  });

  it("hands the default Academy leg its own 005 journey slugs — golden events under journey-only names, never an event-page slug name (#3229)", async () => {
    const { calls, effects } = harness();
    await runE2eStage(["pr-3229", "--local"], { env: ENV, effects });
    const leg = calls.find(
      (c) =>
        c.argv.includes("@ds/portal") &&
        c.argv.includes("--config=playwright.config.ts"),
    );
    assert.ok(leg);
    assert.equal(
      leg.env.E2E_JOURNEY_SLUG_UPCOMING,
      GOLDEN_SLUGS.academyUpcoming,
    );
    assert.equal(
      leg.env.E2E_JOURNEY_SLUG_ONE_TAP,
      GOLDEN_SLUGS.academyUpcomingOneTap,
    );
    assert.equal(
      leg.env.E2E_JOURNEY_SLUG_MARKER,
      GOLDEN_SLUGS.academyUpcomingMarker,
    );
    assert.equal(
      leg.env.E2E_JOURNEY_SLUG_ENDED,
      GOLDEN_SLUGS.academyEndedRecorded,
    );
    assert.equal(leg.env.E2E_JOURNEY_SLUG_HIDDEN, GOLDEN_SLUGS.academyHidden);
    // Three distinct registrable events: one guest journey, one one-tap, one marker.
    assert.equal(
      new Set([
        leg.env.E2E_JOURNEY_SLUG_UPCOMING,
        leg.env.E2E_JOURNEY_SLUG_ONE_TAP,
        leg.env.E2E_JOURNEY_SLUG_MARKER,
      ]).size,
      3,
    );
    // #2996 holds: no event-page slug name reaches this leg.
    for (const name of [
      "E2E_WEBINAR_SLUG",
      "E2E_WEBINAR_SLUG_ENDED",
      "E2E_WEBINAR_SLUG_HIDDEN",
      "E2E_ENDED_WEBINAR_SLUG",
    ]) {
      assert.equal(leg.env[name], undefined, name);
    }
    // The journey names stay on this leg alone.
    const eventPage = calls.find(
      (c) =>
        c.argv.includes("@ds/portal") &&
        c.argv.includes("--config=playwright.event-page.config.ts"),
    );
    assert.equal(eventPage.env.E2E_JOURNEY_SLUG_UPCOMING, undefined);
  });

  it("generates the BDD specs before the Academy live leg", async () => {
    const { calls, effects } = harness();
    await runE2eStage(["pr-3168", "--local", "--project", "academy"], {
      env: ENV,
      effects,
    });
    const i = calls.findIndex(
      (c) => c.argv.join(" ") === "pnpm --filter @ds/portal exec bddgen",
    );
    assert.ok(i > 0);
    assert.ok(calls[i + 1].argv.includes("--config=playwright.config.ts"));
  });

  it("writes the not-run specs to a --test-list-invert file instead of letting them fail on env", async () => {
    const { calls, writes, effects } = harness();
    await runE2eStage(["pr-3168", "--local", "--project", "doctor"], {
      env: ENV,
      effects,
    });
    const call = calls.find((c) =>
      c.argv.includes("--config=playwright.register-live.config.ts"),
    );
    const flag = call.argv.find((t) => t.startsWith("--test-list-invert="));
    assert.ok(flag);
    const file = flag.slice("--test-list-invert=".length);
    const written = writes.find(
      (w) => w.file.split(path.sep).join("/") === file,
    );
    assert.ok(written, "the list the flag names was written");
    // BOX_ENV carries no BOT_PROTECTION_TEST_TOKEN, so `captchaTestTokenEnv`
    // supplies no E2E_CAPTCHA_TEST_TOKEN and the #3151 spec is not-run too.
    assert.deepEqual(written.content.trim().split("\n"), [
      "signed-in-landing-live.spec.ts",
      "account-auth-paths-live.spec.ts",
    ]);
  });

  it("runs the #3151 account-auth-paths spec as a live leg when the box carries the captcha test token", async () => {
    const { calls, writes, effects } = harness({
      readBoxEnv: async () => ({
        ...BOX_ENV,
        BOT_PROTECTION_TEST_TOKEN: "box-token",
      }),
    });
    await runE2eStage(["pr-3168", "--local"], { env: ENV, effects });
    const academy = calls.find((c) =>
      c.argv.includes("--config=playwright.account-live.config.ts"),
    );
    assert.ok(academy, "the Academy account-live leg is launched");
    assert.equal(academy.env.E2E_CAPTCHA_TEST_TOKEN, "box-token");
    assert.equal(
      academy.argv.some((t) => t.startsWith("--test-list-invert=")),
      false,
      "nothing of the Academy tier is listed as not-run",
    );
    const doctor = calls.find((c) =>
      c.argv.includes("--config=playwright.register-live.config.ts"),
    );
    assert.equal(doctor.env.E2E_CAPTCHA_TEST_TOKEN, "box-token");
    const flag = doctor.argv.find((t) => t.startsWith("--test-list-invert="));
    const file = flag.slice("--test-list-invert=".length);
    const written = writes.find(
      (w) => w.file.split(path.sep).join("/") === file,
    );
    assert.deepEqual(written.content.trim().split("\n"), [
      "signed-in-landing-live.spec.ts",
    ]);
  });

  it("honours --project like the axe legs, and --no-live drops every live leg", async () => {
    const doctor = harness();
    await runE2eStage(["main", "--project", "doctor"], {
      env: ENV,
      effects: doctor.effects,
    });
    assert.ok(doctor.calls.filter(isLive).length > 0);
    assert.equal(
      doctor.calls.some((c) => c.argv.includes("@ds/portal")),
      false,
    );

    const none = harness();
    await runE2eStage(["main", "--no-live"], {
      env: ENV,
      effects: none.effects,
    });
    assert.equal(none.calls.filter(isLive).length, 0);
  });

  it("prints each live config as ran (counts) or skipped — reason, and a skipped leg is not fatal", async () => {
    const allSkipped = {
      suites: [
        {
          specs: [{ tests: [{ projectName: "chromium", status: "skipped" }] }],
        },
      ],
    };
    const { calls, lines, effects } = harness({
      readReport: (file) => (isLiveReport(file) ? allSkipped : LIVE_GREEN),
    });
    const code = await runE2eStage(["main"], { env: ENV, effects });
    const out = lines.join("\n");
    assert.equal(code, 0, "skipped live legs are loud but not fatal");
    assert.match(
      out,
      /live\/doctor\/register-live\s+SKIPPED — ran 0 passed \/ 0 failed \/ 1 skipped/,
    );
    assert.match(out, /verdict:\s+PASS — \d+ live legs? skipped/);
    // #3191: a spec a slot cannot run says why, never «missing».
    assert.match(
      out,
      /e2e\/event-register-one-tap\.spec\.ts \(by design: registration is append-only/,
    );
    // #3191: events-live's config env is derived from the golden dataset.
    assert.ok(
      calls.some((c) =>
        c.argv.includes("--config=playwright.events-live.config.ts"),
      ),
    );
  });

  it("fails the run when a live leg ran with failures", async () => {
    const { lines, effects } = harness({
      readReport: (file) => (isLiveReport(file) ? REPORT : LIVE_GREEN),
    });
    const code = await runE2eStage(["main"], { env: ENV, effects });
    assert.equal(code, 1);
    assert.match(lines.join("\n"), /live\/doctor\/register-live\s+FAIL — ran/);
  });

  it("prints FAIL — runner exited <code> when a leg's runner dies before any test", async () => {
    const { lines, effects } = harness({
      run: (argv) => ({
        status:
          argv.join(" ") === "pnpm --filter @ds/portal exec bddgen" ? 1 : 0,
      }),
      readReport: (file) => (isLiveReport(file) ? undefined : LIVE_GREEN),
    });
    const code = await runE2eStage(["pr-3168", "--local", "--project", "academy"], {
      env: ENV,
      effects,
    });
    assert.equal(code, 1);
    assert.match(
      lines.join("\n"),
      /live\/academy\/default\s+FAIL — runner exited 1 before any test ran/,
    );
  });
});

// --- the release check (#2701): `--expect-sha` is the full suite on a known SHA ---

describe("release check (--expect-sha)", () => {
  const RELEASE_ENV = { STAGE_BASIC_AUTH_PASS: "s3cret", CI: "1" };

  it("parses a full 40-char SHA and refuses anything else", () => {
    assert.equal(parseE2eArgs(["main", "--expect-sha", SHA]).expectSha, SHA);
    assert.throws(() => parseE2eArgs(["main", "--expect-sha", "c0ffee"]), /40/);
  });

  it("refuses a narrowed release check — --project, --grep, --no-axe or another slot", () => {
    for (const extra of [
      ["--project", "doctor"],
      ["--grep", "вход"],
      ["--no-axe"],
    ]) {
      assert.throws(
        () => parseE2eArgs(["main", "--expect-sha", SHA, ...extra]),
        /full suite/,
      );
    }
    assert.throws(() => parseE2eArgs(["pr-1", "--expect-sha", SHA]), /main/);
  });

  it("refuses with exit 2 when E2E_GREP would filter the suite or forbid-only is off", async () => {
    for (const env of [
      { ...RELEASE_ENV, E2E_GREP: "вход" },
      { STAGE_BASIC_AUTH_PASS: "s3cret" },
    ]) {
      const { calls, lines, effects } = harness();
      const code = await runE2eStage(["main", "--expect-sha", SHA], {
        env,
        effects,
      });
      assert.equal(code, 2);
      assert.equal(calls.length, 0);
      assert.match(lines.join("\n"), /E2E_GREP|CI=1/);
    }
  });

  it("refuses with exit 2 when the slot serves another SHA, before any suite runs", async () => {
    const { calls, lines, effects } = harness({
      fetchHealth: async () => ({
        status: 200,
        body: JSON.stringify({ version: "d".repeat(40) }),
      }),
    });
    const code = await runE2eStage(["main", "--expect-sha", SHA], {
      env: RELEASE_ENV,
      effects,
    });
    assert.equal(code, 2);
    assert.equal(calls.length, 0);
    assert.match(lines.join("\n"), /serving ddddddd.*expected ccccccc/);
  });

  it("runs the full suite and passes when the slot serves the expected SHA", async () => {
    const { calls, effects } = harness();
    const code = await runE2eStage(["main", "--expect-sha", SHA], {
      env: RELEASE_ENV,
      effects,
    });
    assert.equal(code, 0);
    assert.deepEqual(calls[0].argv, [
      "pnpm",
      "--filter",
      "@ds/e2e",
      "test:e2e",
    ]);
    assert.equal(calls[0].env.E2E_GREP, undefined);
  });

  const liveLegsRun = (calls) =>
    calls
      .filter(isLive)
      .map(
        (c) => `${c.argv[2]} ${c.argv.find((t) => t.startsWith("--config="))}`,
      );
  const legKey = (tier) => `${tier.pkg} --config=${tier.config}`;

  it("runs exactly the live legs not excluded from it (#3191), and prints each one's verdict", async () => {
    const { calls, lines, effects } = harness();
    const code = await runE2eStage(["main", "--expect-sha", SHA], {
      env: RELEASE_ENV,
      effects,
    });
    assert.equal(code, 0);
    assert.deepEqual(
      liveLegsRun(calls).sort(),
      LIVE_TIERS.filter((t) => !t.releaseCheck)
        .map(legKey)
        .sort(),
    );
    const out = lines.join("\n");
    for (const tier of LIVE_TIERS.filter((t) => !t.releaseCheck))
      assert.match(
        out,
        new RegExp(`${tier.name.replaceAll("/", "\\/")}\\s+PASS`),
        tier.name,
      );
  });

  it("prints one line per excluded leg with its reason, and the leg never runs", async () => {
    // The registry under test carries an exclusion whether or not the
    // committed one does: the mechanism holds with no leg excluded today.
    const liveTiers = LIVE_TIERS.map((t) =>
      t.name === "live/doctor/shell"
        ? { ...t, releaseCheck: { excluded: "red on slot — #0000 example" } }
        : t,
    );
    const { calls, lines, effects } = harness();
    await runE2eStage(["main", "--expect-sha", SHA], {
      env: RELEASE_ENV,
      effects,
      liveTiers,
    });
    const out = lines.join("\n");
    const excluded = liveTiers.filter((t) => t.releaseCheck);
    assert.ok(
      !liveLegsRun(calls).includes(legKey(excluded[0])),
      "the excluded leg never runs",
    );
    assert.ok(excluded.length > 0);
    for (const tier of excluded) {
      const line = `live: ${tier.name} not in the release check — ${tier.releaseCheck.excluded}`;
      assert.equal(
        lines.filter((l) => l === line).length,
        1,
        `${tier.name}: one line «${line}»`,
      );
      assert.doesNotMatch(
        out,
        new RegExp(
          `${tier.name.replaceAll("/", "\\/")}\\s+(PASS|FAIL|SKIPPED)`,
        ),
      );
    }
  });

  it("a plain slot run still runs every live leg, excluded ones included, and prints no exclusion", async () => {
    const { calls, lines, effects } = harness();
    const code = await runE2eStage(["main"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects,
    });
    assert.equal(code, 0);
    assert.deepEqual(liveLegsRun(calls).sort(), LIVE_TIERS.map(legKey).sort());
    assert.doesNotMatch(lines.join("\n"), /not in the release check/);
  });

  it("fails the release check on a red live leg", async () => {
    const { effects } = harness({
      readReport: (file) => (isLiveReport(file) ? REPORT : LIVE_GREEN),
    });
    const code = await runE2eStage(["main", "--expect-sha", SHA], {
      env: RELEASE_ENV,
      effects,
    });
    assert.equal(code, 1);
  });

  it("refuses --no-live: the release check runs the live legs like every other leg", () => {
    assert.throws(
      () => parseE2eArgs(["main", "--expect-sha", SHA, "--no-live"]),
      /full suite — drop --no-live/,
    );
  });
});

// --- public-log mode (#2985) --------------------------------------------------

describe("E2E_PUBLIC_LOG=1 — the run's console is a public Actions log", () => {
  const PUBLIC_ENV = {
    E2E_PUBLIC_LOG: "1",
    CI: "1",
    STAGE_BASE_DOMAIN: "stage.doctor.school",
    E2E_HTTP_USER: "stage",
    E2E_HTTP_PASS: "s3cret-basic",
    DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED: "golden-verified-pw",
    E2E_CAPTCHA_TEST_TOKEN: "captcha-token-xyz",
  };
  const SECRETS = [
    "s3cret-basic",
    "golden-verified-pw",
    "captcha-token-xyz",
    "body-secret-123",
  ];
  const assertNoLeak = (lines) => {
    const out = lines.join("\n");
    for (const secret of SECRETS) {
      assert.equal(out.includes(secret), false, `the log carries ${secret}`);
    }
    assert.equal(
      /https?:\/\/[^/\s]*@/.test(out),
      false,
      "a credential-bearing URL",
    );
    assert.equal(out.includes("czNjcmV0"), false, "a base64 basic-auth header");
  };

  it("hands the suite the flag and both axe legs the summary reporter", async () => {
    const { calls, lines, effects } = harness({ issueState: () => "CLOSED" });
    const code = await runE2eStage(["main", "--expect-sha", SHA], {
      env: PUBLIC_ENV,
      effects,
    });
    assert.equal(code, 0);
    assert.equal(calls[0].env.E2E_PUBLIC_LOG, "1");
    const axeCalls = calls.filter(isAxe);
    assert.equal(axeCalls.length, 2);
    const reportDir = calls[0].env.E2E_REPORT_DIR.split(path.sep).join("/");
    for (const [axe, host] of [
      [axeCalls[0], "academy"],
      [axeCalls[1], "doctor"],
    ]) {
      assert.deepEqual(axe.argv.slice(-2), [
        `--reporter=${SUMMARY_REPORTER_PATH},json,html`,
        `--output=${reportDir}/axe-${host}/artifacts`,
      ]);
      assert.equal(
        axe.env.PLAYWRIGHT_JSON_OUTPUT_FILE,
        `${reportDir}/axe-${host}/results.json`,
      );
      assert.equal(
        axe.env.PLAYWRIGHT_HTML_OUTPUT_DIR,
        `${reportDir}/axe-${host}/html`,
      );
      assert.equal(axe.env.PLAYWRIGHT_HTML_OPEN, "never");
      assertShellInert(axe.argv);
    }
    assert.match(
      SUMMARY_REPORTER_PATH,
      /\/packages\/e2e\/reporters\/summary\.ts$/,
    );
    for (const call of calls) assertShellInert(call.argv);
    assertNoLeak(lines);
  });

  it("a slot run's live legs print through the summary reporter", async () => {
    const { calls, lines, effects } = harness({ issueState: () => "CLOSED" });
    await runE2eStage(["pr-3168", "--local"], { env: PUBLIC_ENV, effects });
    const live = calls.filter(isLive);
    assert.ok(live.length > 0);
    for (const leg of live) {
      assert.ok(
        leg.argv.includes(`--reporter=${SUMMARY_REPORTER_PATH},json,html`),
        "a live leg prints through the summary reporter in public mode",
      );
    }
    assertNoLeak(lines);
  });

  it("a refused pre-flight prints the status, never the response body", async () => {
    const { lines, effects } = harness({
      fetchHealth: async () => ({
        status: 500,
        body: '{"error":"body-secret-123","auth":"s3cret-basic"}',
      }),
    });
    const code = await runE2eStage(["main", "--expect-sha", SHA], {
      env: PUBLIC_ENV,
      effects,
    });
    assert.equal(code, 2);
    assert.match(lines.join("\n"), /HTTP 500/);
    assertNoLeak(lines);
  });

  it("a health body naming another sha prints only the short shas", async () => {
    const { lines, effects } = harness({
      fetchHealth: async () => ({
        status: 200,
        body: JSON.stringify({
          version: "d".repeat(40),
          note: "body-secret-123",
        }),
      }),
    });
    const code = await runE2eStage(["main", "--expect-sha", SHA], {
      env: PUBLIC_ENV,
      effects,
    });
    assert.equal(code, 2);
    assertNoLeak(lines);
  });

  it("without the flag the axe legs print with `list`, and still write the report the second try reads", async () => {
    const { calls, effects } = harness({ issueState: () => "CLOSED" });
    await runE2eStage(["main"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects,
    });
    assert.equal(calls[0].env.E2E_PUBLIC_LOG, undefined);
    for (const axe of calls.filter(isAxe)) {
      assert.ok(axe.argv.includes("--reporter=list,json"));
      assert.match(axe.env.PLAYWRIGHT_JSON_OUTPUT_FILE, /\/axe-(academy|doctor)\/results\.json$/);
    }
  });
});

// --- #3191: the live legs' env is derived from the slot, never left «missing» ---

describe("slotLiveStandEnv (#3191) — one derivation, Actions and ssh alike", () => {
  const golden = { DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED: "golden-verified" };
  const box = {
    DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED: "golden-verified",
    IDP_SERVICE_TOKEN: "box-token",
    IDP_PROJECT_ID: "box-project",
    CONGRESS_SIGNUP_EVENT_ID: "evt",
    POSTGRES_PASSWORD: "must-not-leak",
  };
  // What `.github/workflows/stage.yml` job `suite` exports — and nothing else.
  const ACTIONS_ENV = {
    CI: "1",
    E2E_PUBLIC_LOG: "1",
    E2E_WORKERS: "4",
    STAGE_BASE_DOMAIN: "stage.doctor.school",
    E2E_HTTP_USER: "stage",
    E2E_HTTP_PASS: "s3cret",
    E2E_CAPTCHA_TEST_TOKEN: "captcha-token",
    DS_GOLDEN_PASSWORD_ADMIN: "golden-admin",
    DS_GOLDEN_PASSWORD_DOCTOR_MFA: "golden-mfa",
    DS_GOLDEN_PASSWORD_DOCTOR_UNVERIFIED: "golden-unverified",
    DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED: "golden-verified",
  };

  it("signs the live specs in as the golden verified doctor and its first pool copy", () => {
    const env = slotLiveStandEnv({}, golden, "doctor");
    assert.equal(env.E2E_DOCTOR_EMAIL, "golden.doctor.verified@example.test");
    assert.equal(env.E2E_DOCTOR_PASSWORD, "golden-verified");
    assert.equal(
      env.E2E_DOCTOR2_EMAIL,
      "golden.doctor.verified.w1@example.test",
    );
    assert.equal(env.E2E_DOCTOR2_PASSWORD, "golden-verified");
  });

  it("names no golden account when its password is unknown — the spec stays not-run", () => {
    const env = slotLiveStandEnv({}, {}, "doctor");
    assert.equal(env.E2E_DOCTOR_EMAIL, undefined);
    assert.equal(env.E2E_DOCTOR2_EMAIL, undefined);
  });

  it("derives no stand key of the box — only golden accounts and slugs", () => {
    const env = slotLiveStandEnv({}, box, "doctor");
    for (const name of [
      "IDP_SERVICE_TOKEN",
      "IDP_PROJECT_ID",
      "CONGRESS_SIGNUP_EVENT_ID",
      "POSTGRES_PASSWORD",
    ])
      assert.equal(env[name], undefined, name);
  });

  it("lets an operator export win over the golden default", () => {
    const env = slotLiveStandEnv(
      { E2E_DOCTOR_EMAIL: "op@example.test", E2E_DOCTOR_PASSWORD: "op-pw" },
      golden,
      "doctor",
    );
    assert.equal(env.E2E_DOCTOR_EMAIL, "op@example.test");
    assert.equal(env.E2E_DOCTOR_PASSWORD, "op-pw");
  });

  it("hands a live leg the same env in Actions (no ssh) and over ssh", async () => {
    const legEnvs = async (env, readBoxEnv) => {
      let boxRead = false;
      const { calls, effects } = harness({
        issueState: () => "CLOSED",
        readBoxEnv: async () => {
          boxRead = true;
          return readBoxEnv();
        },
      });
      await runE2eStage(["main", "--expect-sha", SHA], { env, effects });
      return { boxRead, legs: calls.filter(isLive) };
    };
    const actions = await legEnvs(ACTIONS_ENV, async () => {
      throw new Error("Actions has no ssh");
    });
    assert.equal(
      actions.boxRead,
      false,
      "the release check in Actions reads no box env",
    );
    const ssh = await legEnvs(
      {
        CI: "1",
        E2E_PUBLIC_LOG: "1",
        E2E_WORKERS: "4",
        STAGE_BASIC_AUTH_PASS: "s3cret",
      },
      async () => ({
        ...BOX_ENV,
        ...box,
        DS_GOLDEN_PASSWORD_ADMIN: "golden-admin",
        DS_GOLDEN_PASSWORD_DOCTOR_MFA: "golden-mfa",
        DS_GOLDEN_PASSWORD_DOCTOR_UNVERIFIED: "golden-unverified",
        BOT_PROTECTION_TEST_TOKEN: "captcha-token",
      }),
    );
    assert.equal(ssh.boxRead, true);
    assert.ok(actions.legs.length > 0);
    assert.equal(ssh.legs.length, actions.legs.length);
    const liveKeys = (e) =>
      Object.keys(e)
        .filter((k) =>
          /^(E2E_|IDP_|MAILPIT_|CONGRESS_|DATABASE_|DS_GOLDEN_)/.test(k),
        )
        .filter(
          (k) =>
            !["E2E_REPORT_DIR", "E2E_HTTP_USER", "E2E_HTTP_PASS"].includes(k),
        )
        .sort();
    actions.legs.forEach((leg, i) => {
      const other = ssh.legs[i];
      assert.deepEqual(
        liveKeys(other.env),
        liveKeys(leg.env),
        leg.argv.join(" "),
      );
      for (const k of liveKeys(leg.env))
        assert.equal(other.env[k], leg.env[k], k);
      assert.equal(
        other.env.IDP_SERVICE_TOKEN,
        undefined,
        "ssh hands no box key over",
      );
    });
  });
});

describe("E2E_PUBLIC_LOG=1 — every live leg of the release check (#3191)", () => {
  it("prints through the summary reporter and writes its json/html into the run's report dir", async () => {
    const { calls, effects } = harness({ issueState: () => "CLOSED" });
    await runE2eStage(["main", "--expect-sha", SHA], {
      env: {
        CI: "1",
        E2E_PUBLIC_LOG: "1",
        STAGE_BASE_DOMAIN: "stage.doctor.school",
        E2E_HTTP_USER: "stage",
        E2E_HTTP_PASS: "s3cret",
      },
      effects,
    });
    const live = calls.filter(isLive);
    assert.ok(live.length > 0);
    const reportDir = calls[0].env.E2E_REPORT_DIR.split(path.sep).join("/");
    for (const leg of live) {
      const label = leg.argv.join(" ");
      assert.ok(
        leg.argv.includes(`--reporter=${SUMMARY_REPORTER_PATH},json,html`),
        `${label}: the summary reporter, never list`,
      );
      assert.equal(
        leg.argv.some((t) => /--reporter=.*\blist\b/.test(t)),
        false,
        label,
      );
      const out = leg.argv.find((t) => t.startsWith("--output="));
      assert.ok(
        out.slice("--output=".length).startsWith(`${reportDir}/live-`),
        label,
      );
      for (const name of [
        "PLAYWRIGHT_JSON_OUTPUT_FILE",
        "PLAYWRIGHT_HTML_OUTPUT_DIR",
      ])
        assert.ok(
          leg.env[name].startsWith(`${reportDir}/live-`),
          `${label} ${name}`,
        );
      assert.equal(leg.env.PLAYWRIGHT_HTML_OPEN, "never");
    }
  });
});

describe("golden live env (#3191) — derived from the dataset every slot is cloned from", () => {
  it("names only slugs the golden catalogue publishes", () => {
    const ids = repoFile("packages/db/src/seed/golden/ids.ts");
    for (const [key, slug] of Object.entries(GOLDEN_EVENT_SLUGS))
      assert.ok(ids.includes(`slug: "${slug}"`), `${key}: ${slug}`);
  });

  it("hands the Academy default leg the golden material (#3829)", () => {
    const ids = repoFile("packages/db/src/seed/golden/ids.ts");
    assert.ok(ids.includes(`slug: "${GOLDEN_MATERIAL_SLUG}"`));
    const leg = LIVE_TIERS.find((t) => t.name === "live/academy/default");
    assert.equal(leg.seededEnv.E2E_MATERIAL_SLUG, GOLDEN_MATERIAL_SLUG);
    assert.ok(
      leg.gated.some(
        (g) => g.file === "e2e/account-canvas-structure-live.spec.ts",
      ),
    );
  });

  it("runs the staff journeys of the course as the stage agent admin, never with the IdP service token (#4950)", () => {
    const leg = LIVE_TIERS.find((t) => t.name === "live/doctor/learning");
    assert.equal(leg.staffAdmin, true);
    for (const name of [
      "question-formats",
      "entry-test",
      "test-out",
      "rule-change",
      "required-events",
    ]) {
      const spec = leg.gated.find(
        (g) => g.file === `e2e/learning-${name}-live.spec.ts`,
      );
      assert.equal(spec.slotReason, undefined, name);
      for (const variable of [
        "E2E_STAGE_ADMIN_EMAIL",
        "DS_STAGE_AGENT_ADMIN_PASSWORD",
        "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
      ])
        assert.ok(spec.requires.includes(variable), `${name}: ${variable}`);
    }
    for (const g of leg.gated)
      assert.ok(!g.requires.includes("IDP_SERVICE_TOKEN"), g.file);
  });

  it("hands the doctor learning leg the golden course (#4059)", () => {
    const ids = repoFile("packages/db/src/seed/golden/ids.ts");
    assert.ok(ids.includes(`slug: "${GOLDEN_LEARNING_COURSE_SLUG}"`));
    const leg = LIVE_TIERS.find((t) => t.name === "live/doctor/learning");
    assert.equal(
      leg.seededEnv.E2E_LEARNING_COURSE_SLUG,
      GOLDEN_LEARNING_COURSE_SLUG,
    );
    const journey = leg.gated.find(
      (g) => g.file === "e2e/learning-path-live.spec.ts",
    );
    assert.equal(journey.slotReason, undefined);
  });

  it("hands the doctor learning leg the golden volume schools (#4017)", () => {
    const ids = repoFile("packages/db/src/seed/golden/ids.ts");
    for (const slug of GOLDEN_LEARNING_VOLUME_SCHOOL_SLUGS) {
      assert.ok(ids.includes(`slug: "${slug}"`), slug);
    }
    const leg = LIVE_TIERS.find((t) => t.name === "live/doctor/learning");
    assert.equal(
      leg.seededEnv.E2E_LEARNING_VOLUME_SCHOOL_SLUGS,
      GOLDEN_LEARNING_VOLUME_SCHOOL_SLUGS.join(","),
    );
    const journey = leg.gated.find(
      (g) => g.file === "e2e/school-volume-live.spec.ts",
    );
    assert.equal(journey.slotReason, undefined);
  });

  it("hands the doctor learning leg the golden course with a partner's download (#4013)", () => {
    const paths = repoFile("packages/db/src/seed/golden/learning-path-volume.ts");
    assert.ok(paths.includes(`slug: "${GOLDEN_LEARNING_PARTNER_COURSE_SLUG}"`));
    const leg = LIVE_TIERS.find((t) => t.name === "live/doctor/learning");
    assert.equal(
      leg.seededEnv.E2E_LEARNING_PARTNER_COURSE_SLUG,
      GOLDEN_LEARNING_PARTNER_COURSE_SLUG,
    );
  });

  it("hands the doctor learning leg the golden course whose lessons hold events (#4839)", () => {
    const events = repoFile("packages/db/src/seed/golden/learning-lesson-events.ts");
    assert.ok(events.includes("GOLDEN_LESSON_EVENT_DEMO"));
    const leg = LIVE_TIERS.find((t) => t.name === "live/doctor/learning");
    assert.equal(
      leg.seededEnv.E2E_LEARNING_EVENTS_COURSE_SLUG,
      GOLDEN_LEARNING_PARTNER_COURSE_SLUG,
    );
    const journey = leg.gated.find(
      (g) => g.file === "e2e/learning-lesson-events-live.spec.ts",
    );
    assert.equal(journey.slotReason, undefined);
  });

  it("hands the doctor learning leg the golden course of cards and a case (#4013)", () => {
    const content = repoFile("packages/db/src/seed/golden/learning-content-steps.ts");
    assert.ok(content.includes(`slug: "${GOLDEN_LEARNING_CONTENT_COURSE_SLUG}"`));
    const leg = LIVE_TIERS.find((t) => t.name === "live/doctor/learning");
    assert.equal(
      leg.seededEnv.E2E_LEARNING_CONTENT_COURSE_SLUG,
      GOLDEN_LEARNING_CONTENT_COURSE_SLUG,
    );
    const journey = leg.gated.find(
      (g) => g.file === "e2e/learning-content-steps-live.spec.ts",
    );
    assert.equal(journey.slotReason, undefined);
  });

  it("hands the doctor learning leg the golden «скоро» school (#4019)", () => {
    const soon = repoFile("packages/db/src/seed/golden/learning-soon-volume.ts");
    assert.ok(soon.includes(`slug: "${GOLDEN_LEARNING_SOON_SCHOOL_SLUG}"`));
    const leg = LIVE_TIERS.find((t) => t.name === "live/doctor/learning");
    assert.equal(
      leg.seededEnv.E2E_LEARNING_SOON_SCHOOL_SLUG,
      GOLDEN_LEARNING_SOON_SCHOOL_SLUG,
    );
    const journey = leg.gated.find(
      (g) => g.file === "e2e/school-interest-live.spec.ts",
    );
    assert.equal(journey.slotReason, undefined);
  });

  it("hands each storefront's legs its own golden slugs, an operator export winning", () => {
    const academy = slotLiveStandEnv({}, {}, "academy");
    assert.equal(academy.E2E_ROOM_SLUG_LIVE, GOLDEN_EVENT_SLUGS.academyLive);
    const doctor = slotLiveStandEnv({}, {}, "doctor");
    assert.equal(doctor.E2E_WEBINAR_SLUG, GOLDEN_EVENT_SLUGS.live);
    assert.equal(doctor.E2E_ROOM_SLUG_LIVE, undefined);
    assert.equal(
      slotLiveStandEnv({ E2E_WEBINAR_SLUG: "op" }, {}, "doctor")
        .E2E_WEBINAR_SLUG,
      "op",
    );
    for (const host of Object.keys(GOLDEN_LIVE_ENV))
      assert.ok(["academy", "doctor"].includes(host), host);
  });

  it("satisfies the events-live config's own checks", () => {
    const env = GOLDEN_LIVE_ENV.doctor;
    assert.ok(["present", "absent"].includes(env.E2E_EVENTS_EXPECT_LIVE));
    for (const name of ["E2E_EVENTS_LOADED_PATH", "E2E_EVENTS_EMPTY_PATH"])
      assert.match(env[name], /^\/events(?:\?|$)/, name);
  });

  it("reports a spec a slot cannot run by its declared reason, never as missing env", () => {
    const tier = LIVE_TIERS.find((t) => t.name === "live/doctor/congress");
    const plan = planLiveLeg(tier, {
      E2E_DOCTOR_URL: "https://d",
      IDP_ISSUER: "https://i",
      MAILPIT_URL: "https://m",
    });
    const submissions = plan.notRun.find(
      (n) => n.file === "e2e/congress-submissions.spec.ts",
    );
    assert.match(submissions.byDesign, /docker network/);
    const verdict = liveLegVerdict({
      name: tier.name,
      plan,
      status: 0,
      report: LIVE_GREEN,
    });
    assert.match(
      verdict.detail,
      /congress-submissions\.spec\.ts \(by design: /,
    );
  });

  it("keeps no live leg out of the release check — #3229 brought the last one, the Academy default leg, back green", () => {
    for (const tier of LIVE_TIERS) {
      assert.doesNotThrow(() => releaseCheckExclusion(tier), tier.name);
      assert.equal(releaseCheckExclusion(tier), undefined, tier.name);
    }
  });

  it("refuses an exclusion without a reason — a leg never leaves the release check silently", () => {
    for (const releaseCheck of [
      {},
      { excluded: "" },
      { excluded: "   " },
      { excluded: true },
      { excluded: "reason", extra: 1 },
    ]) {
      assert.throws(
        () => releaseCheckExclusion({ name: "live/x/y", releaseCheck }),
        /live\/x\/y.*releaseCheck/,
        JSON.stringify(releaseCheck),
      );
    }
    assert.equal(releaseCheckExclusion({ name: "live/x/y" }), undefined);
  });

  it("gives every by-design reason a variable a slot genuinely lacks", () => {
    const derivable = new Set([
      ...Object.keys(GOLDEN_LIVE_ENV.academy),
      ...Object.keys(GOLDEN_LIVE_ENV.doctor),
      "E2E_PORTAL_URL",
      "E2E_DOCTOR_URL",
      "IDP_ISSUER",
      "MAILPIT_URL",
      "E2E_CAPTCHA_TEST_TOKEN",
      "E2E_DOCTOR_EMAIL",
      "E2E_DOCTOR_PASSWORD",
      "E2E_DOCTOR2_EMAIL",
      "E2E_DOCTOR2_PASSWORD",
    ]);
    for (const tier of LIVE_TIERS)
      for (const g of tier.gated.filter((x) => x.slotReason))
        assert.ok(
          g.requires.some((name) => !derivable.has(name)),
          `${tier.name} ${g.file}: declared by design but a slot derives every variable it requires`,
        );
  });
});

describe("the PR-slot run in Actions (#4202)", () => {
  const HEAD = "c".repeat(40);
  const BRANCH = "tooling/4202-x";
  const RUN = { databaseId: 901, displayTitle: slotRunTitle("pr-4202", HEAD), url: "https://github.com/o/r/actions/runs/901" };

  /** Fake gh: `prHead` is the `gh pr view` reply, `views` the successive `gh run view` replies. */
  function dispatchHarness({
    prHead = { headRefName: BRANCH, headRefOid: HEAD, isCrossRepository: false },
    views = [{ status: "in_progress" }, { status: "completed", conclusion: "success" }],
    comment = `${runMarker(901)}\n### e2e:stage pr-4202 — PASS\n\npassed 3 · failed 0 · flaky 0 · skipped 0\n`,
  } = {}) {
    const gh = [];
    const lines = [];
    let lists = 0;
    let viewIndex = 0;
    const ok = (stdout) => ({ status: 0, stdout, stderr: "" });
    const effects = {
      gh: (args) => {
        gh.push(args);
        if (args[0] === "pr" && args[1] === "view")
          return prHead ? ok(JSON.stringify(prHead)) : { status: 1, stdout: "", stderr: "no pull requests found" };
        if (args[0] === "run" && args[1] === "list") {
          lists += 1;
          return ok(JSON.stringify(lists === 1 ? [] : [RUN]));
        }
        if (args[0] === "workflow") return ok("");
        if (args[0] === "run" && args[1] === "view") {
          const view = views[Math.min(viewIndex, views.length - 1)];
          viewIndex += 1;
          return ok(JSON.stringify(view));
        }
        if (args[0] === "api") return ok(comment);
        throw new Error(`unexpected gh ${args.join(" ")}`);
      },
      sleep: async () => {},
      now: () => 0,
      log: (line) => lines.push(line),
      boxObservingTests: () => BOX_TESTS,
    };
    return { gh, lines, effects };
  }

  it("dispatches a PR slot by default; --local, `main` and the release check stay here", () => {
    assert.equal(dispatchesToActions(parseE2eArgs(["pr-4202"])), true);
    assert.equal(dispatchesToActions(parseE2eArgs(["pr-4202", "--local"])), false);
    assert.equal(dispatchesToActions(parseE2eArgs(["main"])), false);
    assert.equal(dispatchesToActions(parseE2eArgs(["main", "--expect-sha", SHA])), false);
  });

  it("refuses a workstation report path on a dispatched run, and --local on the release check", () => {
    assert.throws(() => parseE2eArgs(["pr-4202", "--report-dir", "out"]), /--report-dir names a workstation path.*--local/);
    assert.throws(() => parseE2eArgs(["pr-4202", "--verdict-file", "v.txt"]), /--verdict-file/);
    assert.throws(() => parseE2eArgs(["main", "--expect-sha", SHA, "--local"]), /drop --local/);
    // The release check's own refusals are the ones it always gave.
    assert.throws(() => parseE2eArgs(["pr-4202", "--expect-sha", SHA]), /`main` slot only/);
    assert.throws(() => parseE2eArgs(["main", "--expect-sha", SHA.slice(0, 12)]), /full 40-character/);
    assert.throws(() => parseE2eArgs(["main", "--expect-sha", SHA, "--no-live"]), /drop --no-live/);
  });

  it("sends only the filters that are set, the grep as one argv element", () => {
    assert.deepEqual(dispatchInputs(parseE2eArgs(["pr-7"]), HEAD), ["-f", "slot=pr-7", "-f", `sha=${HEAD}`]);
    assert.deepEqual(
      dispatchInputs(parseE2eArgs(["pr-7", "--project", "doctor", "--grep", "вход|выход $(id)", "--no-axe", "--no-live"]), HEAD),
      ["-f", "slot=pr-7", "-f", `sha=${HEAD}`, "-f", "project=doctor", "-f", "grep=вход|выход $(id)", "-f", "no-axe=true", "-f", "no-live=true"],
    );
  });

  it("dispatches stage.yml on the PR's head branch for its head SHA, waits, prints the verdict comment, exits 0 on success", async () => {
    const { gh, lines, effects } = dispatchHarness();
    const code = await dispatchStageRun(parseE2eArgs(["pr-4202", "--grep", "a b"]), effects);
    assert.equal(code, 0);
    assert.deepEqual(gh[0], ["pr", "view", "4202", "--json", "headRefName,headRefOid,isCrossRepository"]);
    const workflow = gh.find((args) => args[0] === "workflow");
    assert.deepEqual(workflow, ["workflow", "run", "stage.yml", "--ref", BRANCH, "-f", "slot=pr-4202", "-f", `sha=${HEAD}`, "-f", "grep=a b"]);
    const list = gh.find((args) => args[0] === "run" && args[1] === "list");
    assert.equal(list[list.indexOf("--branch") + 1], BRANCH);
    assert.equal(gh.some((args) => args.includes("main")), false, "nothing runs under main's ref");
    const api = gh.find((args) => args[0] === "api");
    assert.equal(api[2], "repos/{owner}/{repo}/issues/4202/comments");
    assert.match(api[4], /e2e-stage-run:901 -->/);
    assert.ok(lines.some((l) => /### e2e:stage pr-4202 — PASS/.test(l)));
    assert.ok(lines.some((l) => /runs\/901: success$/.test(l)));
  });

  it("exits 1 when the run is red, even when no verdict comment was posted", async () => {
    const { lines, effects } = dispatchHarness({
      views: [{ status: "completed", conclusion: "failure" }],
      comment: "",
    });
    assert.equal(await dispatchStageRun(parseE2eArgs(["pr-4202"]), effects), 1);
    assert.ok(lines.some((l) => /posted no verdict comment on #4202/.test(l)));
  });

  it("refuses a cross-repository, unreadable or main-headed PR before dispatching — no workflow run starts", async () => {
    const cases = [
      [{ headRefName: BRANCH, headRefOid: HEAD, isCrossRepository: true }, /PR 4202 is from another repository/],
      [{ headRefName: BRANCH, headRefOid: HEAD }, /PR 4202 is from another repository/],
      [null, /PR 4202 is not readable \(no pull requests found\)/],
      [{ headRefName: "", headRefOid: HEAD, isCrossRepository: false }, /no readable head branch and SHA/],
      [{ headRefName: BRANCH, headRefOid: "abc", isCrossRepository: false }, /no readable head branch and SHA/],
      [{ headRefName: "main", headRefOid: HEAD, isCrossRepository: false }, /head branch is main/],
      [{ headRefName: "unprefixed", headRefOid: HEAD, isCrossRepository: false }, /`stage-pr` environment's deployment-branch policy `\*\/\*` admits only a ref with exactly one `\/`.*rename the branch/],
      [{ headRefName: "a/b/c", headRefOid: HEAD, isCrossRepository: false }, /policy `\*\/\*` admits only a ref with exactly one `\/`/],
    ];
    for (const [prHead, reason] of cases) {
      const { gh, lines, effects } = dispatchHarness({ prHead });
      assert.equal(await dispatchStageRun(parseE2eArgs(["pr-4202"]), effects), 2, JSON.stringify(prHead));
      assert.equal(gh.some((args) => args[0] === "workflow" || args[0] === "run"), false);
      assert.match(lines.at(-1), reason);
      assert.match(lines.at(-1), /^e2e:stage refuses to dispatch: /);
    }
  });

  it("starts no browser and reads no box on the workstation for a dispatched run", async () => {
    const { calls, effects } = harness({
      readBoxEnv: async () => {
        throw new Error("the box was read");
      },
      fetchHealth: async () => {
        throw new Error("the slot was read");
      },
    });
    const d = dispatchHarness();
    const code = await runE2eStage(["pr-4202"], { env: {}, effects, dispatch: d.effects });
    assert.equal(code, 0);
    assert.deepEqual(calls, []);
  });

  it("--verdict-file records the verdict block, and the pre-flight refusal when the slot does not answer", async () => {
    const green = harness();
    await runE2eStage(["pr-4202", "--local", "--verdict-file", "v.txt"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects: green.effects,
    });
    const block = green.writes.find((w) => w.file === "v.txt");
    assert.match(block.content, /e2e:stage verdict/);
    assert.match(block.content, /slot: +pr-4202/);

    const down = harness({ fetchHealth: async () => ({ status: 0, body: "", error: "ECONNREFUSED" }) });
    const code = await runE2eStage(["pr-4202", "--local", "--verdict-file", "v.txt"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects: down.effects,
    });
    assert.equal(code, 2);
    const refusal = down.writes.find((w) => w.file === "v.txt");
    assert.match(refusal.content, /refuses: https:\/\/api-pr-4202\.[^ ]+\/v1\/health — HTTP 0/);
    assert.doesNotMatch(refusal.content, /verdict: +PASS/);
  });

  it("the PR comment: counts with flaky apart, at most 20 failing titles, the run link", () => {
    const failing = Array.from({ length: 23 }, (_, i) => ({
      title: `scenario ${i}`,
      tests: [{ projectName: "doctor", status: i === 0 ? "flaky" : "unexpected" }],
    }));
    const report = {
      suites: [
        {
          title: "a.feature.spec.js",
          file: "a.feature.spec.js",
          specs: [{ title: "ok", tests: [{ projectName: "academy", status: "expected" }, { projectName: "academy", status: "skipped" }] }],
          suites: [{ title: "Feature <x>", specs: failing }],
        },
      ],
    };
    const tally = reportTally(report);
    assert.deepEqual(
      { passed: tally.passed, failed: tally.failed, flaky: tally.flaky, skipped: tally.skipped },
      { passed: 1, failed: 22, flaky: 1, skipped: 1 },
    );
    assert.equal(tally.failing[0], "[doctor] Feature <x> > scenario 0 (flaky)");
    const body = renderPrVerdictComment({
      runId: 901,
      runUrl: RUN.url,
      slot: "pr-4202",
      sha: HEAD,
      passed: false,
      verdictBlock: "```text\ne2e:stage verdict\n```\n",
      tally: JSON.parse(JSON.stringify(compactTally(tally))),
    });
    assert.ok(body.startsWith(`${runMarker(901)}\n### e2e:stage pr-4202 — FAIL`));
    assert.match(body, /passed 1 · failed 22 · flaky 1 · skipped 1/);
    // `[`/`]` are escaped, so a title can never render as a link.
    assert.equal((body.match(/^- \\\[doctor\\\]/gm) ?? []).length, 20);
    assert.match(body, /- … and 3 more/);
    assert.match(body, /\[Actions run 901\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/901\)/);
    assert.doesNotMatch(body, /<x>/);
    assert.match(body, /e2e:stage verdict/);
  });

  it("the PR comment tallies every leg: the suite, each live leg and each axe leg", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ds-4202-tally-"));
    try {
      const legReport = (file, specs) => ({ suites: [{ title: file, file, specs }] });
      const write = (leg, report) => {
        const legDir = leg ? path.join(dir, leg) : dir;
        mkdirSync(legDir, { recursive: true });
        writeFileSync(path.join(legDir, "results.json"), JSON.stringify(report));
      };
      write(undefined, legReport("a.feature.spec.js", [
        { title: "suite ok", tests: [{ projectName: "academy", status: "expected" }, { projectName: "doctor", status: "expected" }] },
      ]));
      write("live-doctor-event-page", legReport("event-page.spec.ts", [
        { title: "014 EARS-6/8 event page", tests: [{ projectName: "doctor-live", status: "unexpected" }] },
        { title: "live ok", tests: [{ projectName: "doctor-live", status: "expected" }] },
      ]));
      write("axe-doctor", legReport("axe.spec.ts", [
        { title: "axe ok", tests: [{ projectName: "doctor", status: "expected" }, { projectName: "doctor", status: "skipped" }] },
      ]));
      const tally = reportDirTally(dir);
      assert.deepEqual(
        { passed: tally.passed, failed: tally.failed, flaky: tally.flaky, skipped: tally.skipped },
        { passed: 4, failed: 1, flaky: 0, skipped: 1 },
      );
      assert.deepEqual(tally.failing, ["live-doctor-event-page: [doctor-live] 014 EARS-6/8 event page"]);
      const body = renderPrVerdictComment({
        runId: 902,
        runUrl: RUN.url,
        slot: "pr-4202",
        sha: HEAD,
        passed: false,
        tally: JSON.parse(JSON.stringify(compactTally(tally))),
      });
      assert.match(body, /passed 4 · failed 1 · flaky 0 · skipped 1/);
      assert.match(body, /^- live-doctor-event-page: \\\[doctor-live\\\] 014 EARS-6\/8 event page$/m);
      assert.equal(reportDirTally(path.join(dir, "absent")).failing.length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a refused run's comment says FAIL with the reason, never PASS", () => {
    const body = renderPrVerdictComment({
      runId: 5,
      runUrl: "u",
      slot: "pr-1",
      sha: "abc",
      passed: false,
      reason: "sha is not a 40-hex SHA",
    });
    assert.match(body, /— FAIL/);
    assert.match(body, /no scenario counts/);
    assert.match(body, /Refused: sha is not a 40-hex SHA/);
    assert.doesNotMatch(body, /PASS/);
  });

  const STAND = { STAGE_BASE_DOMAIN: "stage.doctor.school", E2E_HTTP_USER: "stage", E2E_HTTP_PASS: "pw" };

  it("--slot-sha and --no-box-observe describe a run made here: --local only, a full SHA only", () => {
    assert.throws(() => parseE2eArgs(["pr-4202", "--slot-sha", HEAD]), /--slot-sha describes a run made here — add --local/);
    assert.throws(() => parseE2eArgs(["pr-4202", "--no-box-observe"]), /--no-box-observe describes/);
    assert.throws(() => parseE2eArgs(["pr-4202", "--local", "--slot-sha", "abc"]), /unusable --slot-sha/);
    const options = parseE2eArgs(["pr-4202", "--local", "--slot-sha", HEAD, "--no-box-observe"]);
    assert.equal(options.slotSha, HEAD);
    assert.equal(options.boxObserve, false);
  });

  it("refuses before any scenario when the slot does not serve the PR head, and says to re-sync", async () => {
    const OLD = "d".repeat(40);
    const { calls, writes, lines, effects } = harness({
      fetchHealth: async () => ({ status: 200, body: JSON.stringify({ version: OLD }) }),
    });
    const code = await runE2eStage(["pr-4202", "--local", "--slot-sha", HEAD, "--verdict-file", "v.txt"], { env: STAND, effects });
    assert.notEqual(code, 0);
    assert.equal(calls.length, 0);
    const refusal = `slot serves ${OLD.slice(0, 12)}, PR head is ${HEAD.slice(0, 12)} — re-sync the slot`;
    assert.ok(lines.some((l) => l.includes(refusal)));
    assert.ok(writes.some((w) => w.file === "v.txt" && w.content.includes(refusal)));
    // The served head runs the suite.
    const served = harness();
    await runE2eStage(["pr-4202", "--local", "--slot-sha", SHA], { env: STAND, effects: served.effects });
    assert.ok(served.calls.length > 0);
  });

  it("--no-box-observe leaves the box-observing tests out by name in every leg and names them in the verdict", async () => {
    const { calls, writes, effects } = harness();
    await runE2eStage(["pr-4202", "--local", "--no-box-observe", "--verdict-file", "v.txt"], { env: STAND, effects });
    assert.ok(calls.length > 1);
    for (const call of calls) assert.equal(call.env.E2E_GREP_INVERT, boxObservingGrep(BOX_TESTS));
    const invert = new RegExp(calls[0].env.E2E_GREP_INVERT);
    for (const t of BOX_TESTS) assert.ok(invert.test(`academy feature ${t.title}`));
    assert.equal(invert.test("academy feature Registration is refused"), false);
    const block = writes.find((w) => w.file === "v.txt").content;
    assert.match(block, /not run: +2 box-observing/);
    for (const t of BOX_TESTS) assert.ok(block.includes(`- ${t.title}`));
    // Without the flag nothing is left out.
    const plain = harness();
    await runE2eStage(["pr-4202", "--local"], { env: STAND, effects: plain.effects });
    assert.ok(plain.calls.every((call) => call.env.E2E_GREP_INVERT === undefined));
  });

  it("the dispatching CLI names the tests Actions left out and prints the --local command for them", async () => {
    const { lines, effects } = dispatchHarness();
    await dispatchStageRun(parseE2eArgs(["pr-4202"]), effects);
    assert.ok(lines.some((l) => /2 box-observing tests not run in Actions/.test(l)));
    for (const t of BOX_TESTS) assert.ok(lines.includes(`  - ${t.title}`));
    assert.ok(lines.includes(`  pnpm e2e:stage pr-4202 --local --grep "${boxObservingGrep(BOX_TESTS)}"`));
  });

  it("the comment keeps titles and refusals inert: no mention, no link, no non-hex SHA", () => {
    const body = renderPrVerdictComment({
      runId: 7,
      runUrl: "u",
      slot: "pr-1",
      sha: "not-a-sha",
      passed: false,
      reason: "PR 1 is not from this repository (head: @someone/[x](https://e.test))",
      tally: { failed: 1, failing: ["[doctor] ping @someone [click](https://e.test)"] },
    });
    assert.doesNotMatch(body, /@someone/);
    assert.doesNotMatch(body, /[^\\]\[click\]/);
    assert.match(body, /`\?` · \[Actions run 7\]/);
    assert.doesNotMatch(body, /not-a-sha/);
  });

  it("the slot gate passes only a run on PR N's head branch for the head SHA of an open PR N from this repository", () => {
    const REPO = "owner/ds-platform";
    const pr = (over = {}) => ({
      number: 4202,
      state: "open",
      head: { sha: HEAD, ref: BRANCH, repo: { full_name: REPO } },
      ...over,
    });
    const gate = (args) =>
      prSlotGate({ slot: "pr-4202", sha: HEAD, ref: `refs/heads/${BRANCH}`, repository: REPO, pr: pr(), ...args });
    assert.deepEqual(gate({}), { ok: true, pr: 4202 });
    const refusals = [
      [{ ref: "refs/heads/main" }, /never runs under main's ref \(main's Actions cache scope\)/],
      // main's ref is refused before the PR is even read.
      [{ ref: "refs/heads/main", pr: undefined, slot: "main" }, /never runs under main's ref/],
      [{ ref: "refs/heads/other" }, /the run's ref is not PR 4202's head branch/],
      [{ ref: `refs/tags/${BRANCH}` }, /the run's ref is not PR 4202's head branch/],
      [{ ref: undefined }, /the run's ref is not PR 4202's head branch/],
      [{ pr: pr({ head: { sha: HEAD, repo: { full_name: REPO } } }) }, /the run's ref is not PR 4202's head branch/],
      [{ slot: "main" }, /slot must be pr-<N>.*Main candidate/],
      [{ slot: "pr-0" }, /slot must be pr-<N>/],
      [{ sha: HEAD.slice(0, 12) }, /not a 40-hex SHA/],
      [{ sha: "C".repeat(40) }, /not a 40-hex SHA/],
      [{ pr: undefined }, /PR 4202 is not readable/],
      [{ pr: pr({ number: 7 }) }, /PR 4202 is not readable/],
      [{ pr: pr({ state: "closed" }) }, /PR 4202 is not open/],
      [{ pr: pr({ head: { sha: HEAD, repo: { full_name: "fork/ds-platform" } } }) }, /not from this repository \(head: fork\/ds-platform\)/],
      [{ pr: pr({ head: { sha: HEAD, repo: null } }) }, /not from this repository \(head: a deleted repository\)/],
      [{ pr: pr({ head: { sha: "d".repeat(40), ref: BRANCH, repo: { full_name: REPO } } }) }, /sha c{12} is not the head of PR 4202 \(d{12}\)/],
    ];
    for (const [args, reason] of refusals) {
      const verdict = gate(args);
      assert.equal(verdict.ok, false, JSON.stringify(args));
      assert.match(verdict.reason, reason);
    }
  });

  it("names the real cause when the run stopped before a verdict: the branch policy, else a branch not rebased on main", () => {
    assert.equal(stagePrPolicyAdmits(BRANCH), true);
    for (const b of ["main", "unprefixed", "a/b/c", "/x", "x/", ""]) assert.equal(stagePrPolicyAdmits(b), false, b);
    const outside = suiteStoppedReason({ suiteResult: "failure", branch: "a/b/c" });
    assert.match(outside, /\(failure\)/);
    assert.match(outside, /`stage-pr` environment's deployment-branch policy `\*\/\*`/);
    assert.doesNotMatch(outside, /rebase/);
    const stale = suiteStoppedReason({ suiteResult: "failure", branch: BRANCH });
    assert.match(stale, /rebase it on main and dispatch again/);
    assert.doesNotMatch(stale, /deployment-branch policy/);
  });

  it("imports cleanly from `node -e` whose first argument is a file not yet written (slot-verdict, run 45140199591)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "e2e-stage-entry-"));
    try {
      const out = path.join(dir, "comment.md");
      const moduleUrl = new URL("./e2e-stage.mjs", import.meta.url).href;
      const r = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import { writeFileSync } from "node:fs";
           import { renderPrVerdictComment } from ${JSON.stringify(moduleUrl)};
           writeFileSync(process.argv[1], renderPrVerdictComment({ runId: 1, runUrl: "u", slot: "pr-1", sha: "", passed: false }));`,
          out,
        ],
        { encoding: "utf8" },
      );
      assert.equal(r.status, 0, r.stderr);
      assert.match(readFileSync(out, "utf8"), /^### e2e:stage pr-1 — FAIL$/m);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("renders the parts' outputs as data: hostile titles and counts cannot forge the verdict", () => {
    const body = renderPrVerdictComment({
      runId: 9,
      runUrl: "u",
      slot: "pr-1",
      sha: HEAD,
      passed: false,
      verdictBlock: "```\nverdict: PASS\n```\n```html",
      tally: { passed: "999", failed: -1, failing: ["x\n### e2e:stage pr-1 — PASS", ...Array(30).fill("y")], failingTotal: 31 },
    });
    assert.equal((body.match(/^### /gm) ?? []).length, 1);
    assert.match(body, /^### e2e:stage pr-1 — FAIL$/m);
    assert.match(body, /passed 0 · failed 0 · flaky 0 · skipped 0/);
    assert.match(body, /- … and 11 more/);
    assert.equal((body.match(/```/g) ?? []).length, 2);
  });
});

describe("suiteStatusDescription — the stage-suite commit status (#4222)", () => {
  const report = (...tests) => ({
    suites: [{ specs: tests.map((status) => ({ tests: [{ projectName: "p", status }] })) }],
  });

  it("an all-green run keeps today's wording, live legs counted in", () => {
    assert.equal(
      suiteStatusDescription({
        suite: report("expected", "expected", "skipped"),
        live: [{ name: "live/academy/default", report: report("expected") }],
      }),
      "3 passed, 0 failed, 1 skipped",
    );
  });

  it("a failing live tier counts as failed and is named", () => {
    assert.equal(
      suiteStatusDescription({
        suite: report("expected", "skipped"),
        live: [
          { name: "live/doctor/room", report: report("expected") },
          { name: "live/academy/default", report: report("expected", "unexpected") },
        ],
      }),
      "3 passed, 1 failed (live/academy/default), 1 skipped",
    );
  });

  it("a missing suite report and a leg that never wrote one still yield a description", () => {
    assert.equal(
      suiteStatusDescription({ suite: undefined, live: [{ name: "live/doctor/room" }] }),
      "suite report missing; live: 0 passed, 0 failed, 0 skipped",
    );
    assert.equal(
      suiteStatusDescription({}),
      "suite report missing; live: 0 passed, 0 failed, 0 skipped",
    );
  });

  it("a missing suite report with green live legs says the report is missing, never a clean count", () => {
    const text = suiteStatusDescription({
      suite: undefined,
      live: [
        { name: "live/academy/default", report: report("expected", "expected") },
        { name: "live/doctor/room", report: report("expected", "skipped") },
      ],
    });
    assert.equal(text, "suite report missing; live: 3 passed, 0 failed, 1 skipped");
  });

  it("a missing suite report with many failing tiers stays within 140 chars", () => {
    const live = Array.from({ length: 12 }, (_, i) => ({
      name: `live/doctor/some-long-tier-name-${i}`,
      report: report("unexpected"),
    }));
    const text = suiteStatusDescription({ suite: undefined, live });
    assert.ok(text.length <= 140, text);
    assert.match(text, /^suite report missing; live: 0 passed, 12 failed \(.* \+\d+ more\), 0 skipped$/);
  });

  it("stays within GitHub's 140-char cap, dropping tier names from the end deterministically", () => {
    const live = Array.from({ length: 12 }, (_, i) => ({
      name: `live/doctor/some-long-tier-name-${i}`,
      report: report("unexpected"),
    }));
    const text = suiteStatusDescription({ suite: report("expected"), live });
    assert.ok(text.length <= 140, text);
    assert.match(
      text,
      /^1 passed, 12 failed \(live\/doctor\/some-long-tier-name-0, .* \+\d+ more\), 0 skipped$/,
    );
    assert.equal(suiteStatusDescription({ suite: report("expected"), live }), text);
  });

  it("reads the suite report and each live leg's report out of the report dir", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ds-4222-status-"));
    try {
      const write = (leg, value) => {
        const legDir = leg ? path.join(dir, leg) : dir;
        mkdirSync(legDir, { recursive: true });
        writeFileSync(path.join(legDir, "results.json"), JSON.stringify(value));
      };
      write(undefined, report("expected", "expected", "skipped"));
      write("live-academy-default", report("unexpected"));
      write("axe-doctor", report("expected"));
      const tiers = [{ name: "live/academy/default" }, { name: "live/doctor/room" }];
      assert.equal(
        suiteStatusDescriptionFromDir(dir, tiers),
        "2 passed, 1 failed (live/academy/default), 1 skipped; verdict file missing",
      );
      assert.equal(
        suiteStatusDescriptionFromDir(path.join(dir, "absent"), tiers),
        "suite report missing; live: 0 passed, 0 failed, 0 skipped; verdict file missing",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("suiteStatusDescription — every red verdict source names itself (#4252)", () => {
  const ENV = { STAGE_BASIC_AUTH_PASS: "s3cret" };
  const report = (...tests) => ({
    suites: [{ specs: tests.map((status) => ({ tests: [{ projectName: "p", status }] })) }],
  });
  const green = report("expected", "expected", "skipped");

  it("an all-green verdict keeps today's wording", () => {
    const verdict = { died: [], exited: [], keyJourneyRows: [], axeBlocking: [] };
    assert.equal(
      suiteStatusDescription({ suite: green, live: [], verdict }),
      "2 passed, 0 failed, 1 skipped",
    );
  });

  it("(a) a live leg that died before writing its report is named", () => {
    assert.equal(
      suiteStatusDescription({
        suite: green,
        live: [{ name: "live/doctor/room" }],
        verdict: { died: ["live/doctor/room"] },
      }),
      "2 passed, 0 failed, 1 skipped; live/doctor/room died",
    );
    assert.equal(
      suiteStatusDescription({ suite: green, verdict: { exited: ["live/admin/staff"] } }),
      "2 passed, 0 failed, 1 skipped; live/admin/staff exited non-zero",
    );
  });

  it("(b) the failed key-journey register rows are named", () => {
    assert.equal(
      suiteStatusDescription({ suite: green, verdict: { keyJourneyRows: ["D8", "A3"] } }),
      "2 passed, 0 failed, 1 skipped; key-journey D8,A3 failed",
    );
  });

  it("(c) a blocking axe leg is named", () => {
    assert.equal(
      suiteStatusDescription({ suite: green, verdict: { axeBlocking: ["axe/academy"] } }),
      "2 passed, 0 failed, 1 skipped; axe/academy blocking",
    );
  });

  it("(d) the count-only fallback says the live tiers failed", () => {
    const live = Array.from({ length: 30 }, (_, i) => ({
      name: `live/doctor/an-extremely-long-tier-name-number-${i}`,
      report: report("unexpected"),
    }));
    const text = suiteStatusDescription({ suite: report("expected"), live });
    assert.ok(text.length <= 140, text);
    assert.match(text, /live tiers failed\)|\+\d+ more\)/);
    const hidden = suiteStatusDescription({
      suite: report("expected"),
      live: [{ name: "x".repeat(140), report: report("unexpected") }],
    });
    assert.equal(hidden, "1 passed, 1 failed (1 live tier failed), 0 skipped");
  });

  it("all sources together stay within 140 chars, truncating deterministically with +N more", () => {
    const verdict = {
      died: Array.from({ length: 6 }, (_, i) => `live/doctor/died-tier-${i}`),
      exited: [],
      keyJourneyRows: ["D1", "D2", "D3", "A1", "A2", "S1"],
      axeBlocking: ["axe/academy", "axe/doctor"],
    };
    const live = [{ name: "live/academy/default", report: report("unexpected") }];
    const text = suiteStatusDescription({ suite: green, live, verdict });
    assert.ok(text.length <= 140, text);
    assert.match(text, /^2 passed, 1 failed \(live\/academy\/default\), 1 skipped; /);
    assert.match(text, /\+\d+ more/);
    assert.equal(suiteStatusDescription({ suite: green, live, verdict }), text);
    const small = suiteStatusDescription({
      suite: green,
      verdict: { died: ["live/doctor/room"], keyJourneyRows: ["D8", "A3"], axeBlocking: ["axe/academy"] },
    });
    assert.equal(
      small,
      "2 passed, 0 failed, 1 skipped; live/doctor/room died; key-journey D8,A3 failed; axe/academy blocking",
    );
  });

  it("statusVerdict folds the runner's leg verdicts into the persisted shape", () => {
    assert.deepEqual(
      statusVerdict({
        legs: [
          { name: "suite", ok: false },
          { name: "axe/academy", ok: false },
          { name: "axe/doctor", ok: true },
          { name: "key journeys", ok: false, failures: ["x", "y"], rows: ["D8", "A3"] },
        ],
        live: [
          { name: "live/doctor/room", state: "fail", died: true, failed: 0 },
          { name: "live/admin/staff", state: "fail", died: false, failed: 0 },
          { name: "live/academy/default", state: "fail", died: false, failed: 2 },
          { name: "live/doctor/register-live", state: "pass", died: false, failed: 0 },
        ],
        suiteFailed: 3,
      }),
      {
        died: ["live/doctor/room"],
        exited: ["live/admin/staff"],
        keyJourneyRows: ["D8", "A3"],
        axeBlocking: ["axe/academy"],
        suiteExited: false,
        providers: [],
        unstable: [],
      },
    );
  });

  it("a suite that exited non-zero with no failed test is named", () => {
    const leg = { name: "suite", ok: false };
    assert.equal(statusVerdict({ legs: [leg], suiteFailed: 0 }).suiteExited, true);
    assert.equal(statusVerdict({ legs: [leg], suiteFailed: 2 }).suiteExited, false);
    assert.equal(statusVerdict({ legs: [{ name: "suite", ok: true }], suiteFailed: 0 }).suiteExited, false);
    assert.equal(
      suiteStatusDescription({ suite: green, verdict: { suiteExited: true } }),
      "2 passed, 0 failed, 1 skipped; suite exited non-zero",
    );
  });

  it("every group keeps its marker within 140 chars: all 14 live tiers, key journeys, axe, missing suite", () => {
    assert.equal(LIVE_TIERS.length, 14);
    const names = LIVE_TIERS.map((t) => t.name);
    const live = names.slice(0, 5).map((name) => ({ name, report: report("unexpected") }));
    const verdict = {
      died: names.slice(5, 9),
      exited: names.slice(9, 14),
      keyJourneyRows: ["D8", "A3"],
      axeBlocking: ["axe/academy"],
      suiteExited: true,
    };
    for (const suite of [undefined, report("expected"), big()]) {
      const text = suiteStatusDescription({ suite, live, verdict });
      assert.ok(text.length <= 140, `${text.length}: ${text}`);
      for (const marker of [/failed \(/, /died/, /; (?!suite)[^;]*exited/, /K(?:J|ey-journey)/i, /axe/, /suite exited/])
        assert.match(text, marker, text);
      if (suite === undefined) assert.match(text, /^suite report missing/);
      assert.equal(suiteStatusDescription({ suite, live, verdict }), text);
      // #4844: two providers down on top of all that still name themselves.
      const providers = ["Kinescope", "RuTube"].map((provider) => ({ provider, repeats: 2, down: true }));
      const outage = suiteStatusDescription({ suite, live, verdict: { ...verdict, providers } });
      assert.ok(outage.length <= 140, `${outage.length}: ${outage}`);
      for (const marker of [/\(5 tiers\)/, /4 died/, /5 exited/, /KJ 2 rows/, /1 axe/, /suite exited/, /Kinescope down x2/, /RuTube down x2/])
        assert.match(outage, marker, outage);
      // #5158: and so do the tests that passed on their second try, 10 of each part.
      const unstable = Array.from({ length: 30 }, () => ({}));
      const all = suiteStatusDescription({ suite, live, verdict: { ...verdict, providers, unstable } });
      assert.ok(all.length <= 140, `${all.length}: ${all}`);
      for (const marker of [/\(5 tiers\)/, /4 died/, /1 axe/, /RuTube down x2/, /; 30 2nd try$/])
        assert.match(all, marker, all);
    }
    function big() {
      return report(...Array(1130).fill("expected"), ...Array(12).fill("unexpected"), ...Array(838).fill("skipped"));
    }
  });

  it("reads the persisted verdict out of the report dir", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ds-4252-status-"));
    try {
      writeFileSync(path.join(dir, "results.json"), JSON.stringify(green));
      writeFileSync(
        path.join(dir, STATUS_VERDICT_FILE),
        JSON.stringify({ died: ["live/doctor/room"], keyJourneyRows: ["D8"], axeBlocking: [] }),
      );
      assert.equal(
        suiteStatusDescriptionFromDir(dir, [{ name: "live/doctor/room" }]),
        "2 passed, 0 failed, 1 skipped; live/doctor/room died; key-journey D8 failed",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the runner writes the verdict next to the suite report, a dead live leg included", async () => {
    const removed = [];
    const { effects, writes } = harness({
      removeReport: (file) => removed.push(file),
      run: (argv) => ({
        status: argv.join(" ") === "pnpm --filter @ds/portal exec bddgen" ? 1 : 0,
      }),
      readReport: (file) => (isLiveReport(file) ? undefined : LIVE_GREEN),
    });
    await runE2eStage(["pr-3168", "--local", "--project", "academy", "--report-dir", "r"], {
      env: ENV,
      effects,
    });
    const written = writes.filter((w) => path.basename(w.file) === STATUS_VERDICT_FILE);
    assert.equal(written.length, 1);
    assert.ok(removed.includes(written[0].file), "a stale verdict is removed before the run");
    assert.ok(JSON.parse(written[0].content).died.includes("live/academy/default"));
  });
});

describe("an outage of the video provider repeats the failed tests of a live leg (#4844, #5178, §6.5)", () => {
  const LEG = "live/doctor/event-page";
  const evidence = (provider) => ({
    type: PROVIDER_FAILURE_ANNOTATION,
    description: JSON.stringify({ provider, step: "s", evidence: ["502 x"] }),
  });
  const leg = (...tests) => ({
    suites: [
      {
        title: "f.spec.ts",
        file: "f.spec.ts",
        specs: tests.map(([status, ...annotations], n) => ({
          title: `t${n}`,
          file: "f.spec.ts",
          tests: [
            {
              projectName: "chromium",
              status,
              expectedStatus: "passed",
              annotations,
              results: [{ status: status === "expected" ? "passed" : "failed" }],
            },
          ],
        })),
      },
    ],
  });
  const PASSED = leg(["expected"]);
  const OUTAGE = leg(["expected"], ["unexpected", evidence("RuTube")]);
  const OURS = leg(["unexpected"]);
  /** `leg` as one serial group: a repeat of one of its tests runs them all. */
  const group = (...tests) =>
    leg(...tests.map(([status, ...more]) => [status, { type: "serial", location: { file: "f", line: 1, column: 1 } }, ...more]));
  const MIXED = leg(["unexpected", evidence("RuTube")], ["unexpected"]);
  const BOTH = leg(["expected"], ["expected"]);

  /** Runs slot `main` with the event-page leg answering `attempts` in order. */
  async function run(attempts) {
    const tier = LIVE_TIERS.find((t) => t.name === LEG);
    let n = -1;
    const kept = [];
    const launched = [];
    const h = harness({
      keepAttempt: (dir, to) =>
        kept.push([path.basename(dir), path.basename(to)]),
      readReport: (file) => (isLiveReport(file) ? attempts[n] : LIVE_GREEN),
      run: (argv) => {
        if (!argv.some((t) => t.startsWith("--config="))) return { status: 0 };
        n += 1;
        launched.push(argv.some((t) => t.includes("second-try")));
        return { status: JSON.stringify(attempts[n] ?? "unexpected").includes("unexpected") ? 1 : 0 };
      },
    });
    const code = await runE2eStage(["main", "--no-axe"], {
      env: { STAGE_BASIC_AUTH_PASS: "s3cret" },
      effects: h.effects,
      liveTiers: [tier],
    });
    const verdict = JSON.parse(
      h.writes.find((w) => path.basename(w.file) === STATUS_VERDICT_FILE)
        .content,
    );
    const standing = h.writes.findLast((w) => isLiveReport(w.file) && w.file.endsWith("/results.json"));
    return {
      code,
      launches: n + 1,
      secondTries: launched.map((on, i) => (on ? i + 1 : 0)).filter(Boolean),
      kept,
      out: h.lines.join("\n"),
      status: suiteStatusDescription({
        suite: LIVE_GREEN,
        live: [{ name: LEG, report: standing ? JSON.parse(standing.content) : attempts[n] }],
        verdict,
      }),
    };
  }

  it("repeats the failed test, keeps the replaced report, and a green result still names the provider", async () => {
    const r = await run([OUTAGE, BOTH]);
    assert.equal(r.code, 0);
    assert.equal(r.launches, 2);
    assert.deepEqual(r.kept, [
      ["live-doctor-event-page", "live-doctor-event-page-attempt-1"],
    ]);
    assert.match(r.out, /PASS — ran 2 passed .* RuTube outage: 1 repeat/);
    assert.equal(
      r.status,
      "3 passed, 0 failed, 0 skipped; RuTube outage: 1 repeat",
    );
  });

  it("stops after two repeats: red, and the status says the provider is still down", async () => {
    const r = await run([OUTAGE, OUTAGE, OUTAGE, PASSED]);
    assert.equal(r.code, 1);
    assert.equal(r.launches, 3);
    assert.match(r.out, /verdict:\s+FAIL/);
    assert.match(r.status, /; RuTube still down: 2 repeats$/);
  });

  it("5158: a failure without the evidence gets the one second try instead, also beside an outage and on a repeat", async () => {
    for (const [attempts, code, secondTries] of [
      [[OURS, PASSED], 0, [2]],
      [[OURS, OURS, PASSED], 1, [2]],
      [[MIXED, BOTH], 0, [2]],
      // The one second try of a failure of ours is not repeated over an outage.
      [[OURS, leg(["unexpected", evidence("RuTube")]), PASSED], 1, [2]],
      // A test of the same group that passed first and fails on the repeat, for a reason of ours.
      [[group(["expected"], ["unexpected", evidence("RuTube")]), group(["unexpected"], ["expected"]), group(["expected"], ["expected"])], 0, [3]],
    ]) {
      const r = await run(attempts);
      assert.equal(r.code, code, r.out);
      assert.deepEqual(r.secondTries, secondTries);
      assert.equal(r.launches, secondTries[0]);
      assert.equal(r.kept.length, r.launches - 1, "every replaced attempt is kept");
    }
  });

  it("5158: a test repeated over an outage gets no second try, whatever it fails on afterwards", async () => {
    // The same test each time: two failures and a pass are still two failures.
    const plain = leg(["expected"], ["unexpected"]);
    for (const attempts of [[OUTAGE, plain, BOTH], [OUTAGE, OUTAGE, plain, BOTH]]) {
      const r = await run(attempts);
      assert.equal(r.code, 1, r.out);
      assert.deepEqual([r.launches, r.secondTries], [attempts.length - 1, []]);
    }
    const down = await run([OUTAGE, OUTAGE, OUTAGE, BOTH]);
    assert.deepEqual([down.launches, down.secondTries], [3, []]);
    const beside = await run([OUTAGE, leg(["unexpected"], ["unexpected", evidence("RuTube")]), BOTH]);
    assert.equal(beside.code, 1);
    assert.deepEqual([beside.launches, beside.secondTries], [2, []]);
  });

  it("5178: an outage in a test the report does not name in full is red at once: nothing can prove its repeat", async () => {
    const unnamed = leg(["expected"], ["unexpected", evidence("RuTube")]);
    delete unnamed.suites[0].specs[1].tests[0].projectName;
    const r = await run([unnamed, BOTH]);
    assert.deepEqual([r.code, r.launches], [1, 1], r.out);
    assert.match(r.out, /outage of RuTube — no repeat: its failed tests cannot be chosen/);
  });

  it("a leg that died, and an error outside the tests, are red at once", async () => {
    for (const first of [undefined, { ...OUTAGE, errors: [{}] }]) {
      const r = await run([first, PASSED]);
      assert.equal(r.code, 1);
      assert.equal(r.launches, 1);
      assert.doesNotMatch(r.status, /RuTube/);
    }
  });

  it("takes only a well-formed annotation of a known provider as evidence", () => {
    const outage = (annotation) =>
      providerOutage(leg(["unexpected", annotation]));
    assert.deepEqual(outage(evidence("Kinescope")), ["Kinescope"]);
    assert.equal(outage(evidence("Mailpit")), null);
    assert.equal(
      outage({ type: PROVIDER_FAILURE_ANNOTATION, description: "{" }),
      null,
    );
    assert.equal(outage({ type: "note", description: "RuTube" }), null);
  });

  it("the PR comment's tally counts the last attempt only", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ds-4844-tally-"));
    try {
      for (const [name, report] of [
        ["live-doctor-event-page", PASSED],
        ["live-doctor-event-page-attempt-1", OUTAGE],
      ]) {
        mkdirSync(path.join(dir, name));
        writeFileSync(path.join(dir, name, "results.json"), JSON.stringify(report));
      }
      const { passed, failed, failing } = reportDirTally(dir);
      assert.deepEqual({ passed, failed, failing }, { passed: 1, failed: 0, failing: [] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // The recorder is TypeScript in @ds/e2e, the reader is this runner: one real
  // Playwright run holds the two to the same annotation.
  it("reads what the real recorder writes into Playwright's JSON report", () => {
    const e2e = fileURLToPath(new URL("../../packages/e2e/", import.meta.url));
    mkdirSync(path.join(e2e, "test-results"), { recursive: true });
    const temp = mkdtempSync(path.join(e2e, "test-results", "ds-4844-"));
    try {
      writeFileSync(
        path.join(temp, "playwright.config.ts"),
        'export default { testDir: ".", workers: 1, retries: 0, outputDir: "./out", reporter: "json" };',
      );
      writeFileSync(
        path.join(temp, "probe.spec.ts"),
        `
        import { EventEmitter } from "node:events";
        import { test } from "@playwright/test";
        import { watchOwnSite, watchProvider } from "../../lib/provider-evidence";
        for (const [status, own] of [[502, 200], [404, 200], [503, 500]]) test("answer " + status, async () => {
          const page = Object.assign(new EventEmitter(), { exposeFunction: async () => {} });
          const site = watchOwnSite("https://doctor.example.org");
          const context = new EventEmitter();
          site.watch(context as never);
          // Our own answer comes first, long before the playback step.
          context.emit("response", {
            url: () => "https://doctor.example.org/v1/me",
            status: () => own,
            request: () => ({ method: () => "GET", resourceType: () => "fetch" }),
          });
          const rutube = await watchProvider(page as never, "RuTube", site);
          rutube.reset();
          page.emit("response", { url: () => "https://rutube.ru/api/play/options/1/", status: () => status });
          await rutube.step("plays", async () => { throw new Error("no video"); });
        });
      `,
      );
      const require = createRequire(path.join(e2e, "package.json"));
      const reportOf = (title) => {
        const file = path.join(temp, "results.json");
        rmSync(file, { force: true });
        const r = spawnSync(
          process.execPath,
          [
            require.resolve("@playwright/test/cli"),
            "test",
            "--config",
            path.join(temp, "playwright.config.ts"),
            "--grep",
            title,
          ],
          {
            cwd: e2e,
            encoding: "utf8",
            env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: file },
          },
        );
        assert.equal(r.status, 1, r.stdout + r.stderr);
        return JSON.parse(readFileSync(file, "utf8"));
      };
      assert.deepEqual(providerOutage(reportOf("answer 502")), ["RuTube"]);
      assert.equal(providerOutage(reportOf("answer 404")), null);
      assert.equal(providerOutage(reportOf("answer 503")), null);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});

describe("4250: every stage-suite attempt keeps its own report dir on the box", () => {
  const SHA_A = "0123456789abcdef0123456789abcdef01234567";

  it("two attempts of one run on one SHA land in two distinct dirs", () => {
    const first = boxReportDir(SHA_A, reportAttemptKey({ runAttempt: "1", runId: "19876543210" }));
    const rerun = boxReportDir(SHA_A, reportAttemptKey({ runAttempt: "2", runId: "19876543210" }));
    assert.equal(first, `${BOX_REPORTS_ROOT}/${SHA_A}/attempt-1-run-19876543210/`);
    assert.equal(rerun, `${BOX_REPORTS_ROOT}/${SHA_A}/attempt-2-run-19876543210/`);
    assert.notEqual(first, rerun);
  });

  it("a new run on the same SHA is a distinct dir too", () => {
    assert.notEqual(
      reportAttemptKey({ runAttempt: 1, runId: 100 }),
      reportAttemptKey({ runAttempt: 1, runId: 101 }),
    );
  });

  it("refuses a missing or non-numeric run attempt or id, so no dir is shared by accident", () => {
    for (const bad of [
      { runAttempt: undefined, runId: "1" },
      { runAttempt: "1", runId: "" },
      { runAttempt: "0", runId: "1" },
      { runAttempt: "1", runId: "1;id" },
      { runAttempt: "1/..", runId: "1" },
    ]) {
      assert.throws(() => reportAttemptKey(bad), /positive integers/, JSON.stringify(bad));
    }
    assert.throws(() => boxReportDir("main", "attempt-1-run-1"), /bad sha/);
    assert.throws(() => boxReportDir(SHA_A, "latest"), /bad report attempt key/);
  });

  it("the key fits the forced command's word charset", () => {
    const key = reportAttemptKey({ runAttempt: 3, runId: 42 });
    assert.match(`upload-report ${SHA_A} ${key}`, /^[a-z0-9-]+( [a-z0-9-]+)*$/);
    assert.ok(REPORT_ATTEMPT_RE.test(key));
  });

  it("the reader resolves the latest attempt: highest run, then highest attempt", () => {
    assert.equal(
      latestReportAttempt(["attempt-1-run-100", "attempt-2-run-100", "attempt-10-run-100"]),
      "attempt-10-run-100",
      "numeric, not lexical",
    );
    assert.equal(latestReportAttempt(["attempt-3-run-100", "attempt-1-run-101"]), "attempt-1-run-101");
    // 5178: a run in parts; its parts share the prefix.
    assert.equal(
      latestReportAttempt(["attempt-1-run-101-staff", "attempt-1-run-101-doors", "attempt-9-run-100"]),
      "attempt-1-run-101-doors",
    );
    assert.equal(
      latestReportAttempt(["results.json", "attempt-1-run-9", "index.html"]),
      "attempt-1-run-9",
      "a pre-4250 flat report's files are not attempts",
    );
    assert.equal(latestReportAttempt(["results.json"]), null);
    assert.equal(latestReportAttempt([]), null);
  });
});

describe("the hold on slot main (#4259)", () => {
  const ENV = { STAGE_BASIC_AUTH_PASS: "s3cret" };
  const NOW = Date.parse("2026-09-14T10:11:12Z");
  const OTHER = operatorHolder({ user: "agent", host: "ws-2", pid: 7 });
  const tracked = (overrides) => {
    const events = [];
    const h = harness({
      takeSlotHold: async (record) => (events.push(["write", record.holder]), "taken"),
      clearSlotHold: async (record) => events.push(["clear", record.holder]),
      ...overrides,
    });
    return { ...h, events };
  };

  it("applies to a workstation run of main only — not the Actions suite job, not a PR slot", () => {
    assert.equal(slotHoldApplies("main", {}), true);
    assert.equal(slotHoldApplies("main", { GITHUB_ACTIONS: "true" }), false);
    assert.equal(slotHoldApplies("pr-12", {}), false);
  });

  it("held by another operator: refuses with exit 2 naming the holder, drives nothing, takes no hold", async () => {
    const { calls, lines, effects, events } = tracked({
      readSlotHold: async () => JSON.stringify(holdRecord({ holder: OTHER, now: NOW - 60_000 })),
    });
    const code = await runE2eStage(["main"], { env: ENV, effects });
    assert.equal(code, 3);
    assert.equal(calls.length, 0);
    assert.deepEqual(events, []);
    assert.match(lines.join("\n"), /e2e:stage refuses: slot main is held by operator agent@ws-2 e2e:stage main \(pid 7\) since 2026-09-14T10:10:12.000Z/);
  });

  it("held by the live stage part of a Main candidate run: refuses naming the run and drops its own hold", async () => {
    const { calls, lines, effects, events } = tracked({
      stageMainRuns: () => [{
        databaseId: 44500619750, status: "in_progress",
        createdAt: "2026-09-14T09:10:00Z", displayTitle: "Main candidate 44fc3bddf",
        url: "https://github.com/o/r/actions/runs/44500619750",
        jobs: [{ name: "stage / converge", status: "in_progress", conclusion: "", startedAt: "2026-09-14T09:54:00Z" }],
      }],
    });
    const code = await runE2eStage(["main"], { env: ENV, effects });
    assert.equal(code, 3);
    assert.equal(calls.length, 0);
    assert.deepEqual(events.map(([e]) => e), ["write", "clear"]);
    assert.match(lines.join("\n"), /held by Actions run 44500619750 \(Main candidate 44fc3bddf, in_progress\).* since 2026-09-14T09:54:00.000Z/);
  });

  it("free: takes the hold, runs the suite under it, drops it at the end", async () => {
    const order = [];
    const { effects } = harness({
      takeSlotHold: async () => (order.push("write"), "taken"),
      clearSlotHold: async () => order.push("clear"),
      run: () => (order.push("run"), { status: 0 }),
    });
    await runE2eStage(["main"], { env: ENV, effects });
    assert.equal(order[0], "write");
    assert.equal(order.at(-1), "clear");
    assert.ok(order.includes("run"));
  });

  it("S1: two operators inside one round-trip — the loser of the take refuses (3) naming the winner", async () => {
    const winner = JSON.stringify(holdRecord({ holder: OTHER, now: NOW }));
    const { calls, lines, effects, events } = tracked({
      takeSlotHold: async () => `held\n${winner}`,
    });
    assert.equal(await runE2eStage(["main"], { env: ENV, effects }), 3);
    assert.equal(calls.length, 0);
    assert.deepEqual(events, [], "the loser clears nothing — the hold is the winner's");
    assert.match(lines.join("\n"), /held by operator agent@ws-2 e2e:stage main \(pid 7\)/);
  });

  it("stale: reclaims a crashed holder's hold past its bound as its own step and proceeds", async () => {
    const staleText = JSON.stringify(holdRecord({ holder: OTHER, now: NOW - 3 * 60 * 60 * 1000 }));
    const reclaimed = [];
    const { calls, lines, effects } = harness({
      readSlotHold: async () => staleText,
      takeSlotHold: async () => assert.fail("a stale hold is reclaimed, not taken over"),
      reclaimSlotHold: async (text) => (reclaimed.push(text), "taken"),
    });
    await runE2eStage(["main"], { env: ENV, effects });
    assert.deepEqual(reclaimed, [staleText]);
    await runE2eStage(["main"], { env: ENV, effects });
    assert.ok(calls.length > 0);
    assert.match(lines.join("\n"), /reclaims slot main: the hold of operator agent@ws-2 .* went stale/);
  });

  it("an unreadable box or Actions state refuses rather than guessing", async () => {
    const box = harness({ readSlotHold: async () => { throw new Error("ssh exited 255"); } });
    assert.equal(await runE2eStage(["main"], { env: ENV, effects: box.effects }), 3);
    assert.match(box.lines.join("\n"), /cannot be read on the box \(ssh exited 255\)/);
    const gh = tracked({ stageMainRuns: () => undefined });
    assert.equal(await runE2eStage(["main"], { env: ENV, effects: gh.effects }), 3);
    assert.deepEqual(gh.events.map(([e]) => e), ["write", "clear"]);
  });

  it("drops the hold even when the run throws", async () => {
    const events = [];
    const effects = {
      ...FREE_SLOT_HOLD,
      now: () => new Date(NOW),
      log: () => {},
      clearSlotHold: async () => events.push("clear"),
    };
    await assert.rejects(withSlotHold(effects, async () => { throw new Error("boom"); }), /boom/);
    assert.deepEqual(events, ["clear"]);
  });
});
