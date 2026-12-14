// The stage-box timer that starts the desk workflow (#4726): the dispatch script
// against a local API double through the real curl, the units' contract, and the
// remote script the installer renders. Nothing here reaches a box or GitHub.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  SCRIPT_PATH,
  TOKEN_PATH,
  installScript,
  parseArgs,
  readToken,
} from "./timer/install.mjs";

const TOKEN = "github_pat_SYNTHETIC0000000000_test";
const file = (name) =>
  readFileSync(new URL(`./timer/${name}`, import.meta.url), "utf8").replaceAll(
    "\r\n",
    "\n",
  );
const DISPATCH = fileURLToPath(
  new URL("./timer/ds-team-desk-dispatch", import.meta.url),
);

function which(name) {
  try {
    return execFileSync("sh", ["-c", `command -v ${name}`], {
      encoding: "utf8",
    }).trim();
  } catch {
    return "";
  }
}
const CURL = which("curl");

describe(
  "ds-team-desk-dispatch",
  { skip: !CURL && "needs sh and curl" },
  () => {
    let dir;
    before(() => {
      dir = mkdtempSync(join(tmpdir(), "desk-dispatch-"));
      writeFileSync(join(dir, "github-token"), `${TOKEN}\n`);
      // The shim records curl's argument list, then runs the real curl against the
      // double with a short retry delay; the script itself has no test hook.
      writeFileSync(
        join(dir, "curl"),
        [
          "#!/bin/sh",
          'printf "%s\\n" "$@" >>"$ARGV_LOG"',
          'for a in "$@"; do',
          "  shift",
          '  case "$a" in https://api.github.com/*) a="$TEST_API${a#https://api.github.com}" ;; esac',
          '  set -- "$@" "$a"',
          "done",
          'exec "$REAL_CURL" "$@" --retry-delay 1',
          "",
        ].join("\n"),
      );
      chmodSync(join(dir, "curl"), 0o755);
    });
    after(() => rmSync(dir, { recursive: true, force: true }));

    /** Runs the script; `answers` are the statuses the double gives in turn (0 = drop). */
    async function run(answers, { credentials = dir } = {}) {
      const seen = [];
      const server = createServer((req, res) => {
        let body = "";
        req.on("data", (d) => (body += d));
        req.on("end", () => {
          const status = answers[Math.min(seen.length, answers.length - 1)];
          seen.push({
            method: req.method,
            url: req.url,
            headers: req.headers,
            body,
          });
          if (status === 0) return req.socket.destroy();
          res
            .writeHead(status)
            .end(status === 204 ? undefined : '{"message":"response body"}');
        });
      });
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      const argvLog = join(dir, `argv-${Math.random().toString(36).slice(2)}`);
      const child = spawn("sh", [DISPATCH], {
        env: {
          ...process.env,
          PATH: `${dir}${delimiter}${process.env.PATH}`,
          CREDENTIALS_DIRECTORY: credentials,
          TEST_API: `http://127.0.0.1:${server.address().port}`,
          REAL_CURL: CURL,
          ARGV_LOG: argvLog,
        },
      });
      let output = "";
      child.stdout.on("data", (d) => (output += d));
      child.stderr.on("data", (d) => (output += d));
      const code = await new Promise((r) => child.on("close", r));
      await new Promise((r) => server.close(r));
      let argv = "";
      try {
        argv = readFileSync(argvLog, "utf8");
      } catch {
        // curl never ran
      }
      return { code, output, seen, argv };
    }

    it("starts the desk workflow on main with the token in a header only", async () => {
      const r = await run([204]);
      assert.equal(r.code, 0, r.output);
      assert.equal(r.seen.length, 1);
      const [req] = r.seen;
      assert.equal(req.method, "POST");
      assert.equal(
        req.url,
        "/repos/doctor-school/ds-team-desk/actions/workflows/desk.yml/dispatches",
      );
      assert.deepEqual(JSON.parse(req.body), { ref: "main" });
      assert.equal(req.headers.authorization, `Bearer ${TOKEN}`);
      assert.ok(r.argv.length > 0, "the shim saw the call");
      assert.ok(!r.argv.includes(TOKEN), "the token is not an argument");
      assert.ok(!r.output.includes(TOKEN), "the token is not printed");
      assert.match(r.output, /HTTP 204/);
    });

    it("retries a server error and a dropped connection", async () => {
      const r = await run([503, 0, 204]);
      assert.equal(r.code, 0, r.output);
      assert.equal(r.seen.length, 3);
    });

    for (const status of [401, 403, 404, 422, 307]) {
      it(`fails at once on ${status}, naming the status only`, async () => {
        const r = await run([status]);
        assert.notEqual(r.code, 0);
        assert.equal(r.seen.length, 1);
        assert.match(r.output, new RegExp(`HTTP ${status}`));
        assert.ok(!r.output.includes("response body"));
        assert.ok(!r.output.includes(TOKEN));
      });
    }

    it("fails when the retries run out", async () => {
      const r = await run([503]);
      assert.notEqual(r.code, 0);
      assert.ok(r.seen.length > 1);
      assert.match(r.output, /HTTP 503/);
    });

    it("fails without calling anything when the credential is missing", async () => {
      const r = await run([204], { credentials: join(dir, "absent") });
      assert.notEqual(r.code, 0);
      assert.equal(r.seen.length, 0);
    });
  },
);

