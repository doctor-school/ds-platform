import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { AXE_LEG_CONFIGS, LIVE_TIERS } from "./live-tiers.mjs";
import { GOLDEN_IDP_ACCOUNTS, stageStaffFor } from "./idp.mjs";
import { KEY_JOURNEYS_PATH, keyJourneyTests, parseE2eArgs, runE2eStage } from "./e2e-stage.mjs";
import {
  decodePartResult,
  encodePartResult,
  legSelection,
  PART_RESULT_MAX,
  PART_NAMES,
  selects,
  slimReport,
  SPLIT_LEGS,
  staffFiles,
  SUITE_PARTS,
  WHOLE_LEGS,
} from "./suite-parts.mjs";
import { mergeParts, partsFromEnv } from "./suite-verdict.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LEGS = ["suite", "axe/academy", "axe/doctor", ...LIVE_TIERS.map((tier) => tier.name)];
const SHA = "a".repeat(40);

describe("5178: the parts together are the whole suite", () => {
  it("every leg is in the split, and the split names no other", () => {
    assert.deepEqual([...Object.keys(WHOLE_LEGS), ...Object.keys(SPLIT_LEGS)].sort(), [...LEGS].sort());
    assert.ok(Object.values(AXE_LEG_CONFIGS).every((leg) => LEGS.includes(leg)));
  });

  it("a whole leg runs in one part; a leg named nowhere stops every part", () => {
    for (const leg of Object.keys(WHOLE_LEGS))
      assert.equal(PART_NAMES.filter((part) => legSelection(part, leg)).length, 1, leg);
    for (const part of PART_NAMES)
      assert.throws(() => legSelection(part, "live/doctor/brand-new"), /belongs to no part/);
    assert.deepEqual(legSelection(undefined, "live/doctor/brand-new"), { all: true });
  });

  it("any file of a split leg, a new one included, runs in exactly one part", () => {
    for (const [leg, { rest, files }] of Object.entries(SPLIT_LEGS)) {
      const named = Object.values(files).flat();
      assert.ok(named.length > 0, leg);
      assert.equal(new Set(named).size, named.length, `${leg}: a file is in two parts`);
      for (const file of [...named, "e2e/added-tomorrow.spec.ts"]) {
        const owners = PART_NAMES.filter((part) => selects(legSelection(part, leg), file));
        assert.equal(owners.length, 1, `${leg} ${file}: ${owners}`);
      }
      assert.ok(selects(legSelection(rest, leg), "e2e/added-tomorrow.spec.ts"));
    }
  });

  it("every named file exists: a renamed one would move to the rest without a word", () => {
    const dirs = {
      suite: "packages/e2e",
      ...Object.fromEntries(LIVE_TIERS.map((tier) => [tier.name, tier.app])),
    };
    for (const [leg, { files }] of Object.entries(SPLIT_LEGS))
      for (const file of Object.values(files).flat()) {
        // Generated from `<dir>/<name>.feature`, which is what the tree holds.
        const generated = /^\.features-gen\/(?:(?:academy|doctor|login)\/)?(.+)\.spec\.js$/.exec(file);
        const source = !generated
          ? path.join(dirs[leg], file)
          : leg === "suite"
            ? path.join("apps/docs/content/specs/features", generated[1])
            : path.join(dirs[leg], generated[1]);
        assert.doesNotThrow(() => readFileSync(path.join(ROOT, source)), `${leg}: ${file}`);
      }
  });

  it("every named file is a spec that defines its tests itself: the tests of a helper cannot move", () => {
    const dirs = {
      suite: "packages/e2e",
      ...Object.fromEntries(LIVE_TIERS.map((tier) => [tier.name, tier.app])),
    };
    for (const [leg, { files }] of Object.entries(SPLIT_LEGS))
      for (const file of Object.values(files).flat().filter((f) => !f.startsWith(".features-gen/"))) {
        assert.match(file, /^(?!\.\.).+\.spec\.ts$/, `${leg}: ${file}`);
        assert.match(readFileSync(path.join(ROOT, dirs[leg], file), "utf8"), /^\s*test\(/m, `${leg}: ${file}`);
      }
  });

  it("the whole sign-in host is in `doors`, every walk in `courses`", () => {
    for (const [dir, part] of [["sign-in-host", "doors"], ["derived", "courses"]])
      for (const file of readdirSync(path.join(ROOT, "packages/e2e", dir)).filter((f) => f.endsWith(".spec.ts")))
        assert.ok(selects(legSelection(part, "suite"), `${dir}/${file}`), file);
  });

  it("only `doors` types a wrong password: the api counts them per IP address", () => {
    const features = path.join(ROOT, "apps/docs/content/specs/features");
    const steps = path.join(ROOT, "packages/e2e/steps");
    // The steps that take the lock of one outstanding failure, as patterns.
    const gated = readdirSync(steps)
      .filter((f) => f.endsWith(".ts"))
      .map((f) => readFileSync(path.join(steps, f), "utf8"))
      .filter((text) => text.includes("login-failure-gate"))
      .flatMap((text) => [...text.matchAll(/\b(?:Given|When|Then)\(\s*(["'`])((?:(?!\1).)+)\1/gs)].map((m) => m[2]));
    assert.ok(gated.length > 10, `${gated.length} steps`);
    let found = 0;
    for (const dir of readdirSync(features)) {
      const number = dir.slice(0, 3);
      let text;
      try {
        text = readFileSync(path.join(features, dir, `${number}-scenarios.feature`), "utf8");
      } catch {
        continue;
      }
      if (!gated.some((step) => text.includes(step))) continue;
      found += 1;
      for (const host of ["login", "academy", "doctor"]) {
        const file = `.features-gen/${host}/${dir}/${number}-scenarios.feature.spec.js`;
        assert.ok(selects(legSelection("doors", "suite"), file), file);
      }
    }
    assert.ok(found > 0);
  });

  it("every cited key journey has a part", () => {
    for (const { leg, file } of keyJourneyTests(JSON.parse(readFileSync(KEY_JOURNEYS_PATH, "utf8"))))
      assert.ok(PART_NAMES.some((part) => legSelection(part, leg)), `${leg} ${file}`);
  });
});

describe("5178: two parts never share what a leg needs alone", () => {
  it("each part that signs staff in has accounts of its own, and every staff spec is in such a part (#5118)", () => {
    const signing = SUITE_PARTS.filter((part) => part.staff);
    for (const slot of ["main", "pr-7"]) {
      const accounts = signing.flatMap(({ staff }) => Object.values(staff).map((key) => stageStaffFor(slot)[key]));
      assert.ok(accounts.every(Boolean), slot);
      for (const field of ["username", "passwordEnvVar", "totpEnvVar"])
        assert.equal(new Set(accounts.map((a) => a[field])).size, accounts.length, `${slot} ${field}`);
    }
    for (const tier of LIVE_TIERS) {
      // The admin legs sign the committee member in too.
      if (tier.host === "admin")
        assert.ok(SUITE_PARTS.find(({ name }) => name === WHOLE_LEGS[tier.name]).staff?.committee, tier.name);
      for (const file of staffFiles(tier))
        assert.equal(signing.filter(({ name }) => selects(legSelection(name, tier.name), file)).length, 1, `${tier.name} ${file}`);
      if (tier.staffAdmin) assert.ok(staffFiles(tier).length > 0, tier.name);
    }
  });

  it("what publishes an event or an expert runs in `staff`, beside no reader of a listing", () => {
    const publishes =
      /\b(authorJourneyEvent|replaceJourneyEvent|createPublishedEvent|createDraftEvent|openEventLive)\b|\/(experts|events|projects|directions|schools)\/\$\{[^}]+\}\/(publish|open)\b/;
    const found = [];
    for (const tier of LIVE_TIERS.filter((t) => t.staffAdmin || t.host === "admin")) {
      const files = tier.host === "admin" ? (tier.include ?? []) : staffFiles(tier);
      for (const file of files) {
        if (!publishes.test(readFileSync(path.join(ROOT, tier.app, file), "utf8"))) continue;
        found.push(file);
        assert.ok(selects(legSelection("staff", tier.name), file), file);
      }
    }
    for (const file of ["e2e/learning-required-events-live.spec.ts", "e2e/learning-series-live.spec.ts"])
      assert.ok(found.includes(file), `${file} is no longer seen as one that publishes`);
  });

  it("a staff spec nobody has judged stays in `staff`, and no part names one that is gone", () => {
    const { files } = SPLIT_LEGS["live/doctor/learning"];
    const known = staffFiles(LIVE_TIERS.find((tier) => tier.name === "live/doctor/learning"));
    assert.deepEqual([...files.staff, ...files.courses].sort(), [...known].sort());
  });

  it("the golden accounts of the parts do not overlap and exist in the pool", () => {
    const own = SUITE_PARTS.flatMap(({ accounts, size }) =>
      Array.from({ length: size }, (_, n) => accounts + n),
    );
    assert.equal(new Set(own).size, own.length);
    const pool = GOLDEN_IDP_ACCOUNTS.filter((a) => /^doctorVerified(W\d+)?$/.test(a.key));
    assert.ok(Math.max(...own) < pool.length, `${Math.max(...own)} of ${pool.length}`);
    const ids = readFileSync(path.join(ROOT, "packages/db/src/seed/golden/ids.ts"), "utf8");
    assert.equal(Number(/GOLDEN_WORKER_POOL_SIZE = (\d+);/.exec(ids)[1]), pool.length);
    // `playwright.config.ts` of the main suite refuses more workers than accounts are left.
    for (const { name, accounts } of SUITE_PARTS) assert.ok(accounts + 4 <= pool.length, name);
  });
});

// --- the runner ---------------------------------------------------------------

const GREEN = (projectName, title, status = "expected") => ({
  suites: [
    {
      title: "f.spec.ts",
      file: "f.spec.ts",
      specs: [
        {
          title,
          file: "f.spec.ts",
          tests: [
            {
              projectName,
              status,
              expectedStatus: "passed",
              results: [{ status: status === "expected" ? "passed" : "failed", error: { message: "secret" } }],
            },
          ],
        },
      ],
    },
  ],
});
const ENV = {
  CI: "1",
  STAGE_BASE_DOMAIN: "stage.example.test",
  E2E_HTTP_USER: "u",
  E2E_HTTP_PASS: "p",
  E2E_CAPTCHA_TEST_TOKEN: "t",
  DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED: "pw",
  DS_STAGE_AGENT_ADMIN_PASSWORD: "apw",
  DS_STAGE_AGENT_ADMIN_TOTP_SECRET: "totp",
  DS_STAGE_AGENT_COMMITTEE_PASSWORD: "cpw",
  DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET: "ctotp",
  DS_STAGE_AGENT_COURSES_PASSWORD: "kpw",
  DS_STAGE_AGENT_COURSES_TOTP_SECRET: "ktotp",
  GITHUB_ACTIONS: "true",
};
const runSlotPart = (extra) => runPart("doors", extra, ["pr-7", "--local"]);
async function runPart(part, extra = [], target = ["main", "--expect-sha", SHA], env = ENV) {
  const calls = [];
  const files = new Map();
  const code = await runE2eStage(
    [...target, "--report-dir", "/tmp/r", ...(part ? ["--part", part, "--part-result", "/tmp/r.json"] : []), ...extra],
    {
      env,
      effects: {
        readKeyJourneys: () => [],
        boxObservingTests: () => [],
        removeReport: () => {},
        fetchHealth: async () => ({ status: 200, body: JSON.stringify({ version: SHA }) }),
        watchStage: () => ({ signal: new AbortController().signal, stop: () => {} }),
        run: (argv, { env }) => {
          calls.push({ argv, env });
          return { status: 0 };
        },
        readReport: () => GREEN("x", "t"),
        writeFile: (file, text) => files.set(file, text),
        issueState: () => "CLOSED",
        log: () => {},
        now: () => new Date(0),
      },
    },
  );
  return { code, calls, files, tests: calls.filter(({ argv }) => !argv.includes("bddgen")) };
}
const flagOf = (argv, flag) => argv.find((a) => a.startsWith(`${flag}=`))?.slice(flag.length + 1);

describe("5178: e2e-stage --part", () => {
  it("the parts together start every command of the whole run", async () => {
    const name = ({ argv }) =>
      argv.includes("test:e2e") ? "suite" : `${argv[2]} ${argv.find((a) => a.startsWith("--config=")) ?? "axe"}`;
    const whole = new Set((await runPart()).tests.map(name));
    const parts = await Promise.all(PART_NAMES.map((part) => runPart(part)));
    assert.deepEqual(new Set(parts.flatMap(({ tests }) => tests.map(name))), whole);
  });

  it("hands Playwright a list in one part and the inverse of all lists in the other", async () => {
    const lists = {};
    for (const part of PART_NAMES) {
      const { tests, files } = await runPart(part);
      const { argv } = tests.find(({ argv }) => argv.includes("test:e2e"));
      const flag = SPLIT_LEGS.suite.rest === part ? "--test-list-invert" : "--test-list";
      lists[part] = files.get(flagOf(argv, flag)).trim().split("\n");
    }
    const { staff, ...named } = lists;
    assert.deepEqual([...staff].sort(), Object.values(named).flat().sort());
  });

  it("a share of the main suite that selects no test is red; only a filter may leave it empty", async () => {
    const suiteOf = async (extra) =>
      (await runPart("doors", extra)).tests.find(({ argv }) => argv.includes("test:e2e")).argv;
    assert.ok(!(await suiteOf([])).includes("--pass-with-no-tests"));
    const { calls } = await runSlotPart(["--grep", "x"]);
    assert.ok(calls.find(({ argv }) => argv.includes("test:e2e")).argv.includes("--pass-with-no-tests"));
  });

  it("each part signs in as its own accounts, and only one that signs staff in sees staff credentials", async () => {
    const seen = new Set();
    for (const { name, accounts, size, staff } of SUITE_PARTS) {
      const { calls } = await runPart(name);
      for (const { env } of calls) {
        assert.equal(env.E2E_GOLDEN_ACCOUNT_OFFSET, String(accounts));
        assert.equal(env.E2E_GOLDEN_ACCOUNT_COUNT, String(size));
        if (!staff) assert.ok(!Object.keys(env).some((key) => key.startsWith("DS_STAGE_AGENT_")), name);
        for (const key of ["E2E_DOCTOR_EMAIL", "E2E_DOCTOR2_EMAIL"])
          if (env[key]) seen.add(`${env[key]} ${name}`);
      }
      assert.equal(calls.some(({ env }) => env.DS_STAGE_AGENT_ADMIN_PASSWORD), Boolean(staff), name);
    }
    const emails = [...seen].map((s) => s.split(" ")[0]);
    assert.equal(new Set(emails).size, emails.length, [...seen].join("\n"));
  });

  it("`courses` signs in as its own admin with its own values, under the names the specs read", async () => {
    for (const [target, email] of [
      [["main", "--expect-sha", SHA], "golden.admin.agent.courses@example.test"],
      [["pr-7", "--local"], "golden.admin.agent.courses.pr@example.test"],
    ]) {
      const { tests } = await runPart("courses", [], target);
      const staff = tests.filter(({ env }) => env.E2E_STAGE_ADMIN_EMAIL);
      assert.equal(staff.length, 1);
      const [{ env }] = staff;
      assert.equal(env.E2E_STAGE_ADMIN_EMAIL, email);
      assert.equal(env.DS_STAGE_AGENT_ADMIN_PASSWORD, "kpw");
      assert.equal(env.DS_STAGE_AGENT_ADMIN_TOTP_SECRET, "ktotp");
      assert.equal(env.E2E_STAGE_COMMITTEE_EMAIL, undefined);
      assert.ok(!Object.keys(env).some((key) => /_(COMMITTEE|COURSES)_/.test(key)));
    }
  });

  it("a part whose staff account has no values refuses by name: never the values of another account", async () => {
    for (const [part, name] of [["courses", "DS_STAGE_AGENT_COURSES_PASSWORD"], ["staff", "DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET"]]) {
      const { code, calls, files } = await runPart(part, [], undefined, { ...ENV, [name]: "" });
      assert.equal(code, 2);
      assert.equal(calls.length, 0);
      const { refusal, unreachable } = JSON.parse(files.get("/tmp/r.json"));
      assert.match(refusal, new RegExp(`part ${part} signs staff in, and ${name} is empty`));
      assert.equal(unreachable, undefined, "another machine would not help");
      // Nothing of it is needed without the live legs, or by another part.
      const pr = ["pr-7", "--local"];
      assert.equal((await runPart(part, ["--no-live"], pr, { ...ENV, [name]: "" })).code, 0);
      assert.equal((await runPart("doors", [], pr, { ...ENV, [name]: "" })).code, 0);
    }
  });

  it("a spec of another part is not reported as «not run»", async () => {
    const { files } = await runPart("model");
    const learning = JSON.parse(files.get("/tmp/r.json")).live.find((l) => l.name === "live/doctor/learning");
    assert.doesNotMatch(learning.detail, /learning-series-live/);
    assert.match(learning.detail, /learning-path-volume-live/);
  });

  it("a part gives no verdict of its own: it needs the file the verdict is made from", () => {
    assert.throws(() => parseE2eArgs(["main", "--part", "staff"]), /go together/);
    assert.throws(() => parseE2eArgs(["main", "--part", "x", "--part-result", "f"]), /unusable --part/);
    assert.throws(() => parseE2eArgs(["pr-7", "--part", "staff", "--part-result", "f"]), /--local/);
  });

  it("a slot that serves another commit is a refusal the verdict can name", async () => {
    const files = new Map();
    const code = await runE2eStage(["main", "--expect-sha", SHA, "--part", "doors", "--part-result", "f"], {
      env: ENV,
      effects: {
        fetchHealth: async () => ({ status: 200, body: JSON.stringify({ version: "b".repeat(40) }) }),
        log: () => {},
        now: () => new Date(0),
        writeFile: (file, text) => files.set(file, text),
      },
    });
    assert.equal(code, 2);
    assert.match(JSON.parse(files.get("f")).refusal, /refuses the release check/);
  });
});

// --- the verdict ----------------------------------------------------------------

const part = (name, over = {}) => ({
  result: "success",
  data: {
    part: name,
    slot: "main",
    sha: SHA,
    healthUrl: "https://api",
    axeNote: "axe leg: on",
    legs: [{ name: "suite", ok: true }],
    live: [],
    verdict: { died: [], exited: [], axeBlocking: [], suiteExited: false, providers: [] },
    reports: { suite: slimReport(GREEN("academy", `of ${name}`)) },
    ...over,
  },
});
const all = (over = {}) => ({ ...Object.fromEntries(PART_NAMES.map((n) => [n, part(n)])), ...over });
const merge = (over, more = {}) => mergeParts({ parts: all(over), sha: SHA, ...more });
const cite = (title, leg = "suite") => ({
  rows: ["D1"],
  leg,
  file: "f.spec.ts",
  project: "academy",
  title: [title],
});

describe("5178: one verdict over all parts", () => {
  it("is green only when every part ran and passed; the counts are the sum", () => {
    const { ok, description, block, tally } = merge();
    assert.equal(ok, true);
    assert.equal(description, `${PART_NAMES.length} passed, 0 failed, 0 skipped`);
    assert.equal(tally.passed, PART_NAMES.length);
    assert.match(block, /verdict: {5}PASS/);
  });

  for (const [what, broken, why] of [
    ["is missing", undefined, "not run"],
    ["was skipped", { result: "skipped" }, "not run"],
    ["was cancelled", { result: "cancelled" }, "cancelled"],
    ["was cancelled after its tests", { ...part("doors"), result: "cancelled" }, "cancelled"],
    ["left no report", { result: "failure" }, "no report"],
    ["ended green without a report", { result: "success" }, "no report"],
    ["ran no leg", part("doors", { legs: [] }), "no report"],
    ["was refused by the slot", { result: "failure", data: { refusal: "slot serves x" } }, "refused"],
    ["came too late for the golden data", { result: "failure", refused: "golden data too old" }, "golden data too old"],
    ["ran on another commit", part("doors", { sha: "b".repeat(40) }), "another commit"],
    ["passed its tests in a red job", { ...part("doors"), result: "failure" }, "job failure"],
  ])
    it(`a part that ${what} makes the suite red and is named`, () => {
      const { ok, description, block } = merge({ doors: broken });
      assert.equal(ok, false);
      assert.ok(description.includes(`no verdict of part doors (${why})`), description);
      assert.ok(description.length <= 140);
      assert.ok(block.includes(`part doors (${why}) FAIL`), block);
      assert.match(block, /verdict: {5}FAIL/);
    });

  it("with key journeys lost by a missing part, the status still names the part", () => {
    const citations = Array.from({ length: 60 }, (_, i) => ({ ...cite(`t${i}`), rows: [`D${i}`] }));
    const { description } = merge({ staff: { result: "cancelled" } }, { citations });
    assert.match(description, /no verdict of part staff \(cancelled\)$/);
  });

  it("a red leg makes the suite red and is named as before", () => {
    const { ok, description } = merge({
      doors: {
        ...part("doors", {
          live: [{ name: "live/doctor/register-live", ok: false, state: "fail", launched: true, detail: "x" }],
          reports: { "live/doctor/register-live": slimReport(GREEN("chromium", "t", "unexpected")) },
        }),
        result: "failure",
      },
    });
    assert.equal(ok, false);
    assert.equal(description, `${PART_NAMES.length - 1} passed, 1 failed (live/doctor/register-live), 0 skipped`);
  });

  it("6.7: a citation that ran in another part is not missing; one that ran nowhere is", () => {
    const citations = PART_NAMES.map((name) => cite(`of ${name}`));
    assert.equal(merge({}, { citations }).ok, true);
    const lost = merge({}, { citations: [...citations, cite("ran nowhere")] });
    assert.equal(lost.ok, false);
    assert.match(lost.description, /key-journey D1 failed/);
    assert.match(lost.journeyFailures[0], /not run/);
  });

  it("6.7: a citation that ran twice, in two parts, is refused", () => {
    const twice = part("content", { reports: part("doors").data.reports });
    assert.match(merge({ content: twice }, { citations: [cite("of doors")] }).journeyFailures[0], /ambiguous/);
  });

  it("a --grep that selected nothing in any part is red; in one part it is enough", () => {
    const none = (name) => part(name, { reports: { suite: { suites: [] } } });
    const empty = Object.fromEntries(PART_NAMES.filter((n) => n !== "content").map((n) => [n, none(n)]));
    assert.equal(merge(empty, { grep: "x" }).ok, true);
    const nowhere = { ...empty, content: none("content") };
    assert.equal(merge(nowhere, { grep: "x" }).ok, false);
    const project = merge(nowhere, { project: "login" });
    assert.equal(project.ok, false);
    assert.match(project.block, /project login FAIL/);
    assert.equal(merge(empty, { project: "login" }).ok, true);
  });

  it("6.5: a provider outage in one part is named in a green status", () => {
    const providers = [{ provider: "Kinescope", repeats: 1, down: false }];
    const verdict = { ...part("staff").data.verdict, providers };
    assert.match(merge({ staff: part("staff", { verdict }) }).description, /; Kinescope outage: 1 repeat$/);
  });

  it("a part with red live legs, four that lost the stage and two outages fit into GitHub's 140 characters", () => {
    const empty = { died: [], exited: [], axeBlocking: [], suiteExited: false };
    const staff = part("staff", {
      live: ["a", "b"].map((n) => ({ name: `live/admin/${n}`, ok: false, state: "fail", launched: true, detail: "x" })),
      reports: {
        "live/admin/room-polls": slimReport(GREEN("doctor", "t", "unexpected")),
      },
      verdict: {
        ...empty,
        exited: ["live/admin/event-lifecycle", "live/admin/room-polls"],
        suiteExited: true,
        unstable: [{ leg: "suite", title: ["t"] }],
        providers: [{ provider: "Kinescope", repeats: 2, down: true }, { provider: "Kinescope", repeats: 2, down: true }],
      },
    });
    const lost = Object.fromEntries(PART_NAMES.filter((n) => n !== "staff").map((n) => [n, part(n, { lost: true, reports: {} })]));
    const { description } = merge({ staff, ...lost });
    assert.ok(description.length <= 140, `${description.length}: ${description}`);
    assert.match(description, /courses, doors, content, model lost stage/);
  });

  it("hands over names and outcomes only: no error text, small enough for a job's env", () => {
    const text = encodePartResult({ reports: { suite: slimReport(GREEN("a", "t", "unexpected")) } });
    assert.doesNotMatch(JSON.stringify(decodePartResult(text)), /secret/);
    assert.equal(decodePartResult("no gzip"), undefined);
    assert.equal(decodePartResult(undefined), undefined);
  });

  it("a whole suite fits into a job output, and one that does not is refused by name", () => {
    const report = (n, title) => ({ suites: [{ title: "f", file: "f", specs: Array.from({ length: n }, (_, i) => ({ ...GREEN("academy", title(i)).suites[0].specs[0] })) }] });
    // The whole suite, in one part: 1509 tests of the main one and 460 of the live legs.
    const many = report(1969, (i) => `Сценарий ${i * 7919} — врач открывает страницу ${i * 104729}`);
    assert.ok(encodePartResult({ reports: { suite: slimReport(many) } }).length < PART_RESULT_MAX);
    assert.ok(PART_RESULT_MAX < 128 * 1024, "Linux takes no single variable over 128 KiB");
    const noise = report(4000, () => randomBytes(40).toString("hex"));
    assert.throws(
      () => encodePartResult({ part: "doors", reports: { suite: slimReport(noise) } }),
      /the result of part doors is \d+ bytes/,
    );
  });

  describe("5284: a part whose first machine had no path to the stage", () => {
    const report = (name) => encodePartResult(part(name).data);
    const env = (over) => ({
      ...Object.fromEntries(
        PART_NAMES.flatMap((name) => [
          [`PART_${name.toUpperCase()}`, "success"],
          [`REPORT_${name.toUpperCase()}`, report(name)],
          [`PART_${name.toUpperCase()}_AGAIN`, "skipped"],
          [`PART_${name.toUpperCase()}_THIRD`, "skipped"],
        ]),
      ),
      ...over,
    });
    const verdict = (over) => mergeParts({ parts: partsFromEnv(env(over)), sha: SHA });
    const lost = { UNREACHABLE_DOORS: "true", REPORT_DOORS: "" };
    const red = encodePartResult({
      ...part("doors").data,
      legs: [{ name: "suite", ok: false }],
    });

    it("no second machine was needed", () => assert.equal(verdict({}).ok, true));

    it("the second passed: green, on its report", () => {
      const merged = verdict({ ...lost, PART_DOORS_AGAIN: "success", REPORT_DOORS_AGAIN: report("doors") });
      assert.equal(merged.ok, true, merged.description);
      const late = encodePartResult({ part: "doors", refusal: "no answer", unreachable: true });
      assert.equal(
        verdict({ ...lost, REPORT_DOORS: late, PART_DOORS_AGAIN: "success", REPORT_DOORS_AGAIN: report("doors") }).ok,
        true,
      );
    });

    /** The same end, one machine later (#5306). */
    const later = (ends) => ({
      PART_DOORS_AGAIN: "success",
      UNREACHABLE_DOORS_AGAIN: "true",
      ...Object.fromEntries(Object.entries(ends).map(([key, value]) => [key.replace(/_AGAIN$/, "_THIRD"), value])),
    });

    it("5306: the third passed: green, on its report alone", () => {
      const ends = later({ PART_DOORS_AGAIN: "success", REPORT_DOORS_AGAIN: report("doors") });
      assert.equal(verdict({ ...lost, ...ends }).ok, true);
      // A report of a job that handed its work over is not read.
      assert.equal(verdict({ ...lost, ...ends, REPORT_DOORS_AGAIN: red }).ok, true);
      assert.equal(verdict({ ...lost, ...ends, REPORT_DOORS_THIRD: red, REPORT_DOORS_AGAIN: report("doors") }).ok, false);
    });

    it("5306: the third machine had no path either: red, and named", () => {
      const merged = verdict({ ...lost, ...later({ PART_DOORS_AGAIN: "failure", UNREACHABLE_DOORS_AGAIN: "true" }) });
      assert.equal(merged.ok, false);
      assert.match(merged.description, /doors \(stage unreachable from the third machine\)/);
    });

    for (const [label, again, why] of [
      ["failed", { PART_DOORS_AGAIN: "failure", REPORT_DOORS_AGAIN: red }, /./],
      ["was cancelled", { PART_DOORS_AGAIN: "cancelled" }, /doors \(cancelled\)/],
      ["was skipped", { PART_DOORS_AGAIN: "skipped" }, /doors \(not run\)/],
      ["is missing", { PART_DOORS_AGAIN: "" }, /doors \(not run\)/],
      ["ended without a report", { PART_DOORS_AGAIN: "success" }, /doors \(no report\)/],
      ["came too late for the data", { PART_DOORS_AGAIN: "failure", REFUSED_DOORS_AGAIN: "golden data too old" }, /doors \(golden data too old\)/],
      ["ran another commit", { PART_DOORS_AGAIN: "success", REPORT_DOORS_AGAIN: encodePartResult({ ...part("doors").data, sha: "b".repeat(40) }) }, /doors \(another commit\)/],
    ])
      it(`the second, or the third, ${label}: red, and named`, () => {
        for (const ends of [again, later(again)]) {
          const merged = verdict({ ...lost, ...ends });
          assert.equal(merged.ok, false);
          assert.match(merged.description, why);
        }
      });

    it("a green second job never covers a first one that failed, was cancelled or did run", () => {
      const again = { PART_DOORS_AGAIN: "success", REPORT_DOORS_AGAIN: report("doors") };
      for (const first of [
        { PART_DOORS: "failure", REPORT_DOORS: red },
        { PART_DOORS: "cancelled", ...lost },
        { PART_DOORS: "failure", ...lost },
        { PART_DOORS: "success", REPORT_DOORS: "" },
      ]) {
        assert.equal(verdict({ ...first, ...again }).ok, false, JSON.stringify(first));
        // Nor a green third job a second one that did not hand over.
        const second = Object.fromEntries(Object.entries({ REPORT_DOORS: "", ...first }).map(([k, v]) => [`${k}_AGAIN`, v]));
        const green = { PART_DOORS_THIRD: "success", REPORT_DOORS_THIRD: report("doors") };
        assert.equal(verdict({ ...lost, ...second, ...green }).ok, false, JSON.stringify(second));
      }
    });

    it("a first job that lost the path and then failed or was cancelled names one machine's end, not two", () => {
      assert.match(verdict({ ...lost, PART_DOORS: "cancelled" }).description, /doors \(cancelled\)/);
      assert.match(verdict({ ...lost, PART_DOORS: "failure" }).description, /doors \(no report\)/);
    });

    it("no machine reached the stage for any part: one reason", () => {
      const merged = verdict(
        Object.fromEntries(
          PART_NAMES.flatMap((name) => [
            [`UNREACHABLE_${name.toUpperCase()}`, "true"],
            [`REPORT_${name.toUpperCase()}`, ""],
            [`PART_${name.toUpperCase()}_AGAIN`, "success"],
            [`UNREACHABLE_${name.toUpperCase()}_AGAIN`, "true"],
            [`PART_${name.toUpperCase()}_THIRD`, "failure"],
            [`UNREACHABLE_${name.toUpperCase()}_THIRD`, "true"],
          ]),
        ),
      );
      assert.equal(merged.ok, false);
      assert.equal(merged.description, "suite not run: stage unreachable from the third machine");
    });

    it("5306: the status of parts that end for different reasons stays within GitHub's 140 characters", () => {
      const third = (name, over) => ({
        [`REPORT_${name}`]: "", [`UNREACHABLE_${name}`]: "true",
        [`PART_${name}_AGAIN`]: "success", [`UNREACHABLE_${name}_AGAIN`]: "true",
        [`PART_${name}_THIRD`]: "failure", ...over,
      });
      const old = { REFUSED_DOORS_THIRD: "golden data too old" };
      const { description } = verdict({
        ...third("STAFF", { UNREACHABLE_STAFF_THIRD: "true" }), ...third("DOORS", old), ...third("CONTENT", { UNREACHABLE_CONTENT_THIRD: "true" }),
        ...third("COURSES", { UNREACHABLE_COURSES_THIRD: "true" }), ...third("MODEL", { UNREACHABLE_MODEL_THIRD: "true" }),
      });
      assert.equal(description, "suite not run: stage unreachable from the third machine (staff, courses, content, model), golden data too old (doors)");
    });

    it("5306: no mix of ends without a report makes a longer status, on whichever machine they came", () => {
      const ends = [
        { UNREACHABLE: "true" }, { REFUSED: "golden data too old" }, { PART: "skipped" }, { PART: "cancelled" }, {}, { PART: "success" },
        { REPORT: encodePartResult({ refusal: "HTTP 401" }) },
      ];
      const part = (name, end) => ({
        ...Object.fromEntries(["", "_AGAIN"].flatMap((job) => [[`PART_${name}${job}`, "success"], [`UNREACHABLE_${name}${job}`, "true"]])),
        ...Object.fromEntries(Object.entries({ PART: "failure", ...end }).map(([key, value]) => [`${key}_${name}_THIRD`, value])),
      });
      // One state per part and end; every mix of them, without decoding each one again.
      const states = PART_NAMES.map((name) =>
        ends.map((end) => partsFromEnv(part(name.toUpperCase(), end))[name]),
      );
      const mixes = states.reduce((all, own) => all.flatMap((mix) => own.map((end) => [...mix, end])), [[]]);
      const longest = mixes.reduce((most, mix) => {
        const parts = Object.fromEntries(PART_NAMES.map((name, i) => [name, mix[i]]));
        return Math.max(most, mergeParts({ parts, sha: SHA }).description.length);
      }, 0);
      assert.ok(longest > 100 && longest <= 140, `${longest}`);
    });

    it("all jobs of every part skipped is red", () => {
      const skipped = Object.fromEntries(PART_NAMES.map((name) => [`PART_${name.toUpperCase()}`, "skipped"]));
      assert.equal(mergeParts({ parts: partsFromEnv(skipped), sha: SHA }).ok, false);
    });
  });

  it("the command reads the parts from its env and writes the file, red without any part", () => {
    const out = path.join(mkdtempSync(path.join(tmpdir(), "suite-verdict-")), "verdict.json");
    const run = (env) =>
      spawnSync(process.execPath, ["tools/staging/suite-verdict.mjs", "--out", out], {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, ...env },
      });
    assert.equal(run({}).status, 0);
    assert.equal(JSON.parse(readFileSync(out, "utf8")).ok, false);
    const env = Object.fromEntries(
      PART_NAMES.flatMap((name) => [
        [`PART_${name.toUpperCase()}`, "success"],
        [`REPORT_${name.toUpperCase()}`, encodePartResult(part(name).data)],
      ]),
    );
    const r = run(env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(readFileSync(out, "utf8")).ok, true, r.stdout);
  });
});
