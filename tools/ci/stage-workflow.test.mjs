import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import { classifyDeployCheckRuns } from "../deploy/ci-gate.mjs";
import { slotRunTitle } from "../staging/e2e-stage.mjs";
import { PART_LIMIT_MINUTES, PART_NAMES, encodePartResult } from "../staging/suite-parts.mjs";

/**
 * `.github/workflows/stage.yml` (#2985) — the static promises a public repository's
 * Actions run must keep (release-pipeline-off-workstation spec §4): the stage report
 * never becomes an Actions artifact, the `stage` environment's secrets reach only the
 * two `main` jobs that need them, and the PR-slot run (#4202) takes `stage-pr`'s.
 */
const WORKFLOWS = fileURLToPath(
  new URL("../../.github/workflows/", import.meta.url),
);
const read = (name) => readFileSync(path.join(WORKFLOWS, name), "utf8");
const stage = parse(read("stage.yml"));
/** The jobs of the parts (#5178): one definition under a name per part. */
const SUITE_JOBS = PART_NAMES.map((name) => `suite-${name}`);
const SLOT_SUITE_JOBS = PART_NAMES.map((name) => `slot-suite-${name}`);
const suiteJob = stage.jobs[SUITE_JOBS[0]];
/** The job of the second machine (#5284). */
const again = (name) => `${name}-again`;
const third = (name) => `${name}-third`;
/** The three machines of a job (#5284, #5306), in their order. */
const machines = (names) => names.flatMap((name) => [name, again(name), third(name)]);

const environmentOf = (job) =>
  typeof job.environment === "string" ? job.environment : job.environment?.name;