describe("the units", () => {
  it("run the script hourly, catch up after downtime, unprivileged", () => {
    const timer = file("ds-team-desk-dispatch.timer");
    assert.match(timer, /^OnCalendar=\*-\*-\* \*:17:00$/m);
    assert.match(timer, /^Persistent=true$/m);
    assert.match(timer, /^WantedBy=timers\.target$/m);
    const service = file("ds-team-desk-dispatch.service");
    assert.match(service, /^Type=oneshot$/m);
    assert.match(service, /^DynamicUser=yes$/m);
    assert.ok(
      service.includes(`\nLoadCredential=github-token:${TOKEN_PATH}\n`),
    );
    assert.ok(service.includes(`\nExecStart=${SCRIPT_PATH}\n`));
    assert.doesNotMatch(service, /^Environment/m);
  });
});

describe("the installer", () => {
  it("takes an optional token file and refuses anything else", () => {
    assert.deepEqual(parseArgs([]), { tokenFile: null });
    assert.deepEqual(parseArgs(["--token-file", "x"]), { tokenFile: "x" });
    assert.throws(() => parseArgs(["--token-file"]), /usage/);
    assert.throws(
      () => parseArgs(["--token", TOKEN]),
      (e) => !e.message.includes(TOKEN),
    );
  });

  it("refuses a token given as the path without echoing it", () => {
    for (const value of [TOKEN, "ghp_classic000000", `"${TOKEN}"`]) {
      assert.throws(
        () => readToken(value),
        (e) => /takes a path/.test(e.message) && !e.message.includes(value),
      );
    }
  });

  it("runs when started through a linked directory", () => {
    const dir = mkdtempSync(join(tmpdir(), "desk-link-"));
    try {
      const link = join(dir, "timer");
      symlinkSync(
        fileURLToPath(new URL("./timer", import.meta.url)),
        link,
        "junction",
      );
      const r = spawnSync(
        process.execPath,
        [join(link, "install.mjs"), "--bogus"],
        {
          encoding: "utf8",
        },
      );
      assert.equal(r.status, 1);
      assert.match(r.stderr, /usage/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("accepts a fine-grained token only and never echoes a refused one", () => {
    const dir = mkdtempSync(join(tmpdir(), "desk-token-"));
    try {
      const path = join(dir, "t");
      writeFileSync(path, `${TOKEN}\r\n`);
      assert.equal(readToken(path), TOKEN);
      for (const bad of [
        "",
        "ghp_classic000",
        `${TOKEN}\n${TOKEN}`,
        `${TOKEN}"`,
      ]) {
        writeFileSync(path, bad);
        assert.throws(
          () => readToken(path),
          (e) =>
            /fine-grained/.test(e.message) &&
            (bad === "" || !e.message.includes(bad)),
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writes the token root-only, then the LF files, then proves one dispatch", () => {
    const s = installScript({ token: TOKEN });
    assert.ok(!s.includes("\r"), "LF only, whatever the checkout");
    assert.ok(s.includes(`sudo chmod 0600 ${TOKEN_PATH}`));
    assert.ok(s.includes(`\n${TOKEN}\n`));
    assert.equal(
      s.split(TOKEN).length,
      2,
      "the token appears once, as file contents",
    );
    assert.ok(s.includes(`sudo chmod 0755 ${SCRIPT_PATH}`));
    for (const name of [
      "ds-team-desk-dispatch",
      "ds-team-desk-dispatch.service",
      "ds-team-desk-dispatch.timer",
    ]) {
      assert.ok(s.includes(file(name)), name);
    }
    const order = [
      "systemctl daemon-reload",
      "systemctl enable ds-team-desk-dispatch.timer",
      "systemctl restart ds-team-desk-dispatch.timer",
      "systemctl start ds-team-desk-dispatch.service",
    ].map((c) => s.indexOf(c));
    assert.ok(order[0] > s.indexOf("OnCalendar="));
    assert.deepEqual(
      order,
      [...order].sort((a, b) => a - b),
    );
  });

  it("refreshes without a token and refuses first when the box has none", () => {
    const s = installScript({ token: null });
    assert.ok(!s.includes("github_pat_"));
    assert.ok(!s.includes(`tee ${TOKEN_PATH}`));
    assert.ok(s.indexOf(`test -s ${TOKEN_PATH}`) < s.indexOf("sudo tee"));
  });

  it("renders valid bash", { skip: !which("bash") && "needs bash" }, () => {
    for (const token of [TOKEN, null]) {
      execFileSync("bash", ["-n"], { input: installScript({ token }) });
    }
  });
});

describe("the desk workflow's own schedule", () => {
  it("stays a fallback, every 3 hours, off the timer's minute", () => {
    assert.match(
      readFileSync(new URL("./desk/desk.yml", import.meta.url), "utf8"),
      /- cron: "47 \*\/3 \* \* \*"/,
    );
  });
});
