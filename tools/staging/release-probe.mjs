#!/usr/bin/env node
// tools/staging/release-probe.mjs — Issue #5030.
//
// Asks the doctor site, the Academy, the sign-in host and the api of one stage slot at a
// steady rate while its containers are replaced, and fails on any 5xx or connection
// error: a converge or a release must hold a visitor's request, not refuse it.
//
//   STAGE_BASIC_AUTH_USER=… STAGE_BASIC_AUTH_PASS=… \
//     node tools/staging/release-probe.mjs [--slot main] [--duration 300] [--rate 5]
//
// Without --duration it runs until Ctrl+C; either way it waits for the answers still open
// and prints counts per host and status, every fault with its UTC time and the longest
// answer. Exit 0 = no fault, 1 = at least one, 2 = wrong usage.
//
// Reads only: GET, no sign-in, no cookie, no redirect followed. The page paths read the
// api on the server, and `/v1/health` on a storefront goes through its `/v1` rewrite, so
// both inner ways to the api are covered.
// `--target <name>=<origin>` (repeatable) replaces the slot's hosts, for a drill
// elsewhere; the credentials are then sent only when they are set.

import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";

import { isMain } from "../deploy/lib/is-main.mjs";
import { SLOT_NAME_RE, slotHostnames } from "./slot.mjs";

/** Longer than the edge's wait and the inner one together, so a held request ends first. */
const REQUEST_TIMEOUT_MS = 90_000;
const DEFAULT_BASE_DOMAIN = "stage.doctor.school";

export const PATHS = Object.freeze({
  doctor: ["/events", "/feed", "/v1/health"],
  academy: ["/webinars", "/experts", "/projects", "/partners", "/v1/health"],
  login: ["/login", "/v1/health"],
  api: ["/v1/health"],
});

export class UsageError extends Error {}

/** @returns {{ targets: Record<string, string>, rate: number, durationMs: number|null }} */
export function parseProbeArgs(argv, env = {}) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        slot: { type: "string", default: "main" },
        duration: { type: "string" },
        rate: { type: "string", default: "5" },
        target: { type: "string", multiple: true },
      },
    }));
  } catch (error) {
    throw new UsageError(error.message);
  }
  const positive = (name) => {
    const n = Number(values[name]);
    if (!(n > 0)) throw new UsageError(`--${name} needs a number above 0`);
    return n;
  };
  const targets = {};
  if (values.target) {
    for (const entry of values.target) {
      const [, name, origin] =
        /^([a-z]+)=(https?:\/\/[^/]+)$/.exec(entry) ?? [];
      if (!PATHS[name])
        throw new UsageError(
          `--target needs <${Object.keys(PATHS).join("|")}>=<origin>, got: ${entry}`,
        );
      targets[name] = origin;
    }
  } else {
    if (!SLOT_NAME_RE.test(values.slot))
      throw new UsageError(`--slot needs main or pr-<N>, got: ${values.slot}`);
    if (!env.STAGE_BASIC_AUTH_USER || !env.STAGE_BASIC_AUTH_PASS)
      throw new UsageError(
        "STAGE_BASIC_AUTH_USER and STAGE_BASIC_AUTH_PASS must be set: every slot host sits behind that pair",
      );
    const hosts = slotHostnames(
      values.slot,
      env.STAGE_BASE_DOMAIN || DEFAULT_BASE_DOMAIN,
    );
    for (const name of Object.keys(PATHS))
      targets[name] = `https://${hosts[name]}`;
  }
  return {
    targets,
    rate: positive("rate"),
    durationMs:
      values.duration === undefined ? null : positive("duration") * 1000,
  };
}

/** The `Authorization` header of the stage pair, or none. */
function credentials(env) {
  const { STAGE_BASIC_AUTH_USER: user, STAGE_BASIC_AUTH_PASS: pass } = env;
  if (!user || !pass) return {};
  const pair = Buffer.from(`${user}:${pass}`).toString("base64");
  return { authorization: `Basic ${pair}` };
}

