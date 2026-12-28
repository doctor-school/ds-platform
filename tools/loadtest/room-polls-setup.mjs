// What `room-polls` needs before its measured part: a transport behind the target
// gate, the sessions of the viewers, and the session of the member of staff. No
// message from here names an account: the output of a run is pasted into a public
// repository.

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { cookiePairs } from "./host-sign-in.mjs";
import { sleep, timedFetch } from "./lib.mjs";
import { roomSessionHeaders } from "./room-seams.mjs";

/** A run that cannot start, as opposed to one that failed its checks. */
export class SetupError extends Error {}

const FLAG = "--channel-stopped=";

/** `stoppedAt`: when the operator stopped the live channel; null in the first run. */
export function parseFlags(argv) {
  const flags = argv.filter((flag) => flag !== "--");
  if (flags.length === 0) return { stoppedAt: null };
  const stoppedAt =
    flags.length === 1 && flags[0].startsWith(FLAG)
      ? Date.parse(flags[0].slice(FLAG.length))
      : NaN;
  // Docker says year 1 of a container that has never been stopped.
  if (!(stoppedAt > 0))
    throw new SetupError(
      `the only option is --channel-stopped=<time>, the time Centrifugo was stopped, as ` +
        `docker inspect -f '{{.State.FinishedAt}}' <container> prints it`,
    );
  return { stoppedAt };
}

/** 052-design «Load test»: stopped at least one heartbeat interval before. */
export function requireStoppedLongEnough(
  stoppedAt,
  heartbeatIntervalSeconds,
  now = Date.now(),
) {
  const ago = Math.floor((now - stoppedAt) / 1_000);
  if (ago < 0)
    throw new SetupError(
      "the channel was stopped in the future: check the clocks",
    );
  if (ago < heartbeatIntervalSeconds)
    throw new SetupError(
      `the channel was stopped ${ago} s ago, and the heartbeat interval is ` +
        `${heartbeatIntervalSeconds} s: start again in ${heartbeatIntervalSeconds - ago} s`,
    );
}

/**
 * Every request of the scenario goes through this: checked against the gate, never
 * following a redirect, with the stage edge's credentials where the edge asks for
 * them. A redirect is therefore not `ok`; the sign-in reads its `location` itself.
 */
export function createSender({ allowTarget, gateHeaders }) {
  return async (url, opts = {}) => {
    allowTarget(url, "a requested URL");
    const res = await timedFetch(url, {
      ...opts,
      redirect: "manual",
      headers: { ...opts.headers, ...gateHeaders(url) },
    });
    return { ...res, ok: res.status >= 200 && res.status < 300 };
  };
}

export function parseJson(body) {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

/** «429 ×3, 503 ×1» */
export function statusCounts(statuses) {
  const counts = new Map();
  for (const status of statuses)
    counts.set(status, (counts.get(status) ?? 0) + 1);
  if (counts.size === 0) return "none";
  return [...counts]
    .map(([status, n]) => `${status || "no answer"} ×${n}`)
    .join(", ");
}

/** Runs `work` over `items`, at most `limit` at a time, results in order. */
export async function inParallel(items, limit, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await work(items[i], i);
      }
    }),
  );
  return results;
}

/** Sessions of earlier runs against the same target, by account. */
function readSessions(path, target) {
  if (!existsSync(path)) return {};
  const saved = parseJson(readFileSync(path, "utf8"));
  return saved?.target === target ? (saved.sessions ?? {}) : {};
}

/**
 * The session cookies of `count` signed-in and registered viewers. Sessions of an
 * earlier run are tried first: the per-address sign-in windows of the API hold
 * 1,200 sign-ins in 15 minutes, so two runs of 1,000 need them. The registration is
 * idempotent and tells whether the session still lives.
 *
 * `signIn({email, password})` resolves `{cookie, steps}`, `register(cookie)` a
 * response.
 */
