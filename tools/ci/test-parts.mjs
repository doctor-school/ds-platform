// tools/ci/test-parts.mjs — the long test tiers of .github/workflows/ci.yml, cut
// into parts of about equal time (Issue #5085).
//
// The runner itself lists the tier's files (`vitest list`, `playwright --list`), so a
// new file joins a part without an edit here. The plan is a pure function of that
// listing, the committed seconds and the pins: every leg of one commit computes the
// same plan, and each leg proves it before it runs (no file in no part or in two, no
// empty part) and proves its own report after it (exactly the planned files, at least
// one executed test). That tools/ci/test-parts.test.mjs finds every part in exactly one
// workflow leg closes the chain.
//
//   node tools/ci/test-parts.mjs run api auth        a leg of one part, on DATABASE_URL
//   node tools/ci/test-parts.mjs run api rest        parallel processes; every part after
//                                                    the first gets a database of its own
//   node tools/ci/test-parts.mjs run admin-flows flows-1
//   node tools/ci/test-parts.mjs plan <tier>         print the plan with its seconds
//
// Rebalancing: `test-part-seconds.json` holds the measured seconds of the heavy files
// (test time plus about 1 s of imports for an api file), read off a green run's log. A
// file it does not name counts `defaultSeconds`; a stale name is ignored.
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const SECONDS = JSON.parse(
  readFileSync(new URL("./test-part-seconds.json", import.meta.url), "utf8"),
);

/**
 * api files that need a quiet runner or the whole cluster, all in the serial part:
 * the ≤50 ms spread and wall-clock deadline measurements; the golden seed, whose
 * EARS-1 takes 44-82 s alone and reached its 120 s limit beside two neighbours; and
 * the `agent_ro` suite, which alters cluster-wide roles and reads the `zitadel`
 * database's grants.
 */
const API_SERIAL =
  /^(?:test\/auth\/|src\/(?:auth|mailer|outside-call|storage)\/|test\/db\/agent-ro|test\/scripts\/golden-seed)/;
/** Real waits against the IdP and no time budget: it runs beside the others. */
const API_WAITS = "test/auth/sign-in-host.e2e-spec.ts";

export const TIERS = {
  api: {
    parts: ["auth", "a", "b", "c"],
    legs: { auth: ["auth"], rest: ["a", "b", "c"] },
    pinnedOnly: ["auth"],
    seconds: SECONDS.api,
    defaultSeconds: 1.5,
    pin(file, source) {
      if (file === API_WAITS) return "a";
      if (API_SERIAL.test(file) || /\bmedianSpread\b/.test(source))
        return "auth";
      // Real codes out of the one SMS sink and mailbox of the runner.
      if (/live-phone/.test(source)) return "a";
      return undefined;
    },
  },
  "admin-flows": {
    parts: ["flows-1", "flows-2", "flows-3"],
    legs: {
      "flows-1": ["flows-1"],
      "flows-2": ["flows-2"],
      "flows-3": ["flows-3"],
    },
    pinnedOnly: [],
    seconds: SECONDS["admin-flows"],
    defaultSeconds: 7,
    pin: () => undefined,
  },
};

const secondsOf = (tier, file) => tier.seconds[file] ?? tier.defaultSeconds;
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Longest file first into the lightest part; pinned files are placed before. */
export function planParts(files, tier, readSource = () => "") {
  const plan = Object.fromEntries(tier.parts.map((part) => [part, []]));
  const load = Object.fromEntries(tier.parts.map((part) => [part, 0]));
  const place = (file, part) => {
    plan[part].push(file);
    load[part] += secondsOf(tier, file);
  };
  const free = [];
  for (const file of [...files].sort(byName)) {
    const part = tier.pin(file, readSource(file));
    if (part) place(file, part);
    else free.push(file);
  }
  free.sort((a, b) => secondsOf(tier, b) - secondsOf(tier, a) || byName(a, b));
  const open = tier.parts.filter((part) => !tier.pinnedOnly.includes(part));
  for (const file of free)
    place(
      file,
      open.reduce((best, part) => (load[part] < load[best] ? part : best)),
    );
  for (const part of tier.parts) plan[part].sort(byName);
  return plan;
}

