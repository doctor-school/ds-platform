// tools/ci/drive-release-switch.mjs — Issue #5030.
//
// Runs the shipped config of the holding proxy (api-prod/api-proxy/Caddyfile) on a real
// Caddy and takes the api behind it away, as a release does:
//   1. requests that come while nothing listens are held and answered by the new api,
//      each executed once, the POST with its whole body;
//   2. a POST that reached the api and lost its connection is not sent again;
//   3. an api that stays away is a 502 after the limit, not an endless wait;
//   4. the visitor's address in `x-forwarded-for` survives the hop;
//   5. what Caddy logs about a failure has no credential, query or full address.
// The public edges use the same waiting rules (tools/deploy/api-proxy.test.mjs).
//
//   node tools/ci/drive-release-switch.mjs                # the image compose.yml pins
//   CADDY_BIN=/path/to/caddy node tools/ci/drive-release-switch.mjs
//
// The file runs as shipped except for its port, its upstream, the admin port and, to
// keep the run short, the length of the wait.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const DIR = fileURLToPath(
  new URL("../../infra/deploy/compose/api-prod/", import.meta.url),
);
const WAIT_S = 4;
const VISITOR = "203.0.113.77";
const SECRET = "release-switch-secret-marker";
const { CADDY_BIN } = process.env;

async function freePort() {
  const server = net.createServer();
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}

/** Replaces and insists that the shipped file still has the text. */
function swap(text, pattern, replacement) {
  const next = text.replace(pattern, replacement);
  if (next === text) throw new Error(`the Caddyfile has no ${pattern}`);
  return next;
}

/** A stand-in api: records every request, cuts the connection of a `/cut` one. */
async function startApi(port, seen) {
  const server = http.createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8").on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const { method, url, headers } = req;
      seen.push({ method, url, body, forwarded: headers["x-forwarded-for"] });
      if (url.startsWith("/cut")) req.socket.destroy();
      else res.end("answered");
    });
  });
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  return () =>
    new Promise((done) => {
      server.close(done);
      server.closeAllConnections();
    });
}

function ask(port, method, path, body) {
  return new Promise((done, fail) => {
    const started = Date.now();
    const headers = {
      "x-forwarded-for": VISITOR,
      authorization: `Bearer ${SECRET}`,
      ...(body ? { "content-length": Buffer.byteLength(body) } : {}),
    };
    http
      .request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
        res
          .resume()
          .on("end", () =>
            done({ status: res.statusCode, ms: Date.now() - started }),
          );
      })
      .on("error", fail)
      .end(body);
  });
}

const ports = { proxy: await freePort(), api: await freePort() };
let config = readFileSync(join(DIR, "api-proxy/Caddyfile"), "utf8");
config = swap(config, /^:3000 \{$/m, `:${ports.proxy} {`);
config = swap(
  config,
  "reverse_proxy api:3000",
  `reverse_proxy 127.0.0.1:${ports.api}`,
);
config = swap(config, "admin 127.0.0.1:2019", "admin off");
config = swap(config, /lb_try_duration \d+s/, `lb_try_duration ${WAIT_S}s`);
const dir = mkdtempSync(join(tmpdir(), "release-switch-"));
writeFileSync(join(dir, "Caddyfile"), config);

const image = readFileSync(join(DIR, "compose.yml"), "utf8").match(
  /image:\s*(caddy:\S+)/,
)?.[1];
const run = ["run", "--adapter", "caddyfile", "--config"];
const caddy = CADDY_BIN
  ? spawn(CADDY_BIN, [...run, join(dir, "Caddyfile")])
  : spawn("docker", [
      ...["run", "--rm", "--network", "host", "-v", `${dir}:/etc/caddy:ro`],
      ...[image, "caddy", ...run, "/etc/caddy/Caddyfile"],
    ]);
const exited = new Promise((done) => caddy.once("exit", done));
let log = "";
for (const stream of [caddy.stdout, caddy.stderr])
  stream.setEncoding("utf8").on("data", (text) => (log += text));

try {
  for (let i = 0; !log.includes("serving initial configuration"); i += 1) {
    if (caddy.exitCode !== null || i > 300)
      throw new Error("Caddy did not start");
    await sleep(100);
  }
  const seen = [];
  const said = JSON.stringify({ said: "x".repeat(200_000) });

  const held = [
    ask(ports.proxy, "GET", "/page"),
    ask(ports.proxy, "POST", "/fact", said),
  ];
  await sleep(1500);
  const stop = await startApi(ports.api, seen);
  for (const { status, ms } of await Promise.all(held)) {
    assert.equal(status, 200);
    assert.ok(ms >= 1400 && ms < WAIT_S * 1000, `held for ${ms} ms`);
  }
  const count = (method, url) =>
    seen.filter((r) => r.method === method && r.url === url).length;
  assert.equal(count("GET", "/page"), 1);
  assert.equal(count("POST", "/fact"), 1, "a held POST is executed once");
  assert.ok(
    seen.some((r) => r.body === said),
    "with its whole body",
  );
  // The api skips trusted proxies from the right: the visitor is the first address left.
  for (const { forwarded } of seen)
    assert.match(forwarded, new RegExp(`^${VISITOR.replaceAll(".", "\\.")}, `));

  const cut = await ask(ports.proxy, "POST", `/cut?token=${SECRET}`, "once");
  assert.equal(cut.status, 502);
  assert.equal(count("POST", `/cut?token=${SECRET}`), 1, "not sent again");

  await stop();
  const down = await ask(ports.proxy, "GET", `/page?token=${SECRET}`);
  assert.equal(down.status, 502);
  assert.ok(down.ms >= WAIT_S * 1000 - 100 && down.ms < WAIT_S * 1000 + 3000);

  await sleep(200);
  const errors = log.split("\n").filter((l) => l.includes("http.log.error"));
  assert.ok(errors.length >= 2, "both failures are logged");
  assert.ok(!log.includes(SECRET), "a credential or a query string in the log");
  assert.ok(!log.includes(VISITOR), "the visitor's address in the log");
  for (const line of errors)
    assert.equal(JSON.parse(line).request.remote_ip, "127.0.0.0");
  console.log(
    `ok — held ${WAIT_S} s at most, a POST once, the visitor's address kept, masked log`,
  );
} catch (error) {
  console.error(log);
  throw error;
} finally {
  caddy.kill();
  await exited;
  rmSync(dir, { recursive: true, force: true });
}