describe("stage.yml", () => {
  it("has no upload-artifact step in any job", () => {
    for (const [name, job] of Object.entries(stage.jobs)) {
      for (const step of job.steps ?? []) {
        assert.equal(
          String(step.uses ?? "").startsWith("actions/upload-artifact"),
          false,
          `job ${name} uploads an artifact`,
        );
      }
    }
    assert.equal(read("stage.yml").includes("upload-artifact"), false);
  });

  it("uses environment `stage` only in its converge and suite jobs; the PR-slot run uses `stage-pr`", () => {
    const withStage = Object.entries(stage.jobs)
      .filter(([, job]) => environmentOf(job) === "stage")
      .map(([name]) => name)
      .sort();
    assert.deepEqual(withStage, machines(["converge", ...SUITE_JOBS]).sort());
    const withStagePr = Object.entries(stage.jobs)
      .filter(([, job]) => environmentOf(job) === "stage-pr")
      .map(([name]) => name);
    assert.deepEqual(withStagePr.sort(), machines(SLOT_SUITE_JOBS).sort());
  });

  it("is the only workflow that names environment `stage`", () => {
    for (const file of readdirSync(WORKFLOWS).filter((f) =>
      /\.ya?ml$/.test(f),
    )) {
      if (file === "stage.yml") continue;
      for (const [name, job] of Object.entries(parse(read(file)).jobs ?? {})) {
        assert.notEqual(environmentOf(job), "stage", `${file} job ${name}`);
      }
    }
  });

  it("runs only once the images of a push to main are recorded; only that run joins the never-cancelled stage-main group", () => {
    // #5127: a job of the run that built the images; it starts only when that part succeeded.
    const caller = parse(read("main-candidate.yml"));
    assert.deepEqual(caller.on, { push: { branches: ["main"] } });
    assert.equal(caller.jobs.images.uses, "./.github/workflows/runtime-images.yml");
    assert.equal(caller.jobs.stage.uses, "./.github/workflows/stage.yml");
    assert.equal(caller.jobs.stage.needs, "images");
    // No status function: the images must succeed. #5178: and be needed.
    assert.equal(caller.jobs.stage.if, "needs.images.outputs.needed != 'false'");
    assert.deepEqual(Object.keys(stage.on).sort(), ["workflow_call", "workflow_dispatch"]);
    const main = "github.event_name == 'push' && github.ref == 'refs/heads/main'";
    assert.equal(stage.jobs.converge.if, main);
    // Only a push to main joins `stage-main`; every other run gets its own per-run
    // group so it can never cancel main's pending run.
    assert.equal(stage.concurrency["cancel-in-progress"], false);
    const group = stage.concurrency.group;
    assert.ok(group.includes(`(${main}) && 'stage-main' ||`), group);
    assert.ok(group.includes("&& 'stage-main' ||"), group);
    assert.ok(
      group.includes("format('stage-other-{0}', github.run_id)"),
      group,
    );
    assert.deepEqual(stage.permissions, { contents: "read" });
    for (const name of SUITE_JOBS)
      assert.deepEqual(stage.jobs[name].needs, machines(["converge"]));
  });

  it("runs the suite in public-log mode, as the release check", () => {
    const suite = suiteJob;
    assert.equal(suite.env.E2E_PUBLIC_LOG, "1");
    assert.equal(suite.env.CI, "1");
    const run = suite.steps.find((s) => s.id === "suite").run;
    assert.match(
      run,
      /node tools\/staging\/e2e-stage\.mjs main --expect-sha "\$SHA"/,
    );
    const ship = suite.steps.find(
      (s) => s.name === "Ship the report to the box",
    );
    assert.equal(ship.if, "always()");
    assert.match(ship.run, /"upload-report \$SHA \$key"/);
  });

  it("4250: ships each attempt to its own box dir, keyed by e2e-stage.mjs", () => {
    const ship = suiteJob.steps.find((s) => s.name === "Ship the report to the box");
    const m = ship.run.match(/node --input-type=module -e '([\s\S]*?)' "\$SHA"/);
    assert.ok(m, "the key comes from tools/staging/e2e-stage.mjs");
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const out = (attempt, part = "doors") =>
      execFileSync(process.execPath, ["--input-type=module", "-e", m[1], sha], {
        cwd: fileURLToPath(new URL("../..", import.meta.url)),
        env: { ...process.env, GITHUB_RUN_ATTEMPT: attempt, GITHUB_RUN_ID: "19876543210", PART: part },
        encoding: "utf8",
      }).trim();
    assert.equal(
      out("1"),
      `attempt-1-run-19876543210-doors /var/lib/ds-platform/e2e-reports/${sha}/attempt-1-run-19876543210-doors/`,
    );
    assert.notEqual(out("2"), out("1"), "a re-run is a new dir");
    assert.equal(new Set(PART_NAMES.map((part) => out("1", part))).size, PART_NAMES.length, "a part overwrites no other");
    assert.match(ship.run, /echo "report: \$box_dir on the stage box"/);
    assert.doesNotMatch(ship.run, /e2e-reports\/\$SHA\//, "no flat per-SHA path left");
  });

  it("scopes staff credentials to the timed suite invocation", () => {
    const suite = suiteJob.steps.find((step) => step.id === "suite");
    const commands = suite.run
      .split("\n")
      .filter((line) => line && !line.startsWith("#"));
    const pairs = ["admin", "committee", "courses"].flatMap((actor) => [
      [`DS_STAGE_AGENT_${actor.toUpperCase()}_PASSWORD`, `stage_suite_${actor}_password`],
      [`DS_STAGE_AGENT_${actor.toUpperCase()}_TOTP_SECRET`, `stage_suite_${actor}_totp`],
    ]);
    for (const [key] of pairs) {
      assert.equal(suite.env[key], "$" + "{{ secrets." + key + " }}");
    }
    assert.deepEqual(commands.slice(0, pairs.length + 1), [
      ...pairs.map(([key, local]) => `declare +x ${local}="$${key}"`),
      `unset ${pairs.map(([key]) => key).join(" ")}`,
    ]);
    const launch = commands.findIndex((line) => line.startsWith("/usr/bin/time "));
    assert.ok(launch > pairs.length + 1, "the credentials must leave the ambient environment before launch");
    assert.deepEqual(
      commands.slice(launch - pairs.length, launch),
      pairs.map(([key, local]) => `${key}="$${local}" \\`),
    );
    const status = commands.indexOf("rc=$?");
    assert.ok(status > launch);
    assert.equal(commands[status + 1], `unset ${pairs.map(([, local]) => local).join(" ")}`);
    const copies = commands.filter((line) => /DS_STAGE_AGENT_|stage_suite_(admin|committee|courses)_/.test(line));
    assert.equal(copies.length, 2 * pairs.length + 2, "no other command references a staff credential");
  });

  it("3119: the suite reads the box through the CI key's observe verb, written before it runs", () => {
    const steps = suiteJob.steps;
    const key = steps.findIndex((s) => s.name === "Write the ssh key");
    const suite = steps.findIndex((s) => s.id === "suite");
    assert.ok(key >= 0 && key < suite, "the key is written before the suite");
    const run = steps[suite].run;
    assert.match(
      run,
      /export E2E_STAGE_OBSERVE_SSH="\$STAGE_SSH_USER@\$STAGE_SSH_HOST"/,
    );
    assert.match(
      run,
      /export E2E_STAGE_OBSERVE_KEY="\$RUNNER_TEMP\/stage-ssh\/key"/,
    );
    assert.match(
      run,
      /export E2E_STAGE_OBSERVE_KNOWN_HOSTS="\$RUNNER_TEMP\/stage-ssh\/known_hosts"/,
    );
    assert.equal(
      JSON.stringify(steps[suite].env ?? {}).includes("STAGE_SSH_KEY"),
      false,
      "the key itself never reaches the suite env",
    );
  });

  it("ships the report under pipefail and surfaces a failed upload as a warning", () => {
    const ship = suiteJob.steps.find(
      (s) => s.name === "Ship the report to the box",
    );
    assert.match(ship.run, /set -o pipefail/);
    assert.match(ship.run, /::warning::report upload failed/);
    assert.match(ship.run, /GITHUB_STEP_SUMMARY/);
  });

  // --- #5178: the parts and their one verdict ---
  it("5178: one job per part, all after the converge and at the same time, on one definition", () => {
    for (const [names, definition] of [
      [SUITE_JOBS, suiteJob],
      [SLOT_SUITE_JOBS, stage.jobs[SLOT_SUITE_JOBS[0]]],
    ]) {
      const prefix = names[0].slice(0, -PART_NAMES[0].length);
      const inFile = Object.keys(stage.jobs).filter((name) => name.startsWith(prefix));
      assert.deepEqual(inFile.sort(), machines(names).sort(), "a job without a part, or a part without a job");
      for (const name of names) assert.deepEqual(stage.jobs[name], definition, name);
      assert.equal(definition["timeout-minutes"], PART_LIMIT_MINUTES);
      assert.equal(definition.strategy, undefined);
      const run = definition.steps.find((s) => s.id === "suite").run;
      assert.match(run, /--part "\$PART" --part-result "\$RUNNER_TEMP\/part\.json"/);
      // The part is the job's own name.
      const naming = definition.steps.find((s) => s.name === "Name the part and its report dir");
      for (const [at, name] of [names, names.map(again), names.map(third)].flatMap((all) => [...all.entries()])) {
        const env = path.join(mkdtempSync(path.join(tmpdir(), "stage-part-")), "env");
        execFileSync("bash", ["-e", "-c", naming.run], {
          env: { ...process.env, GITHUB_ENV: env, GITHUB_JOB: name, RUNNER_TEMP: "/t" },
        });
        assert.match(readFileSync(env, "utf8"), new RegExp(`^PART=${PART_NAMES[at]}$`, "m"));
      }
    }
  });

  it("5178: only the verdict job writes the suite's status, after ALL parts, however they ended", () => {
    const { verdict } = stage.jobs;
    assert.deepEqual([...verdict.needs].sort(), machines(["converge", ...SUITE_JOBS]).sort());
    assert.match(verdict.if, /^always\(\) && needs\.converge\.result == 'success' &&/);
    assert.equal(environmentOf(verdict), undefined);
    const writers = Object.entries(stage.jobs)
      .filter(([, job]) => (job.steps ?? []).some((s) => /\/statuses\//.test(s.run ?? "")))
      .map(([name]) => name);
    assert.deepEqual(writers.sort(), [...machines(["converge"]), "verdict"]);
    for (const name of SUITE_JOBS) assert.equal(stage.jobs[name].permissions.statuses, undefined);
    const { env } = verdict.steps.find((s) => s.id === "merge");
    for (const name of PART_NAMES) {
      const key = name.toUpperCase();
      for (const [suffix, job] of [["", `suite-${name}`], ["_AGAIN", `suite-${name}-again`], ["_THIRD", `suite-${name}-third`]]) {
        assert.equal(env[`PART_${key}${suffix}`], `\${{ needs.${job}.result }}`);
        for (const output of ["report", "refused", "unreachable"])
          assert.equal(env[`${output.toUpperCase()}_${key}${suffix}`], `\${{ needs.${job}.outputs.${output} }}`);
      }
    }
  });

  /** Both steps of the verdict job for real, against a stand-in `gh`. */
  const runVerdict = (parts) => {
    const dir = mkdtempSync(path.join(tmpdir(), "stage-verdict-"));
    writeFileSync(path.join(dir, "gh"), `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${dir}/gh.log"\n`, { mode: 0o755 });
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const env = {
      ...process.env,
      PATH: `${dir}${path.delimiter}${process.env.PATH}`,
      RUNNER_TEMP: dir,
      SHA: sha,
      STATUS_CONTEXT: "stage-suite",
      ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v])),
    };
    const steps = stage.jobs.verdict.steps;
    const run = (step) =>
      spawnSync("bash", ["-e", "-c", step.run], {
        cwd: fileURLToPath(new URL("../..", import.meta.url)),
        encoding: "utf8",
        env,
      });
    const merge = parts.NO_MERGE ? undefined : run(steps.find((s) => s.id === "merge"));
    const post = run(steps.find((s) => s.name === "Commit status — the suite verdict"));
    return { merge, status: post.status, sent: readFileSync(path.join(dir, "gh.log"), "utf8") };
  };

  it("5178: a part that was cancelled closes the status as a failure that names it, never pending", () => {
    const { status, sent } = runVerdict(Object.fromEntries(PART_NAMES.map((name) => [`PART_${name.toUpperCase()}`, "cancelled"])));
    assert.equal(status, 1, "the job is red, so a re-run of the failed jobs repeats it");
    assert.match(sent, /state=failure/);
    assert.match(sent, /description=suite not run: cancelled$/m);
  });

  it("5168: a part that came too late for the golden data says so, never a count alone", () => {
    const { sent } = runVerdict({ PART_STAFF: "failure", REFUSED_STAFF: "golden data too old" });
    assert.match(sent, /state=failure/);
    assert.match(sent, /staff \(golden data too old\)/);
  });

  it("5178: a verdict that could not be made is a failure, not a missing status", () => {
    const { status, sent } = runVerdict({ NO_MERGE: "1" });
    assert.equal(status, 1);
    assert.match(sent, /state=failure\n[\s\S]*description=the stage suite ended without a verdict/);
  });

  it("5178: reports that lack the cited key journeys are red although every part is green", () => {
    const data = (part) => ({
      part, slot: "main", sha: "0123456789abcdef0123456789abcdef01234567", healthUrl: "u", axeNote: "a",
      legs: [{ name: "suite", ok: true }], live: [], verdict: {}, reports: {},
    });
    const { sent } = runVerdict(
      Object.fromEntries(
        PART_NAMES.flatMap((name) => [
          [`PART_${name.toUpperCase()}`, "success"],
          [`REPORT_${name.toUpperCase()}`, encodePartResult(data(name))],
        ]),
      ),
    );
    assert.match(sent, /state=failure/);
    assert.match(sent, /KJ \d+ rows|key-journey/);
  });

  // --- #5158: the Issue of a test that passed on its second try ---
  const unstableJob = stage.jobs["unstable-issues"];

  it("5158: the Issues are a job of their own after the verdict, for a push to main only", () => {
    assert.equal(unstableJob.needs, "verdict");
    assert.equal(
      unstableJob.if,
      "always() && github.event_name == 'push' && github.ref == 'refs/heads/main' && needs.verdict.outputs.unstable != ''",
    );
    assert.deepEqual(unstableJob.permissions, { contents: "read", issues: "write", "pull-requests": "read" });
    assert.equal(environmentOf(unstableJob), undefined);
    assert.doesNotMatch(JSON.stringify(unstableJob), /secrets\./);
    const writers = Object.entries(stage.jobs).filter(([, job]) => job.permissions?.issues === "write");
    assert.deepEqual(writers.map(([name]) => name), ["unstable-issues"]);
    for (const step of unstableJob.steps) assert.doesNotMatch(String(step.run ?? ""), /\$\{\{/);
  });

  it("5158: no failure of that job can redden a check-run of the commit, which the release gate reads", () => {
    for (const step of unstableJob.steps) {
      assert.equal(step["continue-on-error"], true, step.name ?? step.uses);
      assert.ok(step["timeout-minutes"] > 0, "a hung step fails by itself, before the job is cancelled");
    }
    const sum = unstableJob.steps.reduce((n, step) => n + step["timeout-minutes"], 0);
    assert.ok(sum < unstableJob["timeout-minutes"]);
  });

  it("5158: the verdict hands over the names of such tests, in a red run too, and nothing without them", () => {
    const step = stage.jobs.verdict.steps.find((s) => s.id === "unstable");
    assert.equal(stage.jobs.verdict.outputs.unstable, "${{ steps.unstable.outputs.unstable }}");
    assert.equal(step.if, "always()");
    assert.equal(step["continue-on-error"], true);
    const steps = stage.jobs.verdict.steps;
    assert.ok(steps.indexOf(step) > steps.findIndex((s) => s.name === "Commit status — the suite verdict"));
    const out = (verdict) => {
      const dir = mkdtempSync(path.join(tmpdir(), "stage-unstable-"));
      const file = path.join(dir, "output");
      writeFileSync(file, "");
      if (verdict) writeFileSync(path.join(dir, "verdict.json"), JSON.stringify(verdict));
      const r = spawnSync("bash", ["-e", "-c", step.run], {
        env: { ...process.env, RUNNER_TEMP: dir, GITHUB_OUTPUT: file },
      });
      assert.equal(r.status, 0);
      return readFileSync(file, "utf8");
    };
    const unstable = [{ leg: "suite", project: "p", file: "f", title: ["a\nb"] }];
    assert.equal(out({ ok: false, unstable }), `unstable=${JSON.stringify(unstable)}\n`);
    assert.equal(out({ ok: true, unstable: [] }), "");
    assert.equal(out(undefined), "");
  });

  // #5242: the step runs for real against stand-ins for `ssh` and `sleep`. `ssh` answers
  // with the next [rc, stdout, stderr]; the last one repeats.
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  const TIMED_OUT = [255, "", "ssh: connect to host box port 22: Connection timed out\r"];
  const STARTED = [0, "ds-release-driver: started ds-stage-main-x-driver\nsecond line", ""];
  const runStart = (...replies) => runStartAs("converge-third", ...replies);
  const runStartAs = (job, ...replies) => {
    const dir = mkdtempSync(path.join(tmpdir(), "stage-start-"));
    const file = (name) => path.join(dir, name);
    for (const name of ["bin", "manifest", "temp"]) mkdirSync(file(name));
    const lib = "tools/deploy/lib/prod-ssh.sh";
    cpSync(fileURLToPath(new URL(`../../${lib}`, import.meta.url)), file(lib));
    writeFileSync(file(`manifest/images-${SHA}.json`), "MANIFEST");
    writeFileSync(file("sleep.log"), "");
    writeFileSync(file("output"), "");
    replies.forEach(([rc, out, err], i) => {
      writeFileSync(file(`rc-${i}`), String(rc));
      writeFileSync(file(`out-${i}`), out && `${out}\n`);
      writeFileSync(file(`err-${i}`), err && `${err}\n`);
    });
    const stub = (name, body) =>
      writeFileSync(file(`bin/${name}`), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    stub("ssh", `n=$(cat n 2>/dev/null || echo 0); echo $((n + 1)) > n
[ -f "rc-$n" ] || n=${replies.length - 1}
echo "$* < $(cat)" >> ssh.log
cat "out-$n"; cat "err-$n" >&2; exit "$(cat "rc-$n")"`);
    stub("sleep", 'echo "$1" >> sleep.log');
    const step = stage.jobs.converge.steps.find((s) => s.name === "Start the release driver");
    const r = spawnSync("bash", ["-e", "-c", step.run], {
      cwd: dir,
      encoding: "utf8",
      timeout: 60_000,
      env: {
        ...process.env,
        PATH: `${file("bin")}${path.delimiter}${process.env.PATH}`,
        SHA,
        GITHUB_JOB: job,
        GITHUB_OUTPUT: "output",
        MACHINE: "machine: region westus3",
        STAGE_SSH_USER: "deploy",
        STAGE_SSH_HOST: "192.0.2.1",
        RUNNER_TEMP: "temp",
      },
    });
    const lines = (name) => readFileSync(file(name), "utf8").trim().split("\n").filter(Boolean);
    return { status: r.status, output: readFileSync(file("output"), "utf8"), out: r.stdout + r.stderr, calls: lines("ssh.log"), sleeps: lines("sleep.log").map(Number) };
  };

  it("5242: two connection time-outs, then an answer: the converge starts", () => {
    const { status, out, calls } = runStart(TIMED_OUT, TIMED_OUT, STARTED);
    assert.equal(status, 0, out);
    assert.equal(calls.length, 3);
    // Every attempt: the stage box, its own key, the whole manifest.
    assert.equal(new Set(calls).size, 1);
    assert.match(calls[0], /^-i temp\/stage-ssh\/key -o UserKnownHostsFile=temp\/stage-ssh\/known_hosts /);
    assert.match(calls[0], / -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=20 /);
    assert.ok(calls[0].endsWith(` deploy@192.0.2.1 release stage-main ${SHA} < MANIFEST`), calls[0]);
    assert.match(out, /^release: rc=0 ds-release-driver: started ds-stage-main-x-driver$/m);
    assert.match(out, /attempt 2 of /);
    assert.doesNotMatch(out, /second line|::error/);
  });

  it("5242: a connection that broke after it was made is not sent again", () => {
    for (const err of ["client_loop: send disconnect: Broken pipe\r", "Connection to 192.0.2.1 closed by remote host.", ""]) {
      const { status, out, calls } = runStart([255, "", err], STARTED);
      assert.equal(status, 1, out);
      assert.equal(calls.length, 1, err);
      assert.match(out, /^::error::release failed \(rc=255\)/m);
    }
  });

  it("5242: a refusal of the box fails at once, with its first line only", () => {
    const { status, out, calls } = runStart([3, "", "ds-release-driver: refused: not on main\nsecond line"], STARTED);
    assert.equal(status, 1);
    assert.equal(calls.length, 1);
    assert.match(out, /^::error::release refused: ds-release-driver: refused: not on main$/m);
    assert.doesNotMatch(out, /second line/);
  });

  it("5242: a refusal after a lost connection is shown, not the time-out before it", () => {
    const { status, out } = runStart(TIMED_OUT, [3, "", "ds-release-driver: refused: not on main"]);
    assert.equal(status, 1);
    assert.match(out, /^::error::release refused: ds-release-driver: refused: not on main$/m);
  });

  it("5242: a box that never answers ends the step within three minutes, with the reason", () => {
    const { status, out, calls, sleeps } = runStart(TIMED_OUT);
    assert.equal(status, 1);
    assert.ok(calls.length >= 3, out);
    const connectLimit = Number(/ConnectTimeout=(\d+)/.exec(calls[0])[1]);
    const seconds = calls.length * connectLimit + sleeps.reduce((a, b) => a + b, 0);
    assert.ok(seconds <= 180, `${seconds} s`);
    assert.equal(out.match(/::error/g).length, 1, out);
    assert.match(out, /^::error::.*no connection to the stage box.*: ssh: connect to host box port 22: Connection timed out$/m);
  });

  it("5284: a converge whose machine made no connection in any attempt ends green with the reason", () => {
    for (const err of [
      TIMED_OUT[2],
      "Connection timed out during banner exchange",
      "kex_exchange_identification: read: Connection reset by peer",
    ]) {
      const { status, out, output } = runStartAs("converge", [255, "", err]);
      assert.equal(status, 0, out);
      assert.equal(output, "unreachable=true\n");
      assert.match(out, /^machine: region westus3; stage box over ssh: /m);
      assert.match(out, /^::warning::/m);
    }
    const { status, output } = runStart(TIMED_OUT);
    assert.equal(status, 1);
    assert.equal(output, "unreachable=true\n");
  });

  it("5284: an answer, a refusal, a refused key or a connection that broke start no second converge", () => {
    for (const [reply, rc] of [
      [STARTED, 0],
      [[3, "", "ds-release-driver: refused: not on main"], 1],
      [[1, "", "ds-release-driver: the unit did not start"], 1],
      [[255, "", "client_loop: send disconnect: Broken pipe\r"], 1],
      [[255, "", ""], 1],
      [[255, "", "Host key verification failed."], 1],
      [[255, "", "deploy@192.0.2.1: Permission denied (publickey)."], 1],
    ]) {
      const { status, out, output } = runStartAs("converge", reply);
      assert.equal(status, rc, out);
      assert.equal(output, "", out);
    }
  });

  it("5284: the status names a stage that no machine could reach", () => {
    const post = stage.jobs["converge-third"].steps.find((s) => s.name === "Commit status — converge failed");
    assert.equal(post.env.UNREACHABLE, "${{ steps.start.outputs.unreachable }}");
    assert.match(post.run, /stage unreachable from the third machine/);
  });

  it("5242: the checkout comes before the manifest, which it would remove", () => {
    const { steps } = stage.jobs.converge;
    const at = (test) => steps.flatMap((s, i) => (test(s) ? [i] : []));
    const checkouts = at((s) => s.uses?.startsWith("actions/checkout@"));
    const [manifest] = at((s) => s.uses?.startsWith("actions/download-artifact@"));
    const [start] = at((s) => s.name === "Start the release driver");
    assert.equal(checkouts.length, 1);
    assert.ok(checkouts[0] < manifest && manifest < start);
  });

  // #4259 B2: a converge the box refused (an operator `e2e:stage main` hold) names its
  // reason in the Actions log and the step summary, from the driver's failure note —
  // the poll step runs for real against a stand-in `ssh` that answers `status`.
  const poll = () =>
    stage.jobs.converge.steps.find((s) => s.name === "Poll the driver until it is terminal");
  const runPoll = (statusJson) => {
    const dir = mkdtempSync(path.join(tmpdir(), "stage-poll-"));
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "ssh"), `#!/usr/bin/env bash\ncat <<'JSON'\n${statusJson}\nJSON\n`, { mode: 0o755 });
    const summary = path.join(dir, "summary.md");
    writeFileSync(summary, "");
    const r = spawnSync("bash", ["-e", "-c", poll().run], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        SHA: "0123456789abcdef0123456789abcdef01234567",
        STAGE_SSH_USER: "deploy",
        STAGE_SSH_HOST: "stage",
        RUNNER_TEMP: dir,
        GITHUB_STEP_SUMMARY: summary,
      },
    });
    return { status: r.status, out: r.stdout + r.stderr, summary: readFileSync(summary, "utf8") };
  };

  it("4259: a converge refused by a slot hold names the holder in the log and the step summary", () => {
    const reason = "slot main is held by an operator e2e:stage main run (hold 0a1b2c3d) since 2026-11-25T13:48:00.835Z";
    const { status, out, summary } = runPoll(JSON.stringify({
      release: { state: "failed", step: "-" },
      driver: { active: "failed", rc: 3, failure: { phase: "slot-hold", reason } },
    }));
    assert.equal(status, 1);
    assert.ok(out.includes(`::error::converge failed (driver=failed rc=3 state=failed) — slot-hold: ${reason}`), out);
    assert.ok(summary.includes(`slot-hold: ${reason}`), summary);
  });

  it("4259: a converge failure with no note keeps the bare line", () => {
    const { status, out } = runPoll(JSON.stringify({
      release: { state: "failed" },
      driver: { active: "failed", rc: 1, failure: null },
    }));
    assert.equal(status, 1);
    assert.ok(out.includes("::error::converge failed (driver=failed rc=1 state=failed)\n"), out);
  });

  it("5168: a finished converge is read from the unit and the record alone, whatever the start call answered", () => {
    const { status, out } = runPoll(JSON.stringify({
      release: { state: "succeeded", step: "prune" },
      driver: { active: "inactive", rc: 0, failure: null },
    }));
    assert.equal(status, 0, out);
    assert.doesNotMatch(read("stage.yml"), /already-succeeded/);
  });

  // #5168: the step runs for real against stand-ins for `ssh` and `sleep`.
  const golden = () => stage.jobs.converge.steps.find((s) => s.id === "golden");
  const runGolden = (sshBody) => {
    const dir = mkdtempSync(path.join(tmpdir(), "stage-golden-"));
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "ssh"), `#!/usr/bin/env bash\necho "\${!#}" >> "${dir}/ssh.log"\n${sshBody}\n`, { mode: 0o755 });
    writeFileSync(path.join(bin, "sleep"), "#!/usr/bin/env bash\n", { mode: 0o755 });
    const summary = path.join(dir, "summary.md");
    const output = path.join(dir, "output");
    writeFileSync(summary, "");
    writeFileSync(output, "");
    const r = spawnSync("bash", ["-e", "-c", golden().run], {
      cwd: fileURLToPath(new URL("../..", import.meta.url)),
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        SHA: "0123456789abcdef0123456789abcdef01234567",
        STAGE_SSH_USER: "deploy",
        STAGE_SSH_HOST: "stage",
        RUNNER_TEMP: dir,
        GITHUB_RUN_ID: "19876543210",
        GITHUB_STEP_SUMMARY: summary,
        GITHUB_OUTPUT: output,
      },
    });
    return {
      status: r.status,
      out: r.stdout + r.stderr,
      output: readFileSync(output, "utf8"),
      summary: readFileSync(summary, "utf8"),
      calls: readFileSync(path.join(dir, "ssh.log"), "utf8").trim().split("\n"),
    };
  };
  const seeded = (minutesAgo) => {
    const at = new Date(Date.now() - minutesAgo * 60_000).toISOString().replace(/\.\d+Z$/, "Z");
    return `cat <<'JSON'\n${JSON.stringify({
      release: {
        sha: "0123456789abcdef0123456789abcdef01234567",
        state: "succeeded",
        steps: [{ name: "seed", startedAt: at, endedAt: at, rc: 0 }],
      },
      driver: { active: "inactive", rc: 0 },
    })}\nJSON`;
  };

  it("5178: the age of the golden data is checked once, before any part starts", () => {
    const checks = Object.values(stage.jobs).flatMap((job) =>
      (job.steps ?? []).filter((s) => String(s.run).includes("golden-age.mjs")),
    );
    assert.equal(new Set(checks.map((s) => JSON.stringify(s))).size, 1);
    const steps = stage.jobs.converge.steps;
    const at = steps.findIndex((s) => s.id === "golden");
    assert.ok(at > steps.findIndex((s) => s.name === "Poll the driver until it is terminal"));
    assert.equal(golden().if, "steps.start.outputs.unreachable != 'true'");
    for (const output of ["start-by", "repeat"])
      assert.equal(stage.jobs.converge.outputs[output], `\${{ steps.golden.outputs.${output} }}`);
  });

  it("5178: a part refuses a start the golden data would not outlast: a long queue, or a re-run alone", () => {
    const fresh = suiteJob.steps[0];
    assert.equal(fresh.id, "fresh", "before anything else of the job");
    assert.equal(
      fresh.env.START_BY,
      "${{ needs.converge.outputs.start-by || needs.converge-again.outputs.start-by || needs.converge-third.outputs.start-by }}",
    );
    assert.equal(fresh.env.REPEAT, fresh.env.START_BY.replaceAll("start-by", "repeat"));
    const { output } = runGolden(seeded(45));
    const startBy = Number(/^start-by=(\d+)$/m.exec(output)[1]);
    const repeat = /^repeat=(.+)$/m.exec(output)[1];
    assert.match(repeat, /^gh run rerun --job /);
    const start = (by) => {
      const dir = mkdtempSync(path.join(tmpdir(), "stage-fresh-"));
      const file = (name) => path.join(dir, name);
      for (const name of ["out", "sum"]) writeFileSync(file(name), "");
      const r = spawnSync("bash", ["-e", "-c", fresh.run], {
        encoding: "utf8",
        env: { ...process.env, START_BY: by, REPEAT: repeat, GITHUB_OUTPUT: file("out"), GITHUB_STEP_SUMMARY: file("sum") },
      });
      return { status: r.status, out: r.stdout, output: readFileSync(file("out"), "utf8") };
    };
    assert.equal(start(String(startBy)).status, 0);
    for (const late of [String(Math.floor(Date.now() / 1000) - 1), ""]) {
      const { status, out, output } = start(late);
      assert.equal(status, 1);
      assert.ok(out.includes(repeat), out);
      assert.match(output, /^refused=golden data too old$/m);
    }
  });

  it("5168: fresh golden data let the suite start, half an hour's wait for a machine included", () => {
    const { status, out, calls } = runGolden(seeded(45));
    assert.equal(status, 0, out);
    assert.deepEqual(calls, ["status stage-main 0123456789abcdef0123456789abcdef01234567"]);
  });

  it("5168: golden data over the limit refuse with the one command that repeats converge and suite", () => {
    const { status, out, summary } = runGolden(seeded(6 * 60));
    assert.equal(status, 1);
    assert.equal(out.match(/::error/g).length, 1, out);
    const command = `gh run rerun --job "$(gh run view 19876543210 --json jobs --jq '.jobs[] | select(.name == "stage / converge") | .databaseId')"`;
    assert.ok(out.includes(command), out);
    assert.ok(summary.includes(command), summary);
  });

  it("5168: a box that does not answer is asked 4 times, then refused; one lost connection is not", () => {
    const dead = runGolden("exit 255");
    assert.equal(dead.status, 1);
    assert.equal(dead.calls.length, 4);
    assert.match(dead.out, /::error.*age of the golden data .*unknown/);
    const flaky = runGolden(`[ "$(wc -l < "$RUNNER_TEMP/ssh.log")" -gt 1 ] || exit 255\n${seeded(10)}`);
    assert.equal(flaky.status, 0, flaky.out);
  });

  it("5168: the status of a refused suite says that it was not run, never that the converge failed", () => {
    const post = stage.jobs.converge.steps.find((s) => s.name === "Commit status — converge failed");
    assert.equal(post.env.GOLDEN, "${{ steps.golden.outcome }}");
    assert.match(post.run, /suite not run: golden data too old or of unknown age/);
  });
});