/** Why `plan` is not a partition of `files` into non-empty parts; [] when it is. */
export function partitionProblems(files, plan) {
  const owners = new Map(files.map((file) => [file, []]));
  const problems = [];
  for (const [part, planned] of Object.entries(plan)) {
    if (planned.length === 0) problems.push(`part ${part} has no test file`);
    for (const file of planned) {
      if (owners.has(file)) owners.get(file).push(part);
      else problems.push(`${file}: planned but not in the tier`);
    }
  }
  for (const [file, parts] of owners) {
    if (parts.length === 0) problems.push(`${file}: belongs to no part`);
    if (parts.length > 1)
      problems.push(
        `${file}: belongs to ${parts.length} parts (${parts.join(", ")})`,
      );
  }
  return problems;
}

/** Why a part's report does not prove its plan; [] when it does. */
export function reportProblems(planned, ran) {
  const problems = [];
  let executed = 0;
  for (const file of planned) {
    const tests = ran.get(file);
    if (!tests)
      problems.push(
        `${file}: planned for this part but absent from its report`,
      );
    else if (tests.executed + tests.skipped === 0)
      problems.push(`${file}: holds no test`);
    executed += tests?.executed ?? 0;
  }
  for (const file of ran.keys())
    if (!planned.includes(file))
      problems.push(`${file}: ran in this part but was not planned for it`);
  if (executed === 0) problems.push("the part executed no test");
  return problems;
}

/** file → {executed, skipped} of a vitest JSON report. */
export function vitestFileTests(report, packageDir) {
  const files = new Map();
  for (const { name, assertionResults } of report.testResults ?? []) {
    const skipped = assertionResults.filter((a) =>
      ["pending", "skipped", "todo"].includes(a.status),
    ).length;
    files.set(path.relative(packageDir, name).split(path.sep).join("/"), {
      executed: assertionResults.length - skipped,
      skipped,
    });
  }
  return files;
}

/** file → {executed, skipped} of a Playwright JSON report (a listing counts too). */
export function playwrightFileTests(report) {
  const files = new Map();
  const visit = (suite) => {
    for (const spec of suite.specs ?? []) {
      const count = files.get(suite.file) ?? { executed: 0, skipped: 0 };
      for (const { status } of spec.tests)
        count[status === "skipped" ? "skipped" : "executed"] += 1;
      files.set(suite.file, count);
    }
    for (const inner of suite.suites ?? []) visit(inner);
  };
  for (const suite of report.suites ?? []) visit(suite);
  return files;
}

/** The part's report path, with the report of an earlier local run removed. */
export function freshReport(tierName, part, dir = ROOT) {
  const report = path.join(dir, `test-part-${tierName}-${part}.json`);
  rmSync(report, { force: true });
  return report;
}

const json = (file) => JSON.parse(readFileSync(file, "utf8"));

function pnpm(args, env = {}) {
  const result = spawnSync("pnpm", args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.status !== 0) {
    process.stdout.write(result.stdout ?? "");
    throw new Error(`pnpm ${args.join(" ")} exited ${result.status}`);
  }
  return result.stdout;
}

/** A child whose lines carry its part's name once several run side by side. */
function stream(args, env, prefix) {
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", args, {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const out of ["stdout", "stderr"])
      createInterface({ input: child[out] }).on("line", (line) =>
        process[out].write(`${prefix}${line}\n`),
      );
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
}

const API_DIR = path.join(ROOT, "apps/api");
const ADMIN_DIR = path.join(ROOT, "apps/admin");

