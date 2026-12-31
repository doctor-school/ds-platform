import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import {
  BAKE_MINUTES,
  POST_SMOKE_PHASES,
  PRE_SWAP_PHASES,
  RED_STREAK,
  REHEARSAL_DETAIL,
  REHEARSAL_PREFIX,
  AUTO_ROLLBACK_PREFIX,
  ROLLBACK_PHASES,
  bakeEvidence,
  buildAutoRollbackNotice,
  classifiedMigrationsViaGit,
  decideAutoRollback,
  oneLine,
  parseArgs,
  probeHealth,
  reportTwoMachines,
  runAutoRollbackNotice,
  runBake,
} from "./auto-rollback.mjs";
import { DEPLOY_PLAN } from "./prod.mjs";

/**
 * #4650 — the automatic rollback after a release (release-cycle spec §10.12 item 2,
 * skill run-prod-deploy §4): the decision, the bake window, the notice.
 */
const SHA = "a".repeat(40);
const PREV = "b".repeat(40);
/** What `AbortSignal.timeout` makes fetch throw. */
const timeoutError = () =>
  Object.assign(new Error("The operation was aborted due to timeout"), {
    name: "TimeoutError",
  });

const decide = (over = {}) =>
  decideAutoRollback({
    sha: SHA,
    terminal: "failed",
    previousSha: PREV,
    failedPhase: "smoke",
    failedReason: "prod smoke RED (exit 1): failed probes api /v1/health",
    bakeResult: "skipped",
    bakeVerdict: "",
    bakeDetail: "",
    migrations: [],
    ...over,
  });

describe("the release phases", () => {
  it("place every DEPLOY_PLAN phase exactly once: pre-swap, rollback or post-smoke", () => {
    assert.deepEqual(
      [...PRE_SWAP_PHASES, ...ROLLBACK_PHASES, ...POST_SMOKE_PHASES],
      [...DEPLOY_PLAN],
    );
  });
});

describe("decideAutoRollback — a release that failed", () => {
  for (const phase of ROLLBACK_PHASES) {
    it(`rolls back to the previous SHA after a failure in ${phase}, the reason naming the phase and probe`, () => {
      const d = decide({ failedPhase: phase });
      assert.equal(d.action, "rollback");
      assert.equal(d.target, PREV);
      assert.match(
        d.text,
        new RegExp(
          `^автооткат: релиз ${SHA.slice(0, 12)} красный на шаге ${phase} — `,
        ),
      );
    });
  }

  it("the smoke's failed probe rides the reason", () => {
    assert.match(decide().text, /failed probes api \/v1\/health/);
  });

  for (const phase of [
    "boot-verify",
    "pull",
    "idp-core",
    "idp",
    "runtime-config-validate",
    "preflight",
  ]) {
    it(`does nothing after a pre-swap failure in ${phase} — prod is untouched`, () => {
      assert.deepEqual(decide({ failedPhase: phase }), {
        action: "none",
        target: "",
        text: "",
      });
    });
  }

  it("a failure in finish (after a green smoke) notifies, no rollback", () => {
    const d = decide({ failedPhase: "finish" });
    assert.equal(d.action, "notify");
    assert.match(d.text, /после зелёного smoke/);
  });

  it("an unnamed or unknown phase notifies, no rollback", () => {
    for (const failedPhase of ["", "mystery"]) {
      const d = decide({ failedPhase });
      assert.equal(d.action, "notify", failedPhase);
      assert.match(d.text, /не ясно, переключён ли прод/);
    }
  });

  it("a lost outcome (terminal unknown) notifies, no rollback", () => {
    const d = decide({ terminal: "unknown", failedPhase: "" });
    assert.equal(d.action, "notify");
    assert.match(d.text, /исход релиза .* неизвестен/);
  });

  it("a range carrying only additive migrations rolls back", () => {
    const d = decide({
      migrations: [
        { file: "0090_x.sql", hold: null },
        { file: "0091_y.sql", hold: null },
      ],
    });
    assert.equal(d.action, "rollback");
    assert.equal(d.target, PREV);
  });

  it("a contracting or unreadable migration holds the rollback for the owner and names it", () => {
    const d = decide({
      migrations: [
        { file: "0090_x.sql", hold: null },
        { file: "0091_drop.sql", hold: "DropStmt DROP TABLE x" },
      ],
    });
    assert.equal(d.action, "notify");
    assert.match(d.text, /^автооткат: релиз .* красный на шаге smoke/);
    assert.match(
      d.text,
      /миграция 0091_drop\.sql не аддитивна .* — откат кода после неё ждёт решения владельца/,
    );
    assert.equal(d.text.includes("0090_x.sql"), false);
  });

  it("the automatic reason carries the prefix the trigger reads", () => {
    const d = decide({});
    assert.equal(d.text.startsWith(AUTO_ROLLBACK_PREFIX), true);
  });

  it("an unreadable migration range holds too", () => {
    const d = decide({ migrations: null });
    assert.equal(d.action, "notify");
    assert.match(d.text, /не прочитаны/);
  });

  it("no previous SHA (or the same SHA) notifies — nothing to roll back to", () => {
    for (const previousSha of ["", "nope", SHA]) {
      const d = decide({ previousSha });
      assert.equal(d.action, "notify", previousSha);
      assert.match(d.text, /откатывать не на что/);
    }
  });
});

