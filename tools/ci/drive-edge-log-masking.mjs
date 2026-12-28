// tools/ci/drive-edge-log-masking.mjs — Issue #4787.
//
// Runs each deployed edge Caddyfile on a real Caddy and drives the requests whose
// log lines carry the client address outside the `request` object:
//   1. a client that resets its connection during a download (the `error` text);
//   2. an ACME HTTP-01 request nobody is waiting for (top-level `uri`,
//      `remote_addr`, `user_agent`).
// Fails when a full client address, a query string or a user agent reaches the
// output, or when Caddy stops writing one of the two lines (the check would then
// prove nothing). IPv4 and IPv6 clients, loopback only.
//
//   node tools/ci/drive-edge-log-masking.mjs                # the image compose.yml pins
//   CADDY_BIN=/path/to/caddy node tools/ci/drive-edge-log-masking.mjs
//
// The files run as shipped except for what a runner cannot have: public
// certificates (internal CA instead), ports 80/443, the admin port and upstreams.
// The HTTP logger emits challenge diagnostics through the shipped filter.

import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import tls from "node:tls";
import { fileURLToPath } from "node:url";

const COMPOSE = fileURLToPath(
  new URL("../../infra/deploy/compose/", import.meta.url),
);
const EDGES = [
  { name: "api-prod", host: "academy.doctor.school" },
  // The stage host that proxies without the basic-auth gate.
  { name: "stg-infra", host: "s3.stage.example.test" },
];
// `client` is never the edge's own address, so it can only come from the request.
const CLIENTS = [
  { edge: "127.0.0.1", client: "127.1.2.3", masked: "127.1.2.0" },
  { edge: "::1", client: "::1", masked: "::" },
];
const QUERY = "edge-log-query-marker";
const AGENT = "edge-log-agent-marker";
const RESET = "aborting with incomplete response";
const CHALLENGE = "looking up info for HTTP challenge";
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

