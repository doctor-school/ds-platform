import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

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
    assert.deepEqual(withStage, ["converge", ...SUITE_JOBS].sort());
    const withStagePr = Object.entries(stage.jobs)
      .filter(([, job]) => environmentOf(job) === "stage-pr")
      .map(([name]) => name);
    assert.deepEqual(withStagePr.sort(), [...SLOT_SUITE_JOBS].sort());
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
    // #5178: the same as the implied `success()`, for the images alone.
    assert.equal(caller.jobs.stage.if, "${{ !cancelled() && needs.images.result == 'success' }}");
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
    for (const name of SUITE_JOBS) assert.equal(stage.jobs[name].needs, "converge");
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
    const pairs = ["admin", "committee"].flatMap((actor) => [
      [`DS_STAGE_AGENT_${actor.toUpperCase()}_PASSWORD`, `stage_suite_${actor}_password`],
      [`DS_STAGE_AGENT_${actor.toUpperCase()}_TOTP_SECRET`, `stage_suite_${actor}_totp`],
    ]);
    for (const [key] of pairs) {
      assert.equal(suite.env[key], "$" + "{{ secrets." + key + " }}");
    }
    assert.deepEqual(commands.slice(0, 5), [
      ...pairs.map(([key, local]) => `declare +x ${local}="$${key}"`),
      `unset ${pairs.map(([key]) => key).join(" ")}`,
    ]);
    const launch = commands.findIndex((line) => line.startsWith("/usr/bin/time "));
    assert.ok(launch > 5, "the credentials must leave the ambient environment before launch");
    assert.deepEqual(
      commands.slice(launch - pairs.length, launch),
      pairs.map(([key, local]) => `${key}="$${local}" \\`),
    );
    const status = commands.indexOf("rc=$?");
    assert.ok(status > launch);
    assert.equal(commands[status + 1], `unset ${pairs.map(([, local]) => local).join(" ")}`);
    const copies = commands.filter((line) => /DS_STAGE_AGENT_(ADMIN|COMMITTEE)_|stage_suite_(admin|committee)_/.test(line));
    assert.equal(copies.length, 10, "no other command references a staff credential");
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
      assert.deepEqual(inFile.sort(), [...names].sort(), "a job without a part, or a part without a job");
      for (const name of names) assert.deepEqual(stage.jobs[name], definition, name);
      assert.equal(definition["timeout-minutes"], PART_LIMIT_MINUTES);
      assert.equal(definition.strategy, undefined);
      const run = definition.steps.find((s) => s.id === "suite").run;
      assert.match(run, /--part "\$PART" --part-result "\$RUNNER_TEMP\/part\.json"/);
      // The part is the job's own name.
      const naming = definition.steps.find((s) => s.name === "Name the part and its report dir");
      for (const [at, name] of names.entries()) {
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
    assert.deepEqual([...verdict.needs].sort(), ["converge", ...SUITE_JOBS].sort());
    assert.equal(verdict.if, "always() && needs.converge.result == 'success'");
    assert.equal(environmentOf(verdict), undefined);
    const writers = Object.entries(stage.jobs)
      .filter(([, job]) => (job.steps ?? []).some((s) => /\/statuses\//.test(s.run ?? "")))
      .map(([name]) => name);
    assert.deepEqual(writers.sort(), ["converge", "verdict"]);
    for (const name of SUITE_JOBS) assert.equal(stage.jobs[name].permissions.statuses, undefined);
    const { env } = verdict.steps.find((s) => s.id === "merge");
    for (const name of PART_NAMES) {
      const key = name.toUpperCase();
      assert.equal(env[`PART_${key}`], `\${{ needs.suite-${name}.result }}`);
      assert.equal(env[`REPORT_${key}`], `\${{ needs.suite-${name}.outputs.report }}`);
      assert.equal(env[`REFUSED_${key}`], `\${{ needs.suite-${name}.outputs.refused }}`);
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
    const { status, sent } = runVerdict({ PART_STAFF: "cancelled", PART_DOORS: "cancelled", PART_CONTENT: "cancelled" });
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
  const runStart = (...replies) => {
    const dir = mkdtempSync(path.join(tmpdir(), "stage-start-"));
    const file = (name) => path.join(dir, name);
    for (const name of ["bin", "manifest", "temp"]) mkdirSync(file(name));
    const lib = "tools/deploy/lib/prod-ssh.sh";
    cpSync(fileURLToPath(new URL(`../../${lib}`, import.meta.url)), file(lib));
    writeFileSync(file(`manifest/images-${SHA}.json`), "MANIFEST");
    writeFileSync(file("sleep.log"), "");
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
        STAGE_SSH_USER: "deploy",
        STAGE_SSH_HOST: "192.0.2.1",
        RUNNER_TEMP: "temp",
      },
    });
    const lines = (name) => readFileSync(file(name), "utf8").trim().split("\n").filter(Boolean);
    return { status: r.status, out: r.stdout + r.stderr, calls: lines("ssh.log"), sleeps: lines("sleep.log").map(Number) };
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
    assert.equal(checks.length, 1);
    const steps = stage.jobs.converge.steps;
    const at = steps.findIndex((s) => s.id === "golden");
    assert.ok(at > steps.findIndex((s) => s.name === "Poll the driver until it is terminal"));
    assert.equal(golden().if, undefined);
    for (const output of ["start-by", "repeat"])
      assert.equal(stage.jobs.converge.outputs[output], `\${{ steps.golden.outputs.${output} }}`);
  });

  it("5178: a part refuses a start the golden data would not outlast: a long queue, or a re-run alone", () => {
    const fresh = suiteJob.steps[0];
    assert.equal(fresh.id, "fresh", "before anything else of the job");
    assert.equal(fresh.env.START_BY, "${{ needs.converge.outputs.start-by }}");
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
    assert.deepEqual([...slotVerdict.needs].sort(), ["slot-gate", ...SLOT_SUITE_JOBS].sort());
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