describe("decideAutoRollback — the bake window after a success", () => {
  const ok = { terminal: "succeeded", failedPhase: "", failedReason: "" };

  it("a red bake rolls back, the reason naming /v1/health and its last probe", () => {
    const d = decide({
      ...ok,
      bakeResult: "success",
      bakeVerdict: "red",
      bakeDetail: "/v1/health → 502 (3 probes in a row)",
    });
    assert.equal(d.action, "rollback");
    assert.equal(d.target, PREV);
    assert.match(
      d.text,
      new RegExp(
        `^автооткат: /v1/health красный в первые ${BAKE_MINUTES} минут после релиза ${SHA.slice(0, 12)} — /v1/health → 502`,
      ),
    );
  });

  it("a green bake, or none (an already-recorded success), does nothing", () => {
    assert.equal(
      decide({ ...ok, bakeResult: "success", bakeVerdict: "green" }).action,
      "none",
    );
    assert.equal(decide({ ...ok, bakeResult: "skipped" }).action, "none");
  });

  it("a bake job that failed or wrote no verdict notifies", () => {
    assert.equal(decide({ ...ok, bakeResult: "failure" }).action, "notify");
    assert.equal(
      decide({ ...ok, bakeResult: "success", bakeVerdict: "" }).action,
      "notify",
    );
  });

  it("a red bake over a migration holds", () => {
    const d = decide({
      ...ok,
      bakeResult: "success",
      bakeVerdict: "red",
      bakeDetail: "x",
      migrations: [{ file: "0090_x.sql", hold: "DropStmt DROP TABLE x" }],
    });
    assert.equal(d.action, "notify");
  });

  it("no terminal verdict (the start was refused) does nothing", () => {
    assert.equal(decide({ terminal: "" }).action, "none");
  });
});

describe("the bake window", () => {
  const clock = () => {
    let t = 0;
    return { now: () => t, sleep: async (ms) => void (t += ms) };
  };

  it("green when the window ends without RED_STREAK failures in a row", async () => {
    const c = clock();
    const seq = [true, false, false, true, false, false, true];
    let i = 0;
    const r = await runBake({
      sha: SHA,
      probe: async () => ({
        ok: seq[i++ % seq.length],
        answered: true,
        detail: "d",
      }),
      ...c,
      log: () => {},
    });
    assert.equal(r.verdict, "green");
    // 10 min at 30 s: the probe at t=0 plus one per interval up to the end.
    assert.equal(r.probes, BAKE_MINUTES * 2 + 1);
  });

  it("red on RED_STREAK failed answers in a row, naming the last", async () => {
    const c = clock();
    let n = 0;
    const r = await runBake({
      sha: SHA,
      probe: async () => {
        n += 1;
        return n < 4
          ? { ok: true, detail: "ok" }
          : { ok: false, answered: true, detail: `/v1/health → 502` };
      },
      ...c,
      log: () => {},
    });
    assert.equal(r.verdict, "red");
    assert.equal(r.probes, 3 + RED_STREAK);
    assert.equal(r.detail, `/v1/health → 502 (${RED_STREAK} probes in a row)`);
  });
});

