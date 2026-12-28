// tools/staging/release-probe.test.mjs — Issue #5030.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { join } from "node:path";
import test from "node:test";

import {
  PATHS,
  UsageError,
  parseProbeArgs,
  summarize,
} from "./release-probe.mjs";

const PAIR = { STAGE_BASIC_AUTH_USER: "u", STAGE_BASIC_AUTH_PASS: "p" };

test("5030: the probe asks the four hosts of a slot, five times a second, until stopped", () => {
  assert.deepEqual(parseProbeArgs([], PAIR), {
    targets: {
      doctor: "https://doctor-main.stage.doctor.school",
      academy: "https://academy-main.stage.doctor.school",
      login: "https://login-main.stage.doctor.school",
      api: "https://api-main.stage.doctor.school",
    },
    rate: 5,
    durationMs: null,
  });
  const pr = parseProbeArgs(["--slot", "pr-7", "--duration", "90"], PAIR);
  assert.equal(pr.targets.api, "https://api-pr-7.stage.doctor.school");
  assert.equal(pr.durationMs, 90_000);
});

test("5030: a slot probe refuses to run without the stage pair, and wrong arguments", () => {
  assert.throws(() => parseProbeArgs([], {}), UsageError);
  for (const argv of [
    ["--slot", "prod"],
    ["--duration", "0"],
    ["--rate", "x"],
    ["--target", "admin=http://localhost"],
    ["--nope"],
  ])
    assert.throws(() => parseProbeArgs(argv, PAIR), UsageError, argv.join(" "));
});

test("5030: a wrong basic-auth pair is no green run", () => {
  const host = (statuses) => ({ statuses, longest: { ms: 1 }, faults: 0 });
  assert.equal(summarize({ api: host({ 200: 5 }) }).code, 0);
  const refused = summarize({ api: host({ 401: 5 }) });
  assert.equal(refused.code, 1);
  assert.match(refused.lines.join("\n"), /api answered 401/);
});

/** Runs the CLI against a local server whose answers `respond` decides. */
async function run(respond) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req);
    respond(req, res, seen.length);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const child = spawn(
    process.execPath,
    [
      join(import.meta.dirname, "release-probe.mjs"),
      ...["--duration", "1", "--rate", "10"],
      ...["--target", `api=http://127.0.0.1:${server.address().port}`],
    ],
    { env: { ...process.env, ...PAIR } },
  );
  let out = "";
  child.stdout.setEncoding("utf8").on("data", (text) => (out += text));
  const code = await new Promise((done) => child.once("close", done));
  server.closeAllConnections();
  server.close();
  return { code, out, seen };
}

test("5030: a slow answer is no fault, and the longest one is reported", async () => {
  const { code, out, seen } = await run((_req, res, n) =>
    setTimeout(() => res.end("ok"), n === 3 ? 1500 : 0),
  );
  assert.equal(code, 0, out);
  assert.match(out, /api: \d+ requests, 200×\d+; longest 1\.[5-9]\d s/);
  assert.match(out, /no 5xx and no connection error/);
  // The pace does not wait for the held answer.
  assert.ok(seen.length >= 8, `${seen.length} requests in a second`);
  for (const { method, url, headers } of seen) {
    assert.equal(method, "GET");
    assert.ok(PATHS.api.includes(url));
    assert.equal(
      headers.authorization,
      `Basic ${Buffer.from("u:p").toString("base64")}`,
    );
  }
});

test("5030: a 5xx and a cut connection are named with their time and fail the run", async () => {
  const { code, out } = await run((req, res, n) => {
    if (n === 2) res.writeHead(502);
    if (n === 4) return req.socket.destroy();
    res.end();
  });
  assert.equal(code, 1);
  assert.match(
    out,
    /FAULT \d{4}-\d\d-\d\dT[\d:.]+Z api \/v1\/health 502 after/,
  );
  assert.match(out, /FAULT \S+Z api \/v1\/health \w+ after/);
  assert.match(out, /RED: 2 request\(s\) got a 5xx or a connection error/);
});