it("5127: the title of a PR-slot run is the one `pnpm e2e:stage` looks for; a main run's names its SHA", () => {
  const title = stage["run-name"]
    .replace("${{ inputs.slot }}", "pr-7")
    .replace("${{ inputs.sha }}", "a".repeat(40));
  assert.equal(title, slotRunTitle("pr-7", "a".repeat(40)));
  // Retention keeps a waiting or running run's images by its head_sha (#3752).
  assert.equal(parse(read("main-candidate.yml"))["run-name"], "Main candidate ${{ github.sha }}");
});

describe("stage.yml — the PR-slot dispatch (#4202)", () => {
  const gate = stage.jobs["slot-gate"];
  const slotSuite = stage.jobs[SLOT_SUITE_JOBS[0]];
  const slotVerdict = stage.jobs["slot-verdict"];
  const slotJobs = [gate, slotSuite, slotVerdict];
  const step = (job, pred) => job.steps.find(pred);
  const checkoutOf = (job) =>
    step(job, (s) => String(s.uses ?? "").startsWith("actions/checkout"));
  const secretsOf = (job) =>
    [...JSON.stringify(job).matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1]);

  it("takes slot + sha and the e2e-stage filters as inputs", () => {
    const inputs = stage.on.workflow_dispatch.inputs;
    assert.deepEqual(Object.keys(inputs), ["slot", "sha", "project", "grep", "no-axe", "no-live"]);
    assert.equal(inputs.slot.required, true);
    assert.equal(inputs.sha.required, true);
    assert.equal(inputs["no-axe"].type, "boolean");
    assert.equal(inputs["no-live"].type, "boolean");
  });

  it("leaves the main path to main-candidate.yml: its jobs never run on a dispatch, and a dispatch queues per slot", () => {
    assert.match(stage.jobs.converge.if, /^github\.event_name == 'push' &&/);
    assert.equal(gate.if, "github.event_name == 'workflow_dispatch'");
    assert.equal(slotSuite.needs, "slot-gate");
    // No status function: the default success() holds, so slot-suite runs only when
    // the gate succeeded — and never under main's ref.
    assert.equal(slotSuite.if, "github.ref != 'refs/heads/main'");
    assert.deepEqual([...slotVerdict.needs].sort(), ["slot-gate", ...machines(SLOT_SUITE_JOBS)].sort());
    assert.equal(slotVerdict.if, "always() && github.event_name == 'workflow_dispatch'");
    assert.ok(
      stage.concurrency.group.startsWith(
        "${{ github.event_name == 'workflow_dispatch' && format('stage-slot-{0}', inputs.slot) ||",
      ),
    );
  });

  it("checks slot, ref and PR head with no environment and no secret, refusing main's ref and a ref that is not the PR branch", () => {
    assert.equal(checkoutOf(gate).with.ref, undefined, "the gate checks out the workflow's own ref");
    assert.equal(environmentOf(gate), undefined);
    assert.deepEqual(secretsOf(gate), []);
    assert.deepEqual(gate.permissions, { contents: "read", "pull-requests": "read" });
    const run = step(gate, (s) => s.id === "gate").run;
    assert.match(run, /gh api "repos\/\$GITHUB_REPOSITORY\/pulls\/\$\{SLOT#pr-\}"/);
    assert.match(run, /prSlotGate\(\{[^}]*ref: e\.GITHUB_REF[^}]*\}\)/);
    assert.match(run, /process\.exit\(1\)/);
  });

  it("never runs a PR-slot job with the box's ssh key", () => {
    for (const job of slotJobs) assert.doesNotMatch(JSON.stringify(job), /STAGE_SSH_KEY|STAGE_SSH_KNOWN_HOSTS/);
  });

  it("writes no Actions cache from the PR's code", () => {
    for (const s of slotSuite.steps) {
      const uses = String(s.uses ?? "");
      assert.equal(s.with?.cache, undefined, `${uses || s.name}: no setup-* cache (it saves post-job)`);
      assert.ok(!/^actions\/cache(@|\/save@)/.test(uses), `${uses}: restore-only, never a cache save`);
      assert.ok(!uses.startsWith("docker/"), `${uses}: no buildx in this job`);
    }
    assert.doesNotMatch(JSON.stringify(slotSuite), /type=gha|ACTIONS_CACHE|ACTIONS_RUNTIME_TOKEN/);
  });

  it("asserts the slot serves the gated head and leaves the box-observing tests out by name", () => {
    const run = step(slotSuite, (s) => s.id === "suite").run;
    assert.match(run, /--slot-sha "\$SHA"/);
    assert.match(run, /--no-box-observe/);
    assert.equal(slotSuite.env.SHA, "${{ inputs.sha }}");
  });

  it("runs the PR's code with the suite's secrets only: no ssh key, no statuses, no box upload", () => {
    assert.equal(checkoutOf(slotSuite).with.ref, "${{ inputs.sha }}");
    assert.deepEqual(
      [...new Set(secretsOf(slotSuite))].sort(),
      [
        "DS_GOLDEN_PASSWORD_ADMIN",
        "DS_GOLDEN_PASSWORD_DOCTOR_MFA",
        "DS_GOLDEN_PASSWORD_DOCTOR_UNVERIFIED",
        "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
        "DS_STAGE_AGENT_ADMIN_PASSWORD",
        "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
        "DS_STAGE_AGENT_COMMITTEE_PASSWORD",
        "DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET",
        "DS_STAGE_AGENT_COURSES_PASSWORD",
        "DS_STAGE_AGENT_COURSES_TOTP_SECRET",
        "E2E_CAPTCHA_TEST_TOKEN",
        "STAGE_BASIC_AUTH_PASS",
      ],
    );
    const text = JSON.stringify(slotSuite);
    assert.doesNotMatch(text, /STAGE_SSH|ssh -i|upload-report|E2E_STAGE_OBSERVE/);
    for (const job of slotJobs) {
      assert.equal(job.permissions.statuses, undefined);
      for (const s of job.steps) assert.doesNotMatch(String(s.run ?? ""), /statuses/);
    }
    const suite = step(slotSuite, (s) => s.id === "suite");
    assert.match(
      suite.run,
      /node tools\/staging\/e2e-stage\.mjs "\$SLOT" --local --report-dir "\$REPORT_DIR" \\\n\s+--part "\$PART" --part-result "\$RUNNER_TEMP\/part\.json" --slot-sha "\$SHA" --no-box-observe "\$\{filters\[@\]\}"/,
    );
    assert.doesNotMatch(suite.run, /--expect-sha/);
    assert.equal(slotSuite.env.E2E_PUBLIC_LOG, "1");
  });

  it("interpolates no input into a shell: every input reaches `run` through env", () => {
    for (const job of slotJobs) {
      for (const s of job.steps) {
        assert.doesNotMatch(String(s.run ?? ""), /\$\{\{/, `${s.name ?? s.uses}`);
      }
    }
  });

  it("posts ONE comment over all parts with GITHUB_TOKEN only, PASS only when every part passed", () => {
    assert.equal(checkoutOf(slotVerdict).with.ref, undefined);
    assert.equal(environmentOf(slotVerdict), undefined);
    assert.deepEqual(secretsOf(slotVerdict), []);
    assert.deepEqual(slotVerdict.permissions, { contents: "read", "pull-requests": "write" });
    const post = step(slotVerdict, (s) => s.name === "Comment the verdict on the PR");
    assert.equal(post.run.match(/issues\/\$\{SLOT#pr-\}\/comments/g).length, 1);
    // The stop reason names the branch policy or a stale branch from the dispatched ref.
    assert.equal(post.env.BRANCH, "${{ github.ref_name }}");
    const comment = (env) => {
      const dir = mkdtempSync(path.join(tmpdir(), "slot-verdict-"));
      writeFileSync(path.join(dir, "gh"), "#!/usr/bin/env bash\n", { mode: 0o755 });
      const r = spawnSync("bash", ["-e", "-c", post.run], {
        cwd: fileURLToPath(new URL("../..", import.meta.url)),
        encoding: "utf8",
        env: {
          ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}`, RUNNER_TEMP: dir, SLOT: "pr-7",
          SHA: "a".repeat(40), BRANCH: "ci/7-x", GREP: "", GITHUB_RUN_ID: "1", GITHUB_REPOSITORY: "o/r",
          GITHUB_SERVER_URL: "https://github.com", ...env,
        },
      });
      assert.equal(r.status, 0, r.stderr);
      return readFileSync(path.join(dir, "comment.md"), "utf8");
    };
    const data = (part) => ({
      part, slot: "pr-7", sha: "a".repeat(40), healthUrl: "u", axeNote: "a",
      legs: [{ name: "suite", ok: true }], live: [], verdict: {}, reports: { suite: { suites: [] } },
    });
    const green = Object.fromEntries(
      PART_NAMES.flatMap((name) => [
        [`PART_${name.toUpperCase()}`, "success"],
        [`REPORT_${name.toUpperCase()}`, encodePartResult(data(name))],
      ]),
    );
    for (const name of PART_NAMES)
      assert.equal(post.env[`REPORT_${name.toUpperCase()}`], `\${{ needs.slot-suite-${name}.outputs.report }}`);
    assert.match(comment(green), /### e2e:stage pr-7 — PASS/);
    assert.match(comment({ ...green, PART_DOORS: "cancelled" }), /— FAIL[\s\S]*part doors \(cancelled\)/);
    assert.match(comment({ PART_STAFF: "skipped" }), /— FAIL[\s\S]*Refused: the run stopped before the suite/);
    const lost = Object.fromEntries(
      PART_NAMES.map((name) => name.toUpperCase()).flatMap((key) => [
        [`PART_${key}`, "success"],
        [`UNREACHABLE_${key}`, "true"],
        [`PART_${key}_AGAIN`, "success"],
        [`UNREACHABLE_${key}_AGAIN`, "true"],
        [`PART_${key}_THIRD`, "failure"],
        [`UNREACHABLE_${key}_THIRD`, "true"],
      ]),
    );
    assert.match(comment(lost), /— FAIL[\s\S]*Refused: suite not run: stage unreachable from the third machine/);
    // #5306: a run stopped after a hand-over: the end of the last jobs, not «success» of the first.
    const stopped = comment({ ...lost, ...Object.fromEntries(PART_NAMES.map((name) => [`PART_${name.toUpperCase()}_THIRD`, "cancelled"])), ...Object.fromEntries(PART_NAMES.map((name) => [`UNREACHABLE_${name.toUpperCase()}_THIRD`, ""])) });
    assert.match(stopped, /Refused: suite not run: cancelled/);
    assert.doesNotMatch(stopped, /success|rebase/);
    for (const name of PART_NAMES)
      for (const [suffix, job] of [["", `slot-suite-${name}`], ["_AGAIN", `slot-suite-${name}-again`], ["_THIRD", `slot-suite-${name}-third`]]) {
        assert.equal(post.env[`PART_${name.toUpperCase()}${suffix}`], `\${{ needs.${job}.result }}`);
        for (const output of ["report", "unreachable"])
          assert.equal(
            post.env[`${output.toUpperCase()}_${name.toUpperCase()}${suffix}`],
            `\${{ needs.${job}.outputs.${output} }}`,
          );
      }
    const refused = comment({ GATE_REASON: "PR 7 is not open" });
    assert.match(refused, /— FAIL[\s\S]*Refused: PR 7 is not open/);
  });
});

describe("stage.yml — no release from here (#4761)", () => {
  it("starts no workflow and holds no actions: write — auto-deploy.yml is the only trigger", () => {
    assert.equal(stage.jobs["auto-deploy"], undefined);
    for (const [name, job] of Object.entries(stage.jobs)) {
      assert.notEqual(job.permissions?.actions, "write", name);
      const runs = (job.steps ?? []).map((s) => s.run ?? "").join("\n");
      assert.equal(runs.includes("gh workflow run"), false, name);
    }
  });
});

// --- #5284: a machine without a path to the stage ---
describe("5284, 5306: the second and the third machine", () => {
  const MAIN = { event_name: "push", ref: "refs/heads/main" };
  const DISPATCH = { event_name: "workflow_dispatch", ref: "refs/heads/ci/7-x" };

  /**
   * The run as GitHub starts it: a job without a status function in its `if` starts only
   * after `success()`, which is false as soon as one job BEFORE it, at any distance, failed,
   * was cancelled or was skipped. `ends` says how a started job ends (default: a success).
   */
  const play = (github, ends, { cancelled = false } = {}) => {
    const done = {};
    const ancestors = (name) =>
      [stage.jobs[name].needs ?? []].flat().flatMap((n) => [n, ...ancestors(n)]);
    const run = (name) => {
      if (done[name]) return;
      const needs = [stage.jobs[name].needs ?? []].flat();
      needs.forEach(run);
      const text = String(stage.jobs[name].if ?? "success()").replace(/^\$\{\{(.*)\}\}$/s, "$1");
      const condition = /\b(success|failure|cancelled|always)\(/.test(text) ? text : `success() && (${text})`;
      const starts = new Function(
        "needs", "github", "success", "cancelled", "always",
        // JS reads `a-b` as a subtraction, GitHub as one name. A missing output is "" there.
        `return ${condition.replace(/\bneeds((?:\.[A-Za-z_][\w-]*)+)/g, (_, p) => `(needs${p.split(".").slice(1).map((k) => `?.["${k}"]`).join("")} ?? "")`)}`,
      )(
        Object.fromEntries(needs.map((n) => [n, done[n]])),
        github,
        () => !cancelled && ancestors(name).every((n) => done[n].result === "success"),
        () => cancelled,
        () => true,
      );
      done[name] = starts
        ? { result: "success", outputs: {}, started: true, ...(ends[name] ?? {}) }
        : { result: "skipped", outputs: {}, started: false };
    };
    Object.keys(stage.jobs).forEach(run);
    return { done, started: Object.keys(done).filter((n) => done[n].started).sort() };
  };
  const LOST = { outputs: { unreachable: "true" } };
  const LOST_AT_LAST = { result: "failure", outputs: { unreachable: "true" } };
  const HEALTHY = ["converge", ...SUITE_JOBS, "verdict"].sort();

  it("a healthy run starts no second job, and nothing waits for one", () => {
    assert.deepEqual(play(MAIN, {}).started, HEALTHY);
    assert.deepEqual(play(DISPATCH, {}).started, ["slot-gate", ...SLOT_SUITE_JOBS, "slot-verdict"].sort());
  });

  it("a part without a path runs once more, alone, and the verdict waits for it", () => {
    for (const name of SUITE_JOBS)
      assert.deepEqual(play(MAIN, { [name]: LOST }).started, [...HEALTHY, again(name)].sort());
    for (const name of SLOT_SUITE_JOBS)
      assert.ok(play(DISPATCH, { [name]: LOST }).started.includes(again(name)));
    for (const name of [...SUITE_JOBS, ...SLOT_SUITE_JOBS]) {
      const verdict = stage.jobs[name.startsWith("slot-") ? "slot-verdict" : "verdict"];
      assert.ok(verdict.needs.includes(again(name)));
    }
  });

  it("a red, cancelled or timed-out part never runs again, whatever it handed over", () => {
    for (const [github, names] of [[MAIN, SUITE_JOBS], [DISPATCH, SLOT_SUITE_JOBS]])
      for (const name of names)
        for (const result of ["failure", "cancelled"])
          for (const outputs of [{}, LOST.outputs, { refused: "golden data too old" }])
            assert.equal(play(github, { [name]: { result, outputs } }).done[again(name)].started, false);
  });

  it("5306: a second job without a path, or in us-west-2, hands its work to a third; there is no fourth", () => {
    for (const [github, names] of [[MAIN, SUITE_JOBS], [DISPATCH, SLOT_SUITE_JOBS]])
      for (const name of names) {
        const { started } = play(github, { [name]: LOST, [again(name)]: LOST });
        assert.deepEqual(started.filter((n) => n.startsWith(name)), machines([name]));
        const verdict = stage.jobs[github === MAIN ? "verdict" : "slot-verdict"];
        assert.ok(verdict.needs.includes(third(name)));
        // Whatever the third one ends with, no other job starts.
        const lost = play(github, { [name]: LOST, [again(name)]: LOST, [third(name)]: LOST_AT_LAST });
        assert.deepEqual(lost.started, started);
      }
    for (const job of Object.values(stage.jobs))
      assert.doesNotMatch(String(job.if ?? ""), /suite-\w+-third|converge-third\.outputs\.unreachable/);
  });

  it("5306: a second job that did the work, failed, was cancelled or was refused starts no third", () => {
    for (const [github, names] of [[MAIN, SUITE_JOBS], [DISPATCH, SLOT_SUITE_JOBS]])
      for (const name of names)
        for (const end of [
          {},
          ...["failure", "cancelled"].flatMap((result) =>
            [{}, LOST.outputs, { refused: "golden data too old" }].map((outputs) => ({ result, outputs })),
          ),
        ])
          assert.equal(play(github, { [name]: LOST, [again(name)]: end }).done[third(name)].started, false, JSON.stringify(end));
    for (const result of ["failure", "cancelled"])
      for (const outputs of [{}, LOST.outputs])
        assert.equal(play(MAIN, { converge: LOST, "converge-again": { result, outputs } }).done["converge-third"].started, false);
  });

  it("5306: the parts follow the third converge, each with three machines of its own", () => {
    const ends = { converge: LOST, "converge-again": LOST };
    const { started } = play(MAIN, ends);
    assert.deepEqual(started, [...machines(["converge"]), ...SUITE_JOBS, "verdict"].sort());
    const all = play(MAIN, { ...ends, "suite-doors": LOST, "suite-doors-again": LOST }).started;
    assert.deepEqual(all, [...started, "suite-doors-again", "suite-doors-third"].sort());
  });

  it("a converge that started nothing runs on a second machine, and the parts follow it", () => {
    const { started, done } = play(MAIN, { converge: LOST });
    assert.deepEqual(started, [...HEALTHY, "converge-again"].sort());
    assert.ok(done["suite-doors"].started);
    // Both at once: the part has its own second machine then too.
    assert.ok(play(MAIN, { converge: LOST, "suite-doors": LOST }).started.includes("suite-doors-again"));
  });

  it("a converge that failed, or was cancelled, is not started again: its driver may be at work", () => {
    for (const result of ["failure", "cancelled"])
      for (const outputs of [{}, LOST.outputs])
        assert.deepEqual(play(MAIN, { converge: { result, outputs } }).started, ["converge"]);
  });

  it("no part starts after three converges without a path, and the last one keeps the word", () => {
    const lost = { converge: LOST, "converge-again": LOST };
    assert.deepEqual(play(MAIN, { ...lost, "converge-third": LOST_AT_LAST }).started, machines(["converge"]));
    assert.deepEqual(play(MAIN, { converge: LOST, "converge-again": { result: "failure" } }).started, ["converge", "converge-again"]);
    // Cancelled before it could write the status: the verdict closes it.
    const cancelled = { result: "cancelled" };
    assert.deepEqual(play(MAIN, { converge: LOST, "converge-again": cancelled }).started, ["converge", "converge-again", "verdict"]);
    assert.deepEqual(play(MAIN, { ...lost, "converge-third": cancelled }).started, [...machines(["converge"]), "verdict"]);
  });

  it("a cancelled run starts no other machine", () => {
    const ends = Object.fromEntries(machines(["converge", "suite-doors"]).map((n) => [n, LOST]));
    const { started } = play(MAIN, ends, { cancelled: true });
    assert.deepEqual(started.filter((n) => /-(again|third)$/.test(n) || n.startsWith("suite-")), []);
  });

  it("the second and the third job are the first one: steps, inputs, secrets, limit, rights and machine", () => {
    for (const name of ["converge", ...SUITE_JOBS, ...SLOT_SUITE_JOBS]) {
      const own = { needs: undefined, if: undefined };
      for (const other of [again(name), third(name)])
        assert.deepEqual({ ...stage.jobs[other], ...own }, { ...stage.jobs[name], ...own }, other);
    }
  });

  it("without a path no step but the closing ones runs", () => {
    for (const [name, id] of [["converge", "start"], ["suite-doors", "path"], ["slot-suite-doors", "path"]]) {
      const { steps } = stage.jobs[name];
      const after = steps.slice(steps.findIndex((s) => s.id === id) + 1);
      assert.ok(after.length > 3);
      for (const s of after)
        assert.ok(
          s.if === `steps.${id}.outputs.unreachable != 'true'` || /^(always|failure)\(\)/.test(s.if),
          `${name}: ${s.name ?? s.uses ?? s.run}`,
        );
    }
  });

  it("the part asks for the path before the checkout and the install", () => {
    for (const name of ["suite-doors", "slot-suite-doors"]) {
      const { steps, outputs } = stage.jobs[name];
      const at = steps.findIndex((s) => s.id === "path");
      assert.ok(at > 0 && at < steps.findIndex((s) => String(s.uses).startsWith("actions/checkout@")));
      assert.doesNotMatch(JSON.stringify(steps.slice(0, at + 1)), /secrets\./);
      assert.equal(outputs.unreachable, "${{ steps.path.outputs.unreachable || steps.suite.outputs.unreachable }}");
    }
  });

  /** A step for real; `bins` are stand-ins for the programs it calls. */
  const runStep = (step, { job, bins = {}, files = {}, env = {} }) => {
    const dir = mkdtempSync(path.join(tmpdir(), "stage-again-"));
    const file = (name) => path.join(dir, name);
    mkdirSync(file("bin"));
    for (const [name, body] of Object.entries(bins))
      writeFileSync(file(`bin/${name}`), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    for (const [name, body] of Object.entries({ "calls.log": "", env: "", output: "", ...files })) writeFileSync(file(name), body);
    const r = spawnSync("bash", ["-e", "-c", step.run], {
      cwd: dir,
      encoding: "utf8",
      timeout: 60_000,
      env: {
        ...process.env,
        PATH: `${file("bin")}${path.delimiter}${process.env.PATH}`,
        DIR: dir, RUNNER_TEMP: dir, GITHUB_JOB: job, GITHUB_OUTPUT: file("output"), GITHUB_ENV: file("env"),
        MACHINE: "machine: region westus3", STAGE_BASE_DOMAIN: "stage.example", ...env,
      },
    });
    const text = (name) => readFileSync(file(name), "utf8");
    return { status: r.status, out: r.stdout + r.stderr, output: text("output"), env: text("env"), calls: text("calls.log").trim().split("\n").filter(Boolean) };
  };

  const pathStep = suiteJob.steps.find((s) => s.id === "path");
  /** `curl` answers with the next [exit code, HTTP status]; the last one repeats. */
  const runPath = (job, ...answers) =>
    runStep(pathStep, {
      job,
      bins: {
        sleep: 'echo "sleep $1" >> "$DIR/calls.log"',
        curl: `n=$(grep -c ^curl "$DIR/calls.log"); echo "curl $*" >> "$DIR/calls.log"
answers=(${answers.map((a) => a.join(":")).join(" ")}); [ "$n" -lt ${answers.length} ] || n=${answers.length - 1}
printf '%03d' "\${answers[$n]#*:}"; exit "\${answers[$n]%:*}"`,
      },
    });

  it("any HTTP status is an answer: one request, no pause, the region in the log", () => {
    for (const status of [200, 401, 404, 500, 502, 503]) {
      const { status: rc, out, output, calls } = runPath("suite-doors", [0, status]);
      assert.equal(rc, 0, out);
      assert.equal(calls.length, 1);
      assert.equal(output, "");
      assert.equal(out, `machine: region westus3; stage: HTTP ${status} (attempt 1)\n`);
      assert.match(calls[0], /https:\/\/api-main\.stage\.example\/v1\/health$/);
    }
  });

  it("a reply whose body stalls or breaks off is an answer too", () => {
    for (const rc of [28, 56]) {
      const { status, out, output, calls } = runPath("suite-doors", [rc, 502]);
      assert.equal(status, 0, out);
      assert.equal(output, "");
      assert.equal(calls.length, 1);
      assert.match(out, /stage: HTTP 502 \(attempt 1\)/);
    }
  });

  it("one lost request does not move the part to another machine", () => {
    const { status, output, out } = runPath("suite-doors", [28, 0], [7, 0], [0, 401]);
    assert.equal(status, 0);
    assert.equal(output, "");
    assert.match(out, /HTTP 401 \(attempt 3\)/);
  });

  it("no answer within a minute: the first two jobs end green with the reason, the third red", () => {
    for (const [job, rc, line] of ["suite-doors", "slot-suite-staff"].flatMap((name) => [
      [name, 0, "warning"], [again(name), 0, "warning"], [third(name), 1, "error"],
    ])) {
      const { status, out, output, calls } = runPath(job, [28, 0]);
      assert.equal(status, rc, out);
      assert.equal(output, "unreachable=true\n");
      assert.match(out, /^machine: region westus3; stage: no answer in 4 attempts/m);
      assert.match(out, new RegExp(`^::${line}::`, "m"));
      const limit = Number(/--max-time (\d+)/.exec(calls[0])[1]);
      const pauses = calls.filter((c) => c.startsWith("sleep")).reduce((sum, c) => sum + Number(c.split(" ")[1]), 0);
      assert.ok(4 * limit + pauses <= 60, `${4 * limit + pauses} s`);
    }
  });

  it("an error of ours (a bad certificate) is not a lost path", () => {
    const { status, output, calls } = runPath("suite-doors", [60, 0]);
    assert.equal(status, 0);
    assert.equal(output, "");
    assert.equal(calls.length, 1);
  });

  const SUITES = [["suite-doors", stage.jobs["suite-doors"]], ["slot-suite-doors", stage.jobs["slot-suite-doors"]]];
  const runSuite = (job, definition, rc, part) => {
    const { run } = definition.steps.find((s) => s.id === "suite");
    // Not every machine that runs these tests has GNU time.
    return runStep({ run: run.replace(/\/usr\/bin\/time -v -o "[^"]+"/, "env") }, {
      job,
      bins: { node: `exit ${rc}`, free: "echo Mem: 1 1", sleep: "exec /bin/sleep 0.1" },
      files: { "part.json": part === undefined ? "" : JSON.stringify(part), "time.log": "", "mem.log": "1\n" },
      env: {
        REPORT_DIR: "report", PART: "doors", SHA: "a", SLOT: "pr-7", E2E_WORKERS: "4", GITHUB_STEP_SUMMARY: "/dev/null",
        PROJECT: "", GREP: "", NO_AXE: "", NO_LIVE: "", STAGE_SSH_USER: "u", STAGE_SSH_HOST: "h",
      },
    });
  };

  it("a path lost between that check and the first test counts too", () => {
    for (const [job, definition] of SUITES) {
      for (const [name, rc] of [[job, 0], [again(job), 0], [third(job), 2]]) {
        const { status, output, out } = runSuite(name, definition, 2, { refusal: "no answer", unreachable: true });
        assert.equal(status, rc, out);
        assert.match(output, /^unreachable=true$/m);
      }
    }
  });

  it("a refusal, a failed test, a crash or no result keep their exit code and hand no reason over", () => {
    for (const [job, definition] of SUITES)
      for (const [rc, part] of [
        [2, { refusal: "HTTP 401" }],
        [2, undefined],
        [1, { legs: [{ name: "suite", ok: false }] }],
        [1, { unreachable: true }],
        [0, { legs: [{ name: "suite", ok: true }] }],
        // #5306: a part that lost the stage in the middle of its tests is not handed over.
        [1, { lost: true, legs: [{ name: "suite", ok: false }] }],
      ]) {
        const { status, output, out } = runSuite(job, definition, rc, part);
        assert.equal(status, rc, out);
        assert.equal(output, "");
      }
  });

  it("the region comes from the file «Set up job» prints, and its absence stops nothing", () => {
    const step = suiteJob.steps.find((s) => s.name === "The region of this machine");
    const info = JSON.stringify([{ group: "Runner Image Provisioner", detail: "Hosted Compute Agent\nRegion: us-west-2\nCloud: x" }]);
    const found = runStep(step, { job: "converge-third", bins: { find: 'shift; /usr/bin/find "$DIR" "$@"' }, files: { ".setup_info": info } });
    assert.equal(found.status, 0, found.out);
    assert.equal(found.env, "MACHINE=machine: region us-west-2\n");
    const none = runStep(step, { job: "converge", bins: { find: "exit 1" } });
    assert.equal(none.status, 0, none.out);
    assert.equal(none.env, "MACHINE=machine: region unknown\n");
  });

  // --- #5291, #5306: a first or second job in us-west-2 hands its work over before it contacts the box ---
  const setupInfo = (region) =>
    JSON.stringify([{ group: "Runner Image Provisioner", detail: `Hosted Compute Agent\nVersion: 1\nRegion: ${region}\nCloud: x` }]);
  const SHA = "a".repeat(40);
  /** The values of the `env:` a step reads from a context. */
  const CONTEXT = { "${{ inputs.sha }}": SHA, "${{ inputs.slot }}": "pr-7" };

  /**
   * The job as its machine runs it, in `region` (undefined: no `.setup_info`): each step by
   * its own `if`, the text of each `run` for real, and the outputs and the environment they
   * leave. `ssh` makes no connection, `curl` gets a 401. Actions are only named. `until` is
   * the last step that runs.
   */
  const runJob = (name, region, { until } = {}) => {
    const dir = mkdtempSync(path.join(tmpdir(), "stage-region-"));
    const file = (f) => path.join(dir, f);
    for (const d of ["bin", "manifest", "machine"]) mkdirSync(file(d));
    const lib = "tools/deploy/lib/prod-ssh.sh";
    cpSync(fileURLToPath(new URL(`../../${lib}`, import.meta.url)), file(lib));
    writeFileSync(file(`manifest/images-${SHA}.json`), "MANIFEST");
    writeFileSync(file("calls.log"), "");
    if (region) writeFileSync(file("machine/.setup_info"), setupInfo(region));
    const log = (program) => `echo "${program} $*" >> "$DIR/calls.log"`;
    for (const [program, body] of Object.entries({
      find: 'shift; /usr/bin/find "$DIR/machine" "$@"',
      sleep: ":",
      gh: log("gh"),
      node: log("node"),
      curl: `${log("curl")}; printf 401`,
      ssh: `${log("ssh")}; cat > /dev/null; echo "ssh: connect to host box port 22: Connection timed out" >&2; exit 255`,
    }))
      writeFileSync(file(`bin/${program}`), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });

    const job = stage.jobs[name];
    const steps = {};
    const env = {};
    const ran = [];
    let out = "";
    let failed = false;
    for (const s of job.steps) {
      const text = String(s.if ?? "success()");
      const starts = new Function("steps", "env", "success", "failure", "cancelled", "always",
        `return ${/\b(success|failure|cancelled|always)\(/.test(text) ? text : `success() && (${text})`}`,
      )(
        new Proxy(steps, { get: (all, id) => all[id] ?? { outputs: {} } }),
        env, () => !failed, () => failed, () => false, () => true,
      );
      if (!starts) continue;
      ran.push(s.name ?? s.uses ?? s.run);
      if (s.run !== undefined) {
        writeFileSync(file("env"), "");
        writeFileSync(file("output"), "");
        const value = (v) => {
          const [, id, output] = /^\$\{\{ steps\.([\w-]+)\.outputs\.([\w-]+) \}\}$/.exec(v) ?? [];
          if (id) return steps[id]?.outputs[output] ?? "";
          return CONTEXT[v] ?? (String(v).includes("${{") ? "x" : String(v));
        };
        const values = Object.entries({ ...job.env, ...s.env }).map(([k, v]) => [k, value(v)]);
        const r = spawnSync("bash", ["-e", "-c", s.run], {
          cwd: dir,
          encoding: "utf8",
          timeout: 60_000,
          env: {
            ...process.env,
            PATH: `${file("bin")}${path.delimiter}${process.env.PATH}`,
            DIR: dir, RUNNER_TEMP: dir, SHA, STATUS_CONTEXT: "stage-suite", STAGE_SSH_USER: "deploy", STAGE_SSH_HOST: "192.0.2.1",
            GITHUB_JOB: name, GITHUB_REPOSITORY: "o/r", GITHUB_SERVER_URL: "https://github.com", GITHUB_RUN_ID: "1",
            GITHUB_OUTPUT: file("output"), GITHUB_ENV: file("env"), GITHUB_STEP_SUMMARY: file("summary"),
            ...Object.fromEntries(values), ...env,
            // The golden data outlast every part here.
            START_BY: "99999999999",
          },
        });
        out += r.stdout + r.stderr;
        failed ||= r.status !== 0;
        const pairs = (f) => readFileSync(file(f), "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]);
        Object.assign(env, Object.fromEntries(pairs("env")));
        if (s.id) steps[s.id] = { outputs: Object.fromEntries(pairs("output")) };
      }
      if (until && s.id === until) break;
    }
    const outputs = Object.fromEntries(
      Object.entries(job.outputs).map(([key, value]) => {
        const ids = [...value.matchAll(/steps\.([\w-]+)\.outputs\.([\w-]+)/g)];
        return [key, ids.map(([, id, output]) => steps[id]?.outputs[output]).find(Boolean) ?? ""];
      }),
    );
    const calls = readFileSync(file("calls.log"), "utf8").split("\n").filter(Boolean);
    return { result: failed ? "failure" : "success", outputs, out, ran, calls };
  };
  const FIRST_JOBS = ["converge", ...SUITE_JOBS, ...SLOT_SUITE_JOBS];
  const HANDING_JOBS = FIRST_JOBS.flatMap((name) => [name, again(name)]);
  /** The step in which a job first contacts the box. */
  const contact = (name) => (name.startsWith("converge") ? "start" : "path");
  const toBox = (calls) => calls.filter((c) => /^(ssh|curl) /.test(c));

  it("5291, 5306: a first or second job in us-west-2 ends green with `unreachable`, and contacts no box", () => {
    for (const name of HANDING_JOBS) {
      const { result, outputs, out, ran, calls } = runJob(name, "us-west-2");
      assert.equal(result, "success", out);
      assert.equal(outputs.unreachable, "true", name);
      assert.equal(outputs.report ?? "", "");
      // Neither the box, nor a commit status, nor a program of the repository, which is not there.
      assert.deepEqual(calls, [], name);
      assert.deepEqual(ran.filter((s) => /^(actions|pnpm|\.)\//.test(s)), [], name);
      assert.doesNotMatch(out, /::error::/);
    }
  });

  it("5291: the log gives the region as the reason, apart from a lost path", () => {
    for (const name of HANDING_JOBS) {
      const { out } = runJob(name, "us-west-2");
      assert.equal(out.match(/^machine: region /gm).length, 1, out);
      assert.match(out, /^machine: region us-west-2; stage: not asked, handed over by region$/m);
      assert.match(out, /^::warning::.*us-west-2/m);
      assert.doesNotMatch(out, /no path|no answer/);
    }
  });

  it("5306: the third job does the work in us-west-2 too, with the same checks", () => {
    for (const name of FIRST_JOBS) {
      const { outputs, out, calls } = runJob(third(name), "us-west-2", { until: contact(name) });
      assert.ok(toBox(calls).length > 0, name);
      assert.doesNotMatch(out, /by region/);
      assert.match(out, name === "converge" ? /^machine: region us-west-2; stage box over ssh: /m : /^machine: region us-west-2; stage: HTTP 401/m);
      // No box for the converge, an answer for a part.
      assert.equal(outputs.unreachable, name === "converge" ? "true" : "");
    }
    assert.equal(runJob("converge-third", "us-west-2").result, "failure");
  });

  it("5291: any other region, or one that cannot be read, is asked as before", () => {
    for (const region of ["westus3", "us-west-1", "us-west-20", "westus2", undefined])
      for (const name of ["converge", "suite-doors", "slot-suite-doors"].flatMap((n) => [n, again(n)])) {
        const { result, out, ran, calls } = runJob(name, region, { until: contact(name) });
        assert.equal(result, "success", out);
        assert.ok(toBox(calls).length > 0, `${name} in ${region}`);
        assert.match(out, new RegExp(`^machine: region ${region ?? "unknown"}; stage`, "m"));
        if (name.startsWith("converge")) {
          assert.ok(ran.includes("Commit status — pending") && ran.includes("Write the ssh key"));
          assert.equal(ran.filter((s) => s.startsWith("actions/")).length, 1);
        }
      }
  });

  it("5291: the region stands in one place of the workflow", () => {
    const code = read("stage.yml").split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    assert.equal(code.match(/us-west-2/g).length, 1);
  });

  /** The verdict over a played run: its `env:` from the jobs, the merge of the repository. */
  const mergedVerdict = (done, job, args) => {
    const s = stage.jobs[job].steps.find((x) => /suite-verdict\.mjs/.test(x.run ?? ""));
    const env = Object.fromEntries(
      Object.entries(s.env).flatMap(([key, value]) => {
        const m = /^\$\{\{ needs\.([\w-]+)\.(?:(result)|outputs\.([\w-]+)) \}\}$/.exec(value);
        return m ? [[key, (m[2] ? done[m[1]].result : done[m[1]].outputs[m[3]]) ?? ""]] : [];
      }),
    );
    const file = path.join(mkdtempSync(path.join(tmpdir(), "stage-merged-")), "verdict.json");
    const cli = fileURLToPath(new URL("../staging/suite-verdict.mjs", import.meta.url));
    execFileSync(process.execPath, [cli, "--out", file, ...args], { env: { ...process.env, ...env } });
    return JSON.parse(readFileSync(file, "utf8"));
  };
  const reportOf = (part, slot) =>
    encodePartResult({
      part, slot, sha: SHA, healthUrl: "u", axeNote: "a", legs: [{ name: "suite", ok: true }], live: [], verdict: {}, reports: { suite: { suites: [] } },
    });

  /** How GitHub lists the jobs of a played run on its commit. */
  const checkRuns = (done) =>
    Object.entries(done).map(([name, { result }]) => ({ name: `stage / ${name}`, status: "completed", conclusion: result, check_suite: { id: 1 } }));
  const gate = (done) =>
    classifyDeployCheckRuns(checkRuns(done), [
      { id: 1, name: "Main candidate", path: ".github/workflows/main-candidate.yml", event: "push", status: "completed", conclusion: "success", check_suite_id: 1 },
    ]);

  it("5291, 5306: converge and all parts handed over once or twice still end in one verdict over the last jobs", () => {
    for (const hops of [[again], [again, third]])
      for (const [github, names, job, slot, args] of [
        [MAIN, SUITE_JOBS, "verdict", "main", ["--expect-sha", SHA]],
        [DISPATCH, SLOT_SUITE_JOBS, "slot-verdict", "pr-7", []],
      ]) {
        const firsts = github === MAIN ? ["converge", ...names] : names;
        const handing = hops.length === 1 ? firsts : firsts.flatMap((n) => [n, again(n)]);
        const handedOver = Object.fromEntries(handing.map((n) => [n, runJob(n, "us-west-2")]));
        const reports = (of) =>
          Object.fromEntries(names.map((n, i) => [of(n), { outputs: { report: reportOf(PART_NAMES[i], slot) } }]));
        const { done, started } = play(github, { ...handedOver, ...reports(hops.at(-1)) });
        const rest = github === MAIN ? ["verdict"] : ["slot-gate", "slot-verdict"];
        assert.deepEqual(started, [...firsts, ...hops.flatMap((hop) => firsts.map(hop)), ...rest].sort());
        const merged = mergedVerdict(done, job, args);
        // The very verdict of a run in which the first jobs did the work.
        assert.deepEqual(merged, mergedVerdict(play(github, reports((n) => n)).done, job, args));
        if (github === DISPATCH) assert.equal(merged.ok, true);
        // The release gate reads every check-run: a handed-over job must hold nothing.
        const board = gate(done);
        assert.deepEqual([board.state, board.red], ["green", []]);
      }
  });

  it("5306: a second hand-over never counts as a pass: a third job that is missing, red or without a report is red", () => {
    for (const [github, names, job, slot] of [[MAIN, SUITE_JOBS, "verdict", "main"], [DISPATCH, SLOT_SUITE_JOBS, "slot-verdict", "pr-7"]]) {
      const good = Object.fromEntries(names.map((n, i) => [n, { outputs: { report: reportOf(PART_NAMES[i], slot) } }]));
      const [name] = names;
      for (const [end, why] of [
        [{ result: "skipped", outputs: {} }, /staff \(not run\)/],
        [{ result: "cancelled", outputs: {} }, /staff \(cancelled\)/],
        [{ result: "success", outputs: {} }, /staff \(no report\)/],
        [{ result: "failure", outputs: {} }, /staff \(no report\)/],
        [LOST_AT_LAST, /staff \(stage unreachable from the third machine\)/],
      ]) {
        const { done } = play(github, { ...good, [name]: LOST, [again(name)]: LOST, [third(name)]: end });
        const merged = mergedVerdict(done, job, []);
        assert.equal(merged.ok, false);
        assert.match(merged.description, why);
        if (end.result === "failure") assert.equal(gate(done).state, "red");
      }
    }
  });

  it("5291, 5306: a third machine without an answer is red after hand-overs by region too", () => {
    const converge = { converge: runJob("converge", "us-west-2"), "converge-again": runJob("converge-again", "us-west-2") };
    const last = runJob("converge-third", "us-west-2");
    assert.equal(last.result, "failure");
    assert.deepEqual(play(MAIN, { ...converge, "converge-third": last }).started, machines(["converge"]));
    // Its closing step writes the red status; the jobs before it wrote none.
    const status = last.calls.join("\n");
    assert.match(status, /state=failure .*description=stage unreachable from the third machine — converge not started/);
    for (const [github, names, job] of [[MAIN, SUITE_JOBS, "verdict"], [DISPATCH, SLOT_SUITE_JOBS, "slot-verdict"]]) {
      const ends = Object.fromEntries(
        names.flatMap((n) => [...[n, again(n)].map((j) => [j, runJob(j, "us-west-2")]), [third(n), LOST_AT_LAST]]),
      );
      const merged = mergedVerdict(play(github, ends).done, job, []);
      assert.equal(merged.ok, false);
      assert.equal(merged.description, "suite not run: stage unreachable from the third machine");
    }
  });

  it("5306: a report that cannot reach the box ends its upload within about a minute", () => {
    const { run } = stage.jobs["suite-doors"].steps.find((s) => s.name === "Ship the report to the box");
    const [, every, times] = /-o ServerAliveInterval=(\d+) -o ServerAliveCountMax=(\d+)/.exec(run);
    assert.ok(every * times <= 60);
  });
});