/** #5267: a lost connection of one machine is not a broken release. */
describe("5267: an answer and a missing answer are different evidence", () => {
  const OK = { ok: true, answered: true, detail: "ok" };
  const BAD = { ok: false, answered: true, detail: "/v1/health → 502" };
  const LOST = {
    ok: false,
    answered: false,
    detail: "/v1/health unreachable (no answer in time)",
  };
  /** The window over a list of probes; past its end the last one repeats. */
  const bake = (probes, over = {}) => {
    let t = Date.parse("2026-12-30T10:59:34Z");
    let i = 0;
    return runBake({
      sha: SHA,
      probe: async () => probes[Math.min(i++, probes.length - 1)],
      now: () => t,
      sleep: async (ms) => void (t += ms),
      log: () => {},
      ...over,
    });
  };
  const second = (probes, over = {}) =>
    bake(probes, {
      second: true,
      region: "eastus",
      firstRegion: "us-west-2",
      ...over,
    });

  describe("the first machine", () => {
    it("three probes without an answer are unreachable, never red", async () => {
      for (const before of [[], [OK, OK], [OK, BAD, OK]]) {
        const r = await bake([...before, LOST]);
        assert.equal(r.verdict, "unreachable");
        assert.equal(r.probes, before.length + RED_STREAK);
        assert.match(r.detail, /no answer in time.*3 probes in a row/);
      }
    });

    it("one unhealthy answer among the three is red, wherever it stands, and is the one named", async () => {
      for (const probes of [
        [BAD, LOST, LOST],
        [LOST, BAD, LOST],
        [LOST, LOST, BAD],
        [BAD, BAD, BAD],
      ]) {
        const r = await bake(probes);
        assert.equal(r.verdict, "red");
        assert.equal(r.probes, RED_STREAK);
        assert.match(r.detail, /^\/v1\/health → 502 \(/);
      }
    });

    it("an unhealthy answer before a healthy one is not of the streak", async () => {
      assert.equal((await bake([BAD, OK, LOST])).verdict, "unreachable");
    });

    it("a healthy answer inside a no-answer streak starts the count again", async () => {
      const r = await bake([LOST, LOST, OK, LOST, LOST, OK]);
      assert.equal(r.verdict, "green");
    });
  });

  describe("the second machine", () => {
    it("a healthy window is green, a blip included", async () => {
      assert.equal((await second([OK])).verdict, "green");
      const r = await second([LOST, LOST, OK]);
      assert.equal(r.verdict, "green");
      assert.equal(r.probes, BAKE_MINUTES * 2 + 1);
    });

    it("an unhealthy answer is red by the rule of the first machine, in one region too", async () => {
      for (const probes of [[BAD], [LOST, LOST, BAD], [OK, BAD, LOST, LOST]])
        for (const region of ["eastus", "us-west-2", ""])
          assert.equal((await second(probes, { region })).verdict, "red");
    });

    it("no answer from its first probe on, in another region, is red: two observers agree", async () => {
      const r = await second([LOST]);
      assert.equal(r.verdict, "red");
      assert.equal(r.probes, RED_STREAK);
      assert.match(r.detail, /no answer in time/);
    });

    it("a region nobody could read counts as different, on either side and on both", async () => {
      for (const [region, firstRegion] of [
        ["", "us-west-2"],
        ["us-west-2", ""],
        ["", ""],
        [undefined, undefined],
      ])
        assert.equal(
          (await second([LOST], { region, firstRegion })).verdict,
          "red",
          `${region} / ${firstRegion}`,
        );
    });

    it("no answer in the region of the first machine is unconfirmed, and says so", async () => {
      const r = await second([LOST], { region: "us-west-2" });
      assert.equal(r.verdict, "unconfirmed");
      assert.match(r.detail, /both machines in us-west-2/);
    });

    it("a healthy answer, then a lost path: unconfirmed, whatever the regions", async () => {
      for (const region of ["eastus", "us-west-2", ""]) {
        const r = await second([OK, OK, LOST], { region });
        assert.equal(r.verdict, "unconfirmed", region);
        assert.match(r.detail, /healthy answers before/);
      }
    });
  });

  it("the result keeps the last error with its time, for the evidence line", async () => {
    const r = await bake([LOST]);
    assert.deepEqual(r.lastError, {
      detail: LOST.detail,
      at: "2026-12-30T11:00:34.000Z",
    });
    assert.equal(
      bakeEvidence({ region: "us-west-2", ...r }),
      "region us-west-2, probes 3, last error 2026-12-30T11:00:34.000Z: /v1/health unreachable (no answer in time)",
    );
    const blip = await second([LOST, OK]);
    assert.equal(blip.lastError.at, "2026-12-30T10:59:34.000Z");
    const healthy = await second([OK]);
    assert.equal(healthy.lastError, null);
    assert.equal(
      bakeEvidence({ region: "", ...healthy }),
      "region unknown, probes 21, no error up to 2026-12-30T11:09:34.000Z",
    );
  });

  it("a release that stands on two machines leaves a warning and summary lines with both", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "bake-")), "s.md");
    const report = (verdict, summaryFile = file) => {
      const logs = [];
      writeFileSync(file, "");
      reportTwoMachines({
        verdict,
        first: "FIRST",
        second: "SECOND",
        summaryFile,
        log: (l) => logs.push(l),
      });
      return { logs, summary: readFileSync(file, "utf8") };
    };
    for (const verdict of ["green", "unconfirmed"]) {
      const { logs, summary } = report(verdict);
      assert.equal(logs.length, 1);
      assert.match(logs[0], /^::warning::[^\n]*FIRST[^\n]*SECOND$/);
      assert.match(summary, /- first machine: FIRST\n- second machine: SECOND/);
    }
    // A rollback has its own notice.
    const red = report("red");
    assert.deepEqual(red.logs, []);
    assert.match(red.summary, /: red\n/);
    assert.equal(report("green", undefined).logs.length, 1);
  });

  describe("the decision", () => {
    const TWO = {
      terminal: "succeeded",
      failedPhase: "",
      failedReason: "",
      bakeResult: "success",
      bakeVerdict: "unreachable",
      bakeDetail: `${LOST.detail} (3 probes in a row)`,
      bakeRegion: "us-west-2",
      bakeAgainRegion: "eastus",
    };

    it("green on the second machine: the release stands, nothing runs", () => {
      const d = decide({
        ...TWO,
        bakeAgainResult: "success",
        bakeAgainVerdict: "green",
      });
      assert.deepEqual(d, { action: "none", target: "", text: "" });
    });

    it("red on the second machine rolls back, the reason naming what both saw, uncut", () => {
      for (const detail of [
        "/v1/health → 502 (3 probes in a row)",
        `/v1/health version=${"b".repeat(39)}… is not aaaaaaaaaaaa (3 probes in a row)`,
      ]) {
        const d = decide({
          ...TWO,
          bakeAgainResult: "success",
          bakeAgainVerdict: "red",
          bakeAgainDetail: detail,
        });
        assert.equal(d.action, "rollback");
        assert.equal(d.target, PREV);
        assert.ok(d.text.startsWith(AUTO_ROLLBACK_PREFIX), d.text);
        for (const part of [
          SHA.slice(0, 12),
          "us-west-2",
          "no answer in time",
          "eastus",
          detail,
        ])
          assert.ok(d.text.includes(part), `${part} in ${d.text}`);
      }
    });

    it("red on the second machine over a held or unread migration notifies", () => {
      for (const migrations of [
        [{ file: "0090_x.sql", hold: "DropStmt DROP TABLE x" }],
        null,
      ])
        assert.equal(
          decide({
            ...TWO,
            bakeAgainResult: "success",
            bakeAgainVerdict: "red",
            bakeAgainDetail: "x",
            migrations,
          }).action,
          "notify",
        );
    });

    it("the hold stays readable behind two long observations", () => {
      const long = `/v1/health → 502 ${"x".repeat(200)}`;
      const d = decide({
        ...TWO,
        bakeDetail: long,
        bakeAgainResult: "success",
        bakeAgainVerdict: "red",
        bakeAgainDetail: long,
        migrations: [{ file: "0091_drop.sql", hold: "y".repeat(200) }],
      });
      assert.match(
        d.text,
        /0091_drop\.sql не аддитивна .* ждёт решения владельца$/,
      );
    });

    it("unconfirmed, failed, cancelled, never run or without a verdict: a notice and no rollback", () => {
      for (const [bakeAgainResult, bakeAgainVerdict] of [
        ["success", "unconfirmed"],
        ["success", ""],
        ["success", "unreachable"],
        ["failure", ""],
        ["failure", "red"],
        ["failure", "green"],
        ["cancelled", ""],
        ["skipped", ""],
        ["", ""],
        [undefined, undefined],
      ]) {
        const d = decide({ ...TWO, bakeAgainResult, bakeAgainVerdict });
        const label = `${bakeAgainResult}/${bakeAgainVerdict}`;
        assert.equal(d.action, "notify", label);
        assert.match(d.text, /не подтвержд/, label);
        assert.match(d.text, /проверьте прод/, label);
        assert.match(d.text, /us-west-2/, label);
      }
    });

    it("a first job that broke after its verdict is never read as good", () => {
      for (const bakeResult of ["failure", "cancelled"])
        assert.equal(
          decide({ ...TWO, bakeResult, bakeAgainResult: "skipped" }).action,
          "notify",
        );
    });
  });

  it("the incident of 2026-12-30: three time-outs, a healthy second machine, no rollback", async () => {
    const timeout = async () => {
      throw timeoutError();
    };
    const healthy = async () => ({
      status: 200,
      text: async () => JSON.stringify({ status: "ok", version: SHA }),
    });
    const probeBy = (fetchImpl) => (sha) => probeHealth({ sha, fetchImpl });
    const first = await bake([], { probe: probeBy(timeout) });
    assert.equal(first.verdict, "unreachable");
    const again = await second([], { probe: probeBy(healthy) });
    assert.equal(again.verdict, "green");
    const d = decide({
      terminal: "succeeded",
      bakeResult: "success",
      bakeVerdict: first.verdict,
      bakeDetail: first.detail,
      bakeAgainResult: "success",
      bakeAgainVerdict: again.verdict,
      bakeAgainDetail: again.detail,
    });
    assert.equal(d.action, "none");
  });

  it("the new flags belong to their commands; --second takes a boolean", () => {
    const flags = ["--region", "a", "--first-region", "", "--first-seen", "x"];
    assert.equal(
      parseArgs(["bake", "--sha", SHA, "--second", "true", ...flags]).error,
      undefined,
    );
    assert.equal(
      parseArgs(["bake", "--sha", SHA, "--second", ""]).error,
      undefined,
    );
    assert.match(
      parseArgs(["bake", "--sha", SHA, "--second", "yes"]).error,
      /--second must be true or false/,
    );
    assert.match(
      parseArgs(["decide", "--sha", SHA, "--second", "true"]).error,
      /does not take --second/,
    );
  });
});