export async function prepareViewers({
  accounts,
  count,
  signInsPerMinute,
  target,
  sessionsPath,
  signIn,
  register,
  log = console.log,
}) {
  if (accounts.length < count)
    throw new SetupError(
      `${accounts.length} usable account(s) in the manifest, and the room needs ${count} viewers: ` +
        `run LOADTEST_USERS=${count} pnpm loadtest:provision, or lower LOADTEST_VUS`,
    );
  const sessions = readSessions(sessionsPath, target);
  const ready = [];
  const refusals = [];

  const known = accounts.filter(({ email }) => sessions[email]);
  await inParallel(known, 20, async ({ email }) => {
    if (ready.length >= count) return;
    const cookie = sessions[email];
    if ((await register(cookie)).ok) ready.push({ email, cookie });
    else delete sessions[email];
  });
  ready.splice(count);
  if (ready.length > 0)
    log(`  ${ready.length} session(s) of an earlier run reused`);

  const waiting = accounts.filter(({ email }) => !sessions[email]);
  const enter = async (account) => {
    const { cookie, steps } = await signIn(account);
    if (!cookie)
      return void refusals.push(
        `sign-in ${steps.at(-1)?.status || "without an answer"}`,
      );
    sessions[account.email] = cookie;
    const registration = await register(cookie);
    if (registration.ok) ready.push({ email: account.email, cookie });
    else
      refusals.push(
        `registration ${registration.status || "without an answer"}`,
      );
  };
  try {
    const pause = 60_000 / signInsPerMinute;
    const running = new Set();
    let startAt = performance.now();
    while (ready.length < count) {
      // No more than are missing are on their way, so no sign-in is wasted.
      if (ready.length + running.size >= count || waiting.length === 0) {
        if (running.size === 0) break;
        await Promise.race(running);
        continue;
      }
      const wait = startAt - performance.now();
      if (wait > 0) await sleep(wait);
      startAt = Math.max(startAt, performance.now() - pause) + pause;
      const entry = enter(waiting.shift()).finally(() => running.delete(entry));
      running.add(entry);
    }
    await Promise.all(running);
  } finally {
    writeFileSync(sessionsPath, JSON.stringify({ target, sessions }), {
      mode: 0o600,
    });
  }
  if (ready.length < count)
    throw new SetupError(
      `only ${ready.length} of ${count} viewers are signed in and registered; refused: ` +
        `${statusCounts(refusals)}. 429 is a sign-in window of this address (README «Rate limits»), ` +
        `409 or 404 at the registration means an event that is not live or not there`,
    );
  return ready.map(({ cookie }) => cookie);
}

/**
 * Signs a member of staff in as the admin app does, second factor included, and
 * returns `call(method, path, body)` for the admin API. `code()` gives the current
 * six digits; `nextCode()`, where the secret is known, waits for the next ones.
 */
export async function signInStaff({
  origin,
  send,
  email,
  password,
  code,
  nextCode = null,
}) {
  const post = (path, body, cookie) =>
    send(`${origin}${path}`, {
      method: "POST",
      headers: roomSessionHeaders(cookie, {
        "content-type": "application/json",
      }),
      body: JSON.stringify(body),
    });
  const refuse = (step, { status }) =>
    new SetupError(
      `the staff sign-in was refused at ${step}: ${status || "no answer"}`,
    );

  const login = await post("/v1/admin/auth/login", {
    identifier: email,
    password,
  });
  if (!login.ok) throw refuse("the password", login);
  if (parseJson(login.body)?.state !== "mfa_pending_challenge")
    throw new SetupError(
      "the staff account has no second factor yet: sign in to the admin app once and enrol it",
    );
  const pending = cookiePairs(login.headers).get("__Host-ds_admin_pending");
  const verify = (digits) =>
    post(
      "/v1/admin/auth/mfa/verify",
      { code: digits },
      `__Host-ds_admin_pending=${pending}`,
    );
  let verified = await verify(code());
  // The run before may have used this code: the server takes each once.
  if (verified.status === 401 && nextCode)
    verified = await verify(await nextCode());
  if (!verified.ok)
    throw refuse(
      "the six-digit code (each works once, a new one comes every 30 s)",
      verified,
    );
  const minted = cookiePairs(verified.headers);
  const session = minted.get("__Host-ds_admin_session");
  const csrf = minted.get("__Host-ds_admin_csrf");
  if (!session || !csrf) throw refuse("the session", verified);

  return async (method, path, body) => {
    const res = await send(`${origin}${path}`, {
      method,
      headers: roomSessionHeaders(
        `__Host-ds_admin_session=${session}; __Host-ds_admin_csrf=${csrf}`,
        {
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(method === "GET"
            ? {}
            : { "x-ds-admin-csrf": csrf, "idempotency-key": randomUUID() }),
        },
      ),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { ...res, json: parseJson(res.body) };
  };
}
