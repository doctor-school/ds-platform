/**
 * The watch over the path to the stage while a part of its suite runs (#5306; staging spec
 * §6.5). `e2e-stage.mjs` asks the stage's edge at a steady pace beside the tests, and when
 * the answers stop it ends the running Playwright and starts nothing more.
 *
 * The lost path of run 52888941752 was no clean break: in the same second one connection
 * was served and another got nothing, about every second one, for 45 minutes. So no silence
 * of some minutes ever came; what tells such a path from a healthy one is the SHARE of
 * requests without an answer, each on a connection of its own.
 *
 * Lost is only a request that got no reply at all (`lost` of `fetchHealth`). Any status is
 * an answer, a 500 of the api or a 502 of the edge too. The request carries no password: the
 * edge answers it with a 401 itself, so an api that is slow or down plays no part.
 */
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * One request every 10 s; the stage is lost when 15 of the last 45 (7.5 minutes) got no
 * answer. A clean break is then noticed after 2.5 minutes, a path that loses every second
 * connection after about 5; two minutes without an answer, the time limit of one test, end
 * nothing.
 */
export const WATCH = Object.freeze({ everyMs: 10_000, last: 45, lost: 15 });

/** How long Playwright may take to stop its tests and write its reports. */
const GRACE_MS = 60_000;

/**
 * How long a Playwright worker may take to stop. Playwright 1.66 forgets a stop that reaches
 * a worker just before a test body, and then waits for that test's own limit, which on the
 * stage is longer than `GRACE_MS`: the group would be killed before it wrote a report (#5338).
 */
const WORKER_MS = 5_000;
const WORKER = "/playwright/lib/worker/workerProcessEntry.js";

/** The Playwright workers in a process group; the log gets a line when `ps` cannot tell. */
function workersOf(group, log) {
  const { stdout, error, status, signal } = spawnSync("ps", ["-A", "-ww", "-o", "pid=,pgid=,args="], {
    encoding: "utf8",
    maxBuffer: 2 ** 26,
    timeout: 5_000,
  });
  if (error || status !== 0)
    log(`stage watch: ps did not list the Playwright workers (${error?.code ?? signal ?? `exit ${status}`})`);
  return (stdout ?? "").split("\n").flatMap((line) => {
    const [, pid, pgid, args] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? [];
    return Number(pgid) === group && args.includes(WORKER) ? [Number(pid)] : [];
  });
}

/** Takes one request after the other (`true` = no answer) and says whether the stage is lost. */
export function lossRule({ last, lost } = WATCH) {
  const seen = [];
  return (noAnswer) => {
    seen.push(noAnswer);
    if (seen.length > last) seen.shift();
    return seen.filter(Boolean).length >= lost;
  };
}

/**
 * Asks `url` until `stop()`; `signal` is aborted once the stage is lost. The log gets a line
 * per request without an answer and always the count at the end: it shows that the watch ran.
 */
export function watchStage({ url, fetchHealth, log, rule = WATCH }) {
  const lost = new AbortController();
  const done = new AbortController();
  const isLost = lossRule(rule);
  let asked = 0;
  let unanswered = 0;
  const watch = async () => {
    while (!done.signal.aborted) {
      const pause = sleep(rule.everyMs, undefined, { signal: done.signal, ref: false }).catch(() => {});
      // A kept connection would be one that works: every request makes its own.
      const { lost: noAnswer = false, error } = await fetchHealth(url, { connection: "close" });
      if (done.signal.aborted) return;
      asked += 1;
      if (noAnswer) {
        unanswered += 1;
        log(`stage watch: no answer to request ${asked} (${error})`);
      }
      if (isLost(noAnswer)) {
        log(
          `stage watch: this machine lost the stage: ${rule.lost} of the last ${Math.min(asked, rule.last)} requests got no answer; the part ends here`,
        );
        lost.abort();
        return;
      }
      await pause;
    }
  };
  void watch();
  return {
    signal: lost.signal,
    stop: () => {
      if (done.signal.aborted) return;
      done.abort();
      log(`stage watch: ${unanswered} of ${asked} requests got no answer`);
    },
  };
}

/**
 * Runs a shell command like `spawnSync`, but without blocking this process, and ends it
 * when `stop` is aborted. Its whole process group gets one SIGINT, on which Playwright stops
 * its tests and writes its reports. A worker that is still there after `WORKER_MS` is killed,
 * so that Playwright goes on to its reports; what is left after `graceMs` is killed too. The
 * log gets the number of workers that were killed, 0 too.
 *
 * Not for Windows, which has no process groups.
 *
 * @returns {Promise<{ status: number }>} never 0 for a command that was ended or not started
 */
export async function runUntil(command, { stop, graceMs = GRACE_MS, log = () => {}, ...options }) {
  if (stop.aborted) return { status: 1 };
  // `detached`: a group of its own, so the signal reaches Playwright behind pnpm and its shells.
  const child = spawn(command, { stdio: "inherit", ...options, shell: true, detached: true });
  const send = (pid, signal) => {
    try {
      return process.kill(pid, signal);
    } catch {
      return false;
    }
  };
  const signalGroup = (signal) => send(-child.pid, signal);
  const interrupt = () => signalGroup("SIGINT");
  stop.addEventListener("abort", interrupt, { once: true });
  const ended = new Promise((resolve) => {
    child.once("error", () => resolve(1));
    child.once("exit", (code) => resolve(code ?? 1));
  });
  const stopped = new Promise((resolve) => stop.addEventListener("abort", resolve, { once: true }));
  const status = await Promise.race([ended, stopped.then(() => undefined)]);
  stop.removeEventListener("abort", interrupt);
  if (!stop.aborted) return { status };
  // pnpm may end before the Playwright it started: wait for the last process of the group.
  const interruptedAt = Date.now();
  let workersEnded;
  while (signalGroup(0) && Date.now() < interruptedAt + graceMs) {
    if (workersEnded === undefined && Date.now() >= interruptedAt + WORKER_MS)
      workersEnded = workersOf(child.pid, log).filter((pid) => send(pid, "SIGKILL")).length;
    await sleep(100);
  }
  signalGroup("SIGKILL");
  log(`stage watch: ended ${workersEnded ?? 0} Playwright worker(s) that did not stop within ${WORKER_MS / 1000} s`);
  return { status: (await ended) || 1 };
}