describe("probeHealth", () => {
  const res = (status, body) => async () => ({
    status,
    text: async () => body,
  });

  it("green only on 200, status ok and the released SHA", async () => {
    const ok = await probeHealth({
      sha: SHA,
      fetchImpl: res(200, JSON.stringify({ status: "ok", version: SHA })),
    });
    assert.equal(ok.ok, true);
  });

  it("red on a non-200, a non-JSON body, status not ok, another version, or no answer", async () => {
    const cases = [
      [res(502, ""), /→ 502/],
      [res(200, "<html>"), /not JSON/],
      [
        res(200, JSON.stringify({ status: "degraded", version: SHA })),
        /status=degraded/,
      ],
      [
        res(200, JSON.stringify({ status: "ok", version: PREV })),
        /version=b{40} is not a{12}/,
      ],
      [res(200, JSON.stringify({ status: "ok" })), /version=\(absent\)/],
      [
        async () => {
          throw new Error("ECONNREFUSED");
        },
        /unreachable \(ECONNREFUSED\)/,
      ],
    ];
    for (const [fetchImpl, re] of cases) {
      const r = await probeHealth({ sha: SHA, fetchImpl });
      assert.equal(r.ok, false);
      assert.match(r.detail, re);
    }
  });

  it("5267: every completed reply is an answer, a healthy one too", async () => {
    for (const fetchImpl of [
      res(200, JSON.stringify({ status: "ok", version: SHA })),
      res(502, ""),
      res(401, ""),
      res(200, "<html>"),
      res(200, "null"),
      res(200, JSON.stringify({ status: "degraded", version: SHA })),
      res(200, JSON.stringify({ status: "ok", version: PREV })),
    ])
      assert.equal((await probeHealth({ sha: SHA, fetchImpl })).answered, true);
  });

  it("5267: no connection, a time-out and a reply that broke off are no answer, the cause named", async () => {
    const failed = (code) =>
      Object.assign(new TypeError("fetch failed"), { cause: { code } });
    const timeout = timeoutError();
    const lost = (e) => async () => {
      throw e;
    };
    const broke = (e) => async () => ({ status: 200, text: lost(e) });
    for (const [fetchImpl, re] of [
      [lost(failed("ECONNRESET")), /unreachable \(fetch failed: ECONNRESET\)/],
      [lost(timeout), /unreachable \(no answer in time\)/],
      [broke(failed("UND_ERR_SOCKET")), /broke off \(.*UND_ERR_SOCKET\)/],
      [broke(timeout), /broke off \(no answer in time\)/],
    ]) {
      const r = await probeHealth({ sha: SHA, fetchImpl });
      assert.deepEqual([r.ok, r.answered], [false, false]);
      assert.match(r.detail, re);
    }
  });
});