const RUNNERS = {
  api: {
    dir: API_DIR,
    list(scratch) {
      const out = path.join(scratch, "api-files.json");
      pnpm(
        ["--filter", "@ds/api", "exec", "vitest", "list", "--filesOnly"].concat(
          `--json=${out}`,
        ),
      );
      return json(out).map(({ file }) =>
        path.relative(API_DIR, file).split(path.sep).join("/"),
      );
    },
    /**
     * One database per process: the first part keeps DATABASE_URL (the job has
     * prepared it), each further one gets `<name>_<part>`, migrated one after
     * another, because the migrations create and alter cluster-wide roles.
     */
    async prepare(parts) {
      const env = {};
      const base = process.env.DATABASE_URL;
      if (!base) throw new Error("DATABASE_URL is required");
      const pg = createRequire(path.join(API_DIR, "package.json"))("pg");
      for (const [i, part] of parts.entries()) {
        const url = new URL(base);
        if (i > 0) {
          url.pathname += `_${part}`;
          const admin = new pg.Client({ connectionString: base });
          await admin.connect();
          await admin.query(`CREATE DATABASE "${url.pathname.slice(1)}"`);
          await admin.end();
        }
        env[part] = { DATABASE_URL: url.href };
        console.log(`part ${part}: database ${url.pathname.slice(1)}`);
        pnpm(["--filter", "@ds/api", "drizzle:migrate:ci"], env[part]);
      }
      return env;
    },
    command(files, scratch, part, report) {
      const list = path.join(scratch, `api-${part}.json`);
      writeFileSync(list, JSON.stringify(files));
      return {
        args: ["--filter", "@ds/api", "exec", "vitest", "run"].concat(
          "--reporter=default",
          "--reporter=json",
          `--outputFile.json=${report}`,
        ),
        env: { API_TEST_FILES: list },
      };
    },
    read: (report) => vitestFileTests(json(report), API_DIR),
  },
  "admin-flows": {
    dir: path.join(ADMIN_DIR, "e2e"),
    list(scratch) {
      const out = path.join(scratch, "admin-flows-files.json");
      pnpm(
        ["--filter", "@ds/admin", "test:flows", "--list", "--reporter=json"],
        { PLAYWRIGHT_JSON_OUTPUT_NAME: out },
      );
      return [...playwrightFileTests(json(out)).keys()];
    },
    async prepare(parts) {
      if (parts.length > 1)
        throw new Error("the admin flows have one stand per runner: one part");
      return {};
    },
    command(files, _scratch, _part, report) {
      const exact = files.map(
        (f) => `/e2e/${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
      );
      return {
        args: [
          "--filter",
          "@ds/admin",
          "test:flows",
          "--reporter=list,json",
        ].concat(exact),
        env: { PLAYWRIGHT_JSON_OUTPUT_NAME: report },
      };
    },
    read: (report) => playwrightFileTests(json(report)),
  },
};

async function main([mode, tierName, leg]) {
  const tier = TIERS[tierName];
  const runner = RUNNERS[tierName];
  const parts = tier?.legs[leg];
  if (!tier || (mode === "run" ? !parts : mode !== "plan")) {
    console.error("usage: test-parts.mjs plan <tier> | run <tier> <leg>");
    return 2;
  }
  const scratch = mkdtempSync(
    path.join(process.env.RUNNER_TEMP ?? tmpdir(), "test-parts-"),
  );
  const files = runner.list(scratch);
  const plan = planParts(files, tier, (file) =>
    readFileSync(path.join(runner.dir, file), "utf8"),
  );
  for (const [part, planned] of Object.entries(plan)) {
    const seconds = planned.reduce((sum, f) => sum + secondsOf(tier, f), 0);
    console.log(
      `${tierName} part ${part}: ${planned.length} files, ~${Math.round(seconds)} s`,
    );
    if (mode === "plan") for (const file of planned) console.log(`  ${file}`);
  }
  const problems = partitionProblems(files, plan);
  if (problems.length > 0) {
    console.error(`test-parts: the parts do not cover ${tierName} once each`);
    for (const problem of problems) console.error(`  - ${problem}`);
    return 1;
  }
  if (mode === "plan") return 0;

  const envs = await runner.prepare(parts);
  const results = await Promise.all(
    parts.map(async (part) => {
      const report = freshReport(tierName, part);
      const { args, env } = runner.command(plan[part], scratch, part, report);
      const prefix = parts.length > 1 ? `[${part}] ` : "";
      const code = await stream(args, { ...envs[part], ...env }, prefix);
      return { part, report, code };
    }),
  );
  let failed = false;
  for (const { part, report, code } of results) {
    const ran = existsSync(report) ? runner.read(report) : new Map();
    const bad = reportProblems(plan[part], ran);
    const sum = (key) => [...ran.values()].reduce((n, t) => n + t[key], 0);
    console.log(
      `test-parts: ${tierName} part ${part}: ${ran.size} of ${files.length} files, ` +
        `${sum("executed")} tests executed, ${sum("skipped")} skipped, exit ${code}`,
    );
    for (const problem of bad) console.error(`  - ${problem}`);
    if (code !== 0 || bad.length > 0) failed = true;
  }
  return failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