/** One request as `{ status, ms }`; a connection error is `{ status: <code>, fault }`. */
async function ask(url, headers) {
  const started = performance.now();
  const done = (rest) => ({ ms: performance.now() - started, ...rest });
  try {
    const res = await fetch(url, {
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    await res.arrayBuffer();
    return done({ status: String(res.status), fault: res.status >= 500 });
  } catch (error) {
    const status = error.cause?.code ?? error.name;
    return done({ status, fault: true });
  }
}

/**
 * Probe every target at `rate` requests a second until `signal` aborts, then wait for the
 * open answers. The pace never waits for an answer: a held request must not hide others.
 */
export async function probe({ targets, rate, headers = {}, signal, log }) {
  const hosts = Object.fromEntries(
    Object.keys(targets).map((name) => [
      name,
      { statuses: {}, longest: { ms: 0 }, faults: 0 },
    ]),
  );
  const open = new Set();
  const loops = Object.entries(targets).map(([name, origin]) => {
    let n = 0;
    const send = async () => {
      const path = PATHS[name][n++ % PATHS[name].length];
      const at = new Date().toISOString();
      const { status, ms, fault } = await ask(origin + path, headers);
      const host = hosts[name];
      host.statuses[status] = (host.statuses[status] ?? 0) + 1;
      if (ms > host.longest.ms) host.longest = { ms, at, path };
      if (!fault) return;
      host.faults += 1;
      log(`FAULT ${at} ${name} ${path} ${status} after ${seconds(ms)}`);
    };
    const tick = () => {
      const sent = send().finally(() => open.delete(sent));
      open.add(sent);
    };
    tick();
    return setInterval(tick, 1000 / rate);
  });
  await new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", resolve, { once: true });
  });
  for (const loop of loops) clearInterval(loop);
  await Promise.all(open);
  return hosts;
}

const seconds = (ms) => `${(ms / 1000).toFixed(2)} s`;

/** The report lines and the exit code. A host that refused every read proves nothing. */
export function summarize(hosts) {
  const lines = [];
  let faults = 0;
  const blind = [];
  for (const [name, { statuses, longest, faults: own }] of Object.entries(
    hosts,
  )) {
    faults += own;
    const total = Object.values(statuses).reduce((a, b) => a + b, 0);
    const counts = Object.entries(statuses)
      .map(([status, count]) => `${status}×${count}`)
      .join(" ");
    lines.push(
      `${name}: ${total} requests, ${counts}; longest ${seconds(longest.ms)}` +
        (longest.at ? ` (${longest.path} at ${longest.at})` : ""),
    );
    if ((statuses["401"] ?? 0) > 0) blind.push(name);
  }
  if (blind.length > 0)
    lines.push(
      `RED: ${blind.join(", ")} answered 401 — the basic-auth pair is wrong, the sites were not reached`,
    );
  lines.push(
    faults === 0
      ? "no 5xx and no connection error"
      : `RED: ${faults} request(s) got a 5xx or a connection error`,
  );
  return { lines, code: faults > 0 || blind.length > 0 ? 1 : 0 };
}

async function main() {
  const { targets, rate, durationMs } = parseProbeArgs(
    process.argv.slice(2),
    process.env,
  );
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => stop.abort());
  if (durationMs !== null) setTimeout(() => stop.abort(), durationMs);
  console.log(
    `${new Date().toISOString()} ${rate} requests/s to each of: ${Object.values(targets).join(", ")}`,
  );
  const hosts = await probe({
    targets,
    rate,
    headers: credentials(process.env),
    signal: stop.signal,
    log: (line) => console.log(line),
  });
  const { lines, code } = summarize(hosts);
  for (const line of lines) console.log(line);
  process.exitCode = code;
}

if (isMain(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof UsageError ? error.message : error);
    process.exitCode = error instanceof UsageError ? 2 : 1;
  });
}