describe("classifiedMigrationsViaGit", () => {
  const git = (cwd, ...args) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const repo = () => {
    const dir = mkdtempSync(path.join(tmpdir(), "auto-rb-git-"));
    git(dir, "init", "-q");
    git(dir, "config", "user.email", "t@example.test");
    git(dir, "config", "user.name", "t");
    git(dir, "config", "commit.gpgsign", "false");
    writeFileSync(path.join(dir, "a.txt"), "1");
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "base");
    return { dir, base: git(dir, "rev-parse", "HEAD") };
  };
  const commit = (dir, files, msg) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), text);
    }
    git(dir, "add", ".");
    git(dir, "commit", "-qm", msg);
    return git(dir, "rev-parse", "HEAD");
  };

  it("classifies each api migration of the range at the target SHA: additive passes, contracting holds", async () => {
    const { dir, base } = repo();
    const additive = commit(
      dir,
      {
        "apps/api/drizzle/0090_x.sql": "CREATE TABLE x ();",
        "apps/api/drizzle/meta/_journal.json": "{}",
        "a.txt": "2",
      },
      "additive",
    );
    assert.deepEqual(
      await classifiedMigrationsViaGit({ from: base, to: additive, cwd: dir }),
      [{ file: "0090_x.sql", hold: null }],
    );
    const contracting = commit(
      dir,
      { "apps/api/drizzle/0091_drop.sql": "DROP TABLE x;" },
      "contracting",
    );
    const r = await classifiedMigrationsViaGit({
      from: base,
      to: contracting,
      cwd: dir,
    });
    assert.deepEqual(
      r.map((m) => m.file),
      ["0090_x.sql", "0091_drop.sql"],
    );
    assert.equal(r[0].hold, null);
    assert.match(r[1].hold, /DROP TABLE x/);
    assert.deepEqual(
      await classifiedMigrationsViaGit({
        from: additive,
        to: additive,
        cwd: dir,
      }),
      [],
    );
  });

  it("a held migration follows its register entry committed at the released SHA (#4704)", async () => {
    const { dir, base } = repo();
    const register = (entry) => ({
      "apps/api/migration-review.json": JSON.stringify(
        entry ? { "0091_drop.sql": entry } : {},
      ),
    });
    const drop = { "apps/api/drizzle/0091_drop.sql": "DROP TABLE x;" };
    const decideAt = async (to) => {
      const migrations = await classifiedMigrationsViaGit({
        from: base,
        to,
        cwd: dir,
      });
      return {
        migrations,
        d: decide({ previousSha: base, sha: to, migrations }),
      };
    };
    // No entry: holds as the classifier says.
    let r = await decideAt(commit(dir, { ...drop, ...register(null) }, "none"));
    assert.equal(r.d.action, "notify");
    assert.match(r.migrations[0].hold, /DROP TABLE x/);
    // safe: treated as additive — rolls back.
    r = await decideAt(
      commit(
        dir,
        register({ verdict: "safe", reason: "x is unread since 0080" }),
        "safe",
      ),
    );
    assert.deepEqual(r.migrations, [
      { file: "0091_drop.sql", hold: null, safe: "x is unread since 0080" },
    ]);
    assert.equal(r.d.action, "rollback");
    // rollback-unsafe and destroys-data: hold, the verdict named.
    for (const entry of [
      { verdict: "rollback-unsafe", reason: "the old code reads x" },
      {
        verdict: "destroys-data",
        reason: "x goes with its rows",
        ownerQuote: "удаляй x",
        ownerQuoteSource: "PR #1 comment",
      },
    ]) {
      r = await decideAt(commit(dir, register(entry), entry.verdict));
      assert.equal(r.d.action, "notify");
      assert.match(
        r.migrations[0].hold,
        new RegExp(`${entry.verdict} — ${entry.reason}`),
      );
    }
    // An invalid entry is no decision: the classifier's hold stands.
    r = await decideAt(
      commit(dir, register({ verdict: "safe", reason: "tbd" }), "placeholder"),
    );
    assert.equal(r.d.action, "notify");
    assert.match(r.migrations[0].hold, /DROP TABLE x/);
    // The working tree's register is never read: only the released SHA's.
    writeFileSync(
      path.join(dir, "apps/api/migration-review.json"),
      JSON.stringify({
        "0091_drop.sql": {
          verdict: "safe",
          reason: "uncommitted, never committed",
        },
      }),
    );
    r = await decideAt(git(dir, "rev-parse", "HEAD"));
    assert.equal(r.d.action, "notify");
  });

  // The clone of the job (#5161): files over 16 KB of a commit behind `main` are
  // downloaded on demand. `drops` = how many downloads the server cuts first.
  const partialClone = async ({ drops, sql = "DROP TABLE x;" }) => {
    const { dir: origin, base } = repo();
    git(origin, "config", "uploadpack.allowFilter", "true");
    git(origin, "config", "uploadpack.allowAnySHA1InWant", "true");
    const register = "apps/api/migration-review.json";
    const entry = (reason) =>
      JSON.stringify({
        "0091_drop.sql": { verdict: "safe", reason },
        "0001_pad.sql": { verdict: "safe", reason: "p".repeat(20_000) },
      });
    const released = commit(
      origin,
      {
        "apps/api/drizzle/0091_drop.sql": sql,
        [register]: entry("x is unread since 0080"),
      },
      "released",
    );
    commit(origin, { [register]: entry("changed later on main") }, "main");
    const root = mkdtempSync(path.join(tmpdir(), "auto-rb-partial-"));
    const dir = path.join(root, "clone");
    git(
      root,
      "clone",
      "-q",
      "--filter=blob:limit=16k",
      `file://${origin}`,
      dir,
    );
    writeFileSync(
      path.join(root, "upload-pack"),
      `#!/usr/bin/env bash\necho x >> "${root}/downloads"\n[ "$(wc -l < "${root}/downloads")" -gt ${drops} ] || exit 1\nexec git-upload-pack "$@"\n`,
      { mode: 0o755 },
    );
    git(
      dir,
      "config",
      "remote.origin.uploadpack",
      path.join(root, "upload-pack"),
    );
    const at = (cwd) =>
      classifiedMigrationsViaGit({
        from: base,
        to: released,
        cwd,
        pause: () => {},
      });
    const migrations = await at(dir);
    return {
      local: await at(origin),
      migrations,
      d: decide({ previousSha: base, sha: released, migrations }),
      downloads: () =>
        readFileSync(path.join(root, "downloads"), "utf8").trim().split("\n")
          .length,
    };
  };

  it("5161: a register that differs from main's is downloaded again after a lost connection: the decision of a local file", async () => {
    const r = await partialClone({ drops: 1 });
    assert.deepEqual(r.local, [
      { file: "0091_drop.sql", hold: null, safe: "x is unread since 0080" },
    ]);
    assert.deepEqual(r.migrations, r.local);
    assert.equal(r.d.action, "rollback");
    assert.equal(r.downloads(), 2);
  });

  it("5161: a register that cannot be downloaded is named in the notice, never called a held migration", async () => {
    const r = await partialClone({ drops: 99 });
    assert.equal(r.downloads(), 3);
    assert.equal(r.d.action, "notify");
    assert.match(r.d.text, /решение по миграции 0091_drop\.sql не прочитано/);
    assert.match(r.d.text, /migration-review\.json/);
    assert.doesNotMatch(r.d.text, /не аддитивна/);
  });

  it("5161: an additive migration rolls back without the register", async () => {
    const r = await partialClone({ drops: 99, sql: "CREATE TABLE x ();" });
    assert.equal(r.d.action, "rollback");
  });

  it("a modified shipped migration holds; a classifier that cannot load holds", async () => {
    const { dir } = repo();
    const from = commit(
      dir,
      { "apps/api/drizzle/0090_x.sql": "CREATE TABLE x ();" },
      "shipped",
    );
    const to = commit(
      dir,
      { "apps/api/drizzle/0090_x.sql": "CREATE TABLE x (a int);" },
      "edited",
    );
    const [edited] = await classifiedMigrationsViaGit({ from, to, cwd: dir });
    assert.match(edited.hold, /modified/);
    const to2 = commit(
      dir,
      { "apps/api/drizzle/0091_y.sql": "CREATE TABLE y ();" },
      "new",
    );
    const [, unread] = await classifiedMigrationsViaGit({
      from,
      to: to2,
      cwd: dir,
      classify: async () => {
        throw new Error("no parser");
      },
    });
    assert.match(unread.hold, /не прочитана — no parser/);
  });

  // The parser is loaded on the first classification only (migration-guard
  // loadParser); deploy-prod.yml's install of it may fail and the decision runs anyway.
  const noParser = (calls) => async () => {
    calls.push(1);
    const e = new Error(
      "Cannot find package '@libpg-query/parser' imported from migration-guard.mjs",
    );
    e.code = "ERR_MODULE_NOT_FOUND";
    throw e;
  };

  it("an app-only range never loads the parser: with its import failing, the release still rolls back", async () => {
    const { dir, base } = repo();
    const to = commit(dir, { "apps/api/src/x.ts": "export {};" }, "app only");
    const calls = [];
    const migrations = await classifiedMigrationsViaGit({
      from: base,
      to,
      cwd: dir,
      classify: noParser(calls),
    });
    assert.deepEqual(calls, []);
    const d = decide({ previousSha: base, sha: to, migrations });
    assert.equal(d.action, "rollback");
    assert.equal(d.target, base);
  });

  it("a migration range whose parser import fails is unreadable — notify, no rollback", async () => {
    const { dir, base } = repo();
    const to = commit(
      dir,
      { "apps/api/drizzle/0090_x.sql": "CREATE TABLE x ();" },
      "migration",
    );
    const calls = [];
    const migrations = await classifiedMigrationsViaGit({
      from: base,
      to,
      cwd: dir,
      classify: noParser(calls),
    });
    assert.equal(calls.length, 1);
    const d = decide({ previousSha: base, sha: to, migrations });
    assert.equal(d.action, "notify");
    assert.match(d.text, /0090_x\.sql не аддитивна \(не прочитана/);
  });

  it("an unknown SHA (git cannot tell) is null — the decision holds", async () => {
    const { dir, base } = repo();
    assert.equal(
      await classifiedMigrationsViaGit({
        from: "c".repeat(40),
        to: base,
        cwd: dir,
      }),
      null,
    );
  });
});