function runnable(text, ports) {
  let out = swap(
    text,
    /^\{$/m,
    [
      "{",
      `http_port ${ports.http}`,
      `https_port ${ports.https}`,
      "admin off",
      // CertMagic v0.25.6 logs an unknown challenge at debug level.
      // Including http removes that namespace from the default logger. Keep
      // the reset warnings at their normal level without proxy debug payloads.
      "log proxy_probe {",
      "  include http.handlers",
      "  import masked_log_format",
      "}",
      "log challenge_probe {",
      // The HTTP app owns the issuer logger for global cert_issuer directives.
      "  include http",
      "  exclude http.handlers http.log http.auto_https http.stdlib",
      "  level DEBUG",
      "  import masked_log_format",
      "}",
      "skip_install_trust",
      // The internal CA issues every certificate; the ACME issuer behind it is
      // never asked for one, but only with it does Caddy handle ACME challenges.
      "cert_issuer internal",
      "cert_issuer acme https://127.0.0.1:1/directory",
    ].join("\n\t"),
  );
  out = out.replace(/^\tadmin localhost:2019$/m, "");
  out = out.replace(/^:80 \{$/m, `:${ports.http} {`);
  out = out.replaceAll("127.0.0.1:2020", `127.0.0.1:${ports.ask}`);
  return swap(
    out,
    /^(\s*reverse_proxy) \S+(?=$| \{$)/gm,
    `$1 127.0.0.1:${ports.upstream}`,
  );
}

/** The command line that runs `caddy` with the edge's own version. */
function caddy(edge, dir, env) {
  if (CADDY_BIN) return { command: CADDY_BIN, prefix: [], config: dir };
  const compose = readFileSync(join(COMPOSE, edge, "compose.yml"), "utf8");
  const image = compose.match(/image:\s*(caddy:\S+)/)?.[1];
  if (!image) throw new Error(`no 'image: caddy:<tag>' in ${edge}/compose.yml`);
  const prefix = ["run", "--rm", "--network", "host"];
  for (const name of Object.keys(env)) prefix.push("-e", name);
  prefix.push("-v", `${dir}:/etc/caddy:ro`, image, "caddy");
  return { command: "docker", prefix, config: "/etc/caddy" };
}

/** Starts a download over HTTP/1.1 and resets the connection at the first bytes. */
function resetDownload({ edge, client }, port, host) {
  return new Promise((done, fail) => {
    const raw = net.connect({ host: edge, port, localAddress: client });
    const stalled = setTimeout(() => {
      raw.destroy();
      fail(new Error(`the download from ${client} stalled for 10 s`));
    }, 10_000);
    raw.on("error", fail).once("close", () => clearTimeout(stalled));
    const secure = tls.connect(
      { socket: raw, servername: host, rejectUnauthorized: false },
      () =>
        secure.write(
          `GET /file?q=${QUERY} HTTP/1.1\r\nHost: ${host}\r\nUser-Agent: ${AGENT}\r\n\r\n`,
        ),
    );
    secure.on("error", fail);
    secure.once("data", () => {
      raw.resetAndDestroy();
      done();
    });
  });
}

function askChallenge({ edge, client }, port, host) {
  return new Promise((done, fail) => {
    http
      .get(
        {
          host: edge,
          port,
          localAddress: client,
          path: `/.well-known/acme-challenge/token?q=${QUERY}`,
          headers: { Host: host, "User-Agent": AGENT },
        },
        (res) => res.resume().on("end", done),
      )
      .on("error", fail);
  });
}

async function until(what, probe) {
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (await probe()) return;
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await sleep(100);
  }
}

/** What the log still gives away, as a list of findings. */
function leaks(log, httpsPort) {
  const found = [];
  for (const line of log.split("\n").filter((l) => l.startsWith("{"))) {
    // The edge's own end of the connection is not the client.
    const seen = line.replaceAll(`[::1]:${httpsPort}`, "<edge>");
    for (const [what, marker] of [
      ["a full IPv4 client address", "127.1.2.3"],
      ["a full IPv6 client address", "::1"],
      ["a query string", QUERY],
      ["a user agent", AGENT],
    ])
      if (seen.includes(marker))
        found.push(`${what} in «${JSON.parse(line).msg}»`);
  }
  return found;
}

async function drive({ name, host }) {
  const dir = mkdtempSync(join(tmpdir(), "edge-log-"));
  const ports = {
    http: await freePort(),
    https: await freePort(),
    ask: await freePort(),
  };
  const upstream = http.createServer((_req, res) => {
    const chunk = Buffer.alloc(64 * 1024);
    const more = () => {
      while (!res.destroyed && res.write(chunk));
    };
    res.on("drain", more).on("error", () => {});
    more();
  });
  await new Promise((done) => upstream.listen(0, "127.0.0.1", done));
  ports.upstream = upstream.address().port;

  const env = {
    STAGE_BASE_DOMAIN: "stage.example.test",
    STAGE_BASIC_AUTH_USER: "ci",
    STAGE_BASIC_AUTH_HASH: "",
    STAGE_GATE_TOKEN: "ci-token",
  };
  const { command, prefix, config } = caddy(name, dir, env);
  env.STAGE_BASIC_AUTH_HASH = execFileSync(
    command,
    [...prefix, "hash-password", "--plaintext", "ci"],
    { encoding: "utf8", env: { ...process.env, ...env } },
  ).trim();
  const shipped = readFileSync(join(COMPOSE, name, "Caddyfile"), "utf8");
  writeFileSync(join(dir, "Caddyfile"), runnable(shipped, ports));

  let log = "";
  const edge = spawn(
    command,
    [
      ...prefix,
      "run",
      "--adapter",
      "caddyfile",
      "--config",
      `${config}/Caddyfile`,
    ],
    // A native binary keeps its internal CA in the same throwaway folder.
    {
      env: { ...process.env, ...env, XDG_DATA_HOME: dir, XDG_CONFIG_HOME: dir },
    },
  );
  const exited = new Promise((done) => edge.once("exit", done));
  for (const stream of [edge.stdout, edge.stderr])
    stream.setEncoding("utf8").on("data", (text) => (log += text));

  try {
    const lines = (text) =>
      log.split("\n").filter((line) => line.includes(`"msg":"${text}"`));
    // A reset Caddy notices first as a cancelled request is logged as «reading:
    // context canceled», with no address; only a line naming the connection counts.
    const resets = () => lines(RESET).filter((line) => line.includes("->"));
    await until("Caddy serves", async () => {
      if (edge.exitCode !== null) throw new Error("Caddy exited");
      return log.includes('"msg":"serving initial configuration"');
    });
    for (const client of CLIENTS) {
      // Repeated: the first handshakes may come before the internal certificate.
      const before = resets().length;
      await until(`the reset line, ${client.client}`, async () => {
        await resetDownload(client, ports.https, host).catch((error) =>
          console.error(`retrying: ${error.message}`),
        );
        await sleep(300);
        return resets().length > before;
      });
      await askChallenge(client, ports.http, host);
    }
    await until("the challenge lines", () =>
      CLIENTS.every(() => lines(CHALLENGE).length >= CLIENTS.length),
    );

    const found = leaks(log, ports.https);
    // What an investigation needs is still there.
    for (const { error } of resets().map((line) => JSON.parse(line)))
      if (!/->redacted: \S+/.test(error))
        found.push(`not «->redacted: <kind of error>»: ${error}`);
    for (const { masked } of CLIENTS)
      if (
        !lines(CHALLENGE).some((line) => {
          const entry = JSON.parse(line);
          return (
            entry.uri === "/.well-known/acme-challenge/token?redacted" &&
            /^(.*):\d+$/.exec(entry.remote_addr)?.[1].replace(/[[\]]/g, "") ===
              masked
          );
        })
      )
        found.push(`no challenge line with the path and network ${masked}`);
    console.log(`== ${name}`);
    for (const line of [...resets(), ...lines(CHALLENGE)]) console.log(line);
    return found;
  } catch (error) {
    console.error(log);
    throw error;
  } finally {
    edge.kill();
    await exited;
    upstream.closeAllConnections();
    upstream.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

let red = false;
for (const edge of EDGES) {
  const found = await drive(edge);
  for (const finding of found) console.error(`RED — ${edge.name}: ${finding}`);
  if (found.length > 0) red = true;
  else console.log(`ok — ${edge.name}: both cases are masked`);
}
process.exitCode = red ? 1 : 0;