describe("the rollback rehearsal (#4694, rehearse_rollback)", () => {
  it("the bake short-circuits red without a single probe, in one log line", async () => {
    const logs = [];
    const r = await runBake({
      sha: SHA,
      rehearse: true,
      probe: async () => assert.fail("a rehearsal probes nothing"),
      sleep: async () => assert.fail("a rehearsal waits for nothing"),
      log: (l) => logs.push(l),
    });
    assert.deepEqual(r, {
      verdict: "red",
      detail: REHEARSAL_DETAIL,
      probes: 0,
    });
    assert.equal(REHEARSAL_DETAIL, "rehearsal (rehearse_rollback)");
    assert.equal(logs.length, 1);
    assert.match(logs[0], /rehears/);
  });

  it("the rehearsal's red bake rolls back with a reason that says it is a rehearsal", () => {
    const d = decide({
      terminal: "succeeded",
      failedPhase: "",
      failedReason: "",
      bakeResult: "success",
      bakeVerdict: "red",
      bakeDetail: REHEARSAL_DETAIL,
      rehearse: true,
    });
    assert.equal(d.action, "rollback");
    assert.equal(d.target, PREV);
    assert.equal(REHEARSAL_PREFIX, "репетиция автоотката:");
    assert.ok(d.text.startsWith(`${REHEARSAL_PREFIX} `), d.text);
    assert.match(d.text, new RegExp(SHA.slice(0, 12)));
    assert.match(d.text, /rehearse_rollback/);
  });

  it("a real post-swap failure during a rehearsal release stays a real automatic rollback", () => {
    const d = decide({ rehearse: true });
    assert.equal(d.action, "rollback");
    assert.ok(d.text.startsWith(AUTO_ROLLBACK_PREFIX), d.text);
  });

  it("the notice of a rehearsal says so in its first line", () => {
    const text = buildAutoRollbackNotice({
      sha: SHA,
      action: "rollback",
      target: PREV,
      text: `${REHEARSAL_PREFIX} x`,
      dispatch: "success",
    });
    assert.match(
      text,
      new RegExp(
        `^репетиция автоотката прода: запущен откат с ${SHA.slice(0, 12)} на ${PREV.slice(0, 12)}`,
      ),
    );
    assert.match(
      buildAutoRollbackNotice({
        sha: SHA,
        action: "rollback",
        target: PREV,
        text: `${REHEARSAL_PREFIX} x`,
        dispatch: "failure",
      }),
      /^репетиция автоотката прода не запустилась/,
    );
  });

  it("bake and decide take --rehearse true|false|empty, nothing else", () => {
    assert.deepEqual(
      parseArgs(["bake", "--sha", SHA, "--rehearse", "true"]).flags,
      {
        sha: SHA,
        rehearse: "true",
      },
    );
    for (const v of ["false", ""]) {
      assert.equal(
        parseArgs(["decide", "--sha", SHA, "--rehearse", v]).error,
        undefined,
        v,
      );
    }
    assert.match(
      parseArgs(["bake", "--sha", SHA, "--rehearse", "yes"]).error,
      /--rehearse must be true or false/,
    );
    assert.match(
      parseArgs(["notice", "--sha", SHA, "--rehearse", "true"]).error,
      /does not take --rehearse/,
    );
  });
});

describe("the notice", () => {
  it("a dispatched rollback names both SHAs and that the outcome follows", () => {
    const text = buildAutoRollbackNotice({
      sha: SHA,
      action: "rollback",
      target: PREV,
      text: "автооткат: x",
      dispatch: "success",
    });
    assert.equal(
      text,
      `автооткат прода: запущен откат с ${SHA.slice(0, 12)} на ${PREV.slice(0, 12)} — итог придёт отдельным сообщением «откат прода»\nавтооткат: x`,
    );
  });

  it("a failed dispatch asks for a manual rollback", () => {
    const text = buildAutoRollbackNotice({
      sha: SHA,
      action: "rollback",
      target: PREV,
      text: "x",
      dispatch: "failure",
    });
    assert.match(
      text,
      /^автооткат прода не запустился .* нужен ручной откат на b{12}\nx$/,
    );
  });

  it("a hold says no rollback runs", () => {
    assert.equal(
      buildAutoRollbackNotice({
        sha: SHA,
        action: "notify",
        target: "none",
        text: "why",
        dispatch: "skipped",
      }),
      `автооткат прода не выполняется (релиз ${SHA.slice(0, 12)})\nwhy`,
    );
  });

  it("posts through the webhook; none configured is skipped green", async () => {
    const posts = [];
    const logs = [];
    await runAutoRollbackNotice({
      webhook: "",
      post: async (a) => posts.push(a),
      log: (l) => logs.push(l),
      sha: SHA,
      action: "notify",
      text: "w",
    });
    assert.equal(posts.length, 0);
    assert.match(logs[0], /not configured/);
    await runAutoRollbackNotice({
      webhook: "https://hook",
      post: async (a) => posts.push(a),
      log: () => {},
      sha: SHA,
      action: "notify",
      text: "w",
    });
    assert.equal(posts[0].webhook, "https://hook");
    assert.match(posts[0].text, /не выполняется/);
  });
});

describe("parseArgs and oneLine", () => {
  it("admits each command's flags only and a full SHA", () => {
    assert.deepEqual(parseArgs(["bake", "--sha", SHA]), {
      command: "bake",
      flags: { sha: SHA },
    });
    assert.match(
      parseArgs(["bake", "--sha", SHA, "--x", "1"]).error,
      /does not take --x/,
    );
    assert.match(parseArgs(["nope"]).error, /unknown command/);
    assert.match(parseArgs(["bake", "--sha", "abc"]).error, /full 40-hex/);
    assert.deepEqual(
      parseArgs(["decide", "--sha", SHA, "--previous-sha", ""]).flags,
      { sha: SHA, "previous-sha": "" },
    );
  });

  it("flattens control characters and bounds the text", () => {
    assert.equal(oneLine("a\nb\t\u0007c"), "a b c");
    assert.equal(oneLine("x".repeat(300)).length, 200);
  });
});
