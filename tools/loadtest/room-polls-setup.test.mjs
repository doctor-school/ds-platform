import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { hostSignIn } from "./host-sign-in.mjs";
import { ROOM_POLLS_SLOT_ENV, roomPollsGate } from "./room-polls-gate.mjs";
import {
  createSender,
  parseFlags,
  prepareViewers,
  requireStoppedLongEnough,
  signInStaff,
} from "./room-polls-setup.mjs";
import { stubTransport } from "./stub-transport.mjs";

const accounts = (n) =>
  Array.from({ length: n }, (_, i) => ({
    email: `u${i}@loadtest.invalid`,
    password: "pw",
  }));

function world({ refuseSignIn = () => false, liveCookies = null } = {}) {
  const calls = { signIns: [], registrations: [] };
  return {
    calls,
    signIn: async ({ email }) => {
      calls.signIns.push(email);
      return refuseSignIn(email)
        ? { cookie: null, steps: [{ status: 429 }] }
        : { cookie: `s=${email}`, steps: [{ status: 200 }] };
    },
    register: async (cookie) => {
      calls.registrations.push(cookie);
      const ok = liveCookies === null || liveCookies.has(cookie);
      return { ok, status: ok ? 200 : 401 };
    },
  };
}

const options = (over) => ({
  count: 3,
  signInsPerMinute: 600_000,
  target: "http://localhost:3000",
  sessionsPath: join(mkdtempSync(join(tmpdir(), "room-polls-")), "s.json"),
  log: () => {},
  ...over,
});

test("signs in and registers as many as asked, a spare account replaces a refused one", async () => {
  const w = world({ refuseSignIn: (email) => email.startsWith("u1@") });
  const cookies = await prepareViewers({
    ...options(),
    ...w,
    accounts: accounts(5),
  });
  assert.equal(cookies.length, 3);
  assert.equal(new Set(cookies).size, 3);
  assert.equal(w.calls.signIns.length, 4, "no more sign-ins than needed");
});

test("too few accounts stop the run before the first sign-in", async () => {
  const w = world();
  await assert.rejects(
    prepareViewers({ ...options(), ...w, accounts: accounts(2) }),
    /2 usable account\(s\).*3 viewers/s,
  );
  assert.equal(w.calls.signIns.length, 0);
});

test("too few ready stop the run with the count and the answers, and no account name", async () => {
  const w = world({ refuseSignIn: (email) => !email.startsWith("u0@") });
  await assert.rejects(
    prepareViewers({ ...options(), ...w, accounts: accounts(4) }),
    (err) => {
      assert.match(err.message, /only 1 of 3 viewers.*429/s);
      assert.doesNotMatch(err.message, /loadtest\.invalid/);
      return true;
    },
  );
});

test("a second run reuses the sessions and signs in only the ones that ended", async () => {
  const opts = options();
  await prepareViewers({ ...opts, ...world(), accounts: accounts(3) });
  // Windows keeps no such file mode.
  if (process.platform !== "win32")
    assert.equal(statSync(opts.sessionsPath).mode & 0o777, 0o600);
  assert.equal(readFileSync(opts.sessionsPath, "utf8").includes("pw"), false);

  const again = world();
  await prepareViewers({ ...opts, ...again, accounts: accounts(3) });
  assert.equal(again.calls.signIns.length, 0);

  // The second registration of u2 is the one after its new sign-in.
  const seen = new Set();
  const ended = world();
  ended.register = async (cookie) => {
    const ok = !cookie.includes("u2@") || seen.has(cookie);
    seen.add(cookie);
    return { ok, status: ok ? 200 : 401 };
  };
  await prepareViewers({ ...opts, ...ended, accounts: accounts(3) });
  assert.deepEqual(ended.calls.signIns, ["u2@loadtest.invalid"]);

  const elsewhere = world();
  await prepareViewers({
    ...opts,
    ...elsewhere,
    target: "http://localhost:4000",
    accounts: accounts(3),
  });
  assert.equal(
    elsewhere.calls.signIns.length,
    3,
    "a session belongs to a target",
  );
});

test("the pace of the sign-ins is the operator's", async () => {
  const w = world();
  const startedAt = performance.now();
  await prepareViewers({
    ...options({ count: 5, signInsPerMinute: 1_200 }),
    ...w,
    accounts: accounts(5),
  });
  assert.ok(performance.now() - startedAt >= 4 * 50 - 5);
});

test("every request passes the gate first, follows no redirect and carries the edge's credentials", async (t) => {
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    seen.push({ url, ...init });
    return new globalThis.Response(null, {
      status: 302,
      headers: { location: "https://api.doctor.school/" },
    });
  });
  const send = createSender({
    allowTarget: (url) => {
      if (url.includes("refused")) throw new Error("REFUSING");
    },
    gateHeaders: () => ({ authorization: "Basic x" }),
  });
  const res = await send("http://stand.test/a", { headers: { cookie: "c" } });
  assert.equal(res.ok, false, "a redirect is not the answer");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].redirect, "manual");
  assert.deepEqual(seen[0].headers, { cookie: "c", authorization: "Basic x" });
  await assert.rejects(async () => send("http://refused.test/a"), /REFUSING/);
  assert.equal(seen.length, 1, "nothing goes out to a refused target");
});

test("staff: password, code, then the session with its CSRF token on every command", async () => {
  const calls = [];
  const headers = (...cookies) => {
    const h = new globalThis.Headers();
    for (const c of cookies) h.append("set-cookie", `${c}; Path=/`);
    return h;
  };
  const send = async (url, init) => {
    calls.push({ url, ...init });
    if (url.endsWith("/auth/login"))
      return {
        ok: true,
        status: 200,
        body: '{"state":"mfa_pending_challenge"}',
        headers: headers("__Host-ds_admin_pending=p1"),
      };
    if (url.endsWith("/mfa/verify"))
      return {
        ok: true,
        status: 200,
        body: '{"state":"active"}',
        headers: headers(
          "__Host-ds_admin_session=s1",
          "__Host-ds_admin_csrf=c1",
          "__Host-ds_admin_pending=",
        ),
      };
    return { ok: true, status: 200, body: '{"id":"poll-1"}', ms: 3 };
  };
  const staff = await signInStaff({
    origin: "http://x",
    send,
    email: "staff",
    password: "pw",
    code: () => "123456",
  });
  assert.equal(JSON.parse(calls[1].body).code, "123456");
  assert.match(calls[1].headers.cookie, /ds_admin_pending=p1/);
  const answer = await staff("POST", "/v1/admin/x", { a: 1 });
  assert.equal(answer.json.id, "poll-1");
  const last = calls.at(-1);
  assert.match(last.headers.cookie, /ds_admin_session=s1/);
  assert.equal(last.headers["x-ds-admin-csrf"], "c1");
  assert.ok(last.headers["idempotency-key"]);

  await assert.rejects(
    signInStaff({
      origin: "http://x",
      send: async () => ({ ok: false, status: 401, body: "" }),
      email: "staff@secret",
      password: "pw-secret",
      code: () => "1",
    }),
    (err) => {
      assert.match(err.message, /staff.*401/s);
      assert.doesNotMatch(err.message, /secret/);
      return true;
    },
  );
});

test("staff: a code the run before has used is followed by the next one, once", async () => {
  const codes = [];
  const send = async (url, init) => {
    const { code } = JSON.parse(init.body);
    if (code) codes.push(code);
    const ok = code !== "111111" && code !== "333333";
    const headers = new globalThis.Headers();
    for (const name of ["pending", "session", "csrf"])
      headers.append("set-cookie", `__Host-ds_admin_${name}=x`);
    return {
      ok,
      status: ok ? 200 : 401,
      body: '{"state":"mfa_pending_challenge"}',
      headers,
    };
  };
  const signIn = (nextCode) =>
    signInStaff({
      origin: "http://x",
      send,
      email: "e",
      password: "p",
      code: () => "111111",
      nextCode,
    });
  await signIn(async () => "222222");
  assert.deepEqual(codes.splice(0), ["111111", "222222"]);
  await assert.rejects(signIn(null), /six-digit code/);
  assert.deepEqual(codes.splice(0), ["111111"]);
  await assert.rejects(
    signIn(async () => "333333"),
    /six-digit code/,
  );
  assert.equal(codes.length, 2);
});

test("the second run needs the time the channel was stopped, one interval ago at least", () => {
  assert.deepEqual(parseFlags([]), { stoppedAt: null });
  // As `docker inspect` prints it, nanoseconds included; pnpm may pass its `--`.
  const flag = "--channel-stopped=2026-12-28T13:48:37.123456789Z";
  const { stoppedAt } = parseFlags(["--", flag]);
  assert.equal(stoppedAt, Date.parse("2026-12-28T13:48:37.123Z"));
  for (const bad of [
    ["--channel-stopped"],
    ["--channel-stopped="],
    ["--channel-stopped=yes"],
    // `docker inspect` of a container that was never stopped.
    ["--channel-stopped=0001-01-01T00:00:00Z"],
    ["--channel-stoped=2026-12-28T13:48:37Z"],
    ["--help"],
  ])
    assert.throws(() => parseFlags(bad), /--channel-stopped=<time>/, bad[0]);

  assert.doesNotThrow(() =>
    requireStoppedLongEnough(stoppedAt, 60, stoppedAt + 60_000),
  );
  assert.throws(
    () => requireStoppedLongEnough(stoppedAt, 60, stoppedAt + 32_000),
    /32 s ago.*60 s.*28 s/s,
  );
  assert.throws(
    () => requireStoppedLongEnough(stoppedAt, 60, stoppedAt - 5_000),
    /in the future/,
  );
});

// --- a whole sign-in on a slot ------------------------------------------------

const slotHost = (app) => `https://${app}-pr-12.stage.doctor.school`;

/** The production journey against a scripted slot; `answers` replace its URLs. */
async function signInOnSlot(t, answers = {}) {
  for (const [name, value] of Object.entries({
    LOADTEST_STOREFRONT_ORIGIN: slotHost("doctor"),
    LOADTEST_SIGN_IN_HOST_ORIGIN: slotHost("login"),
  })) {
    const saved = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (saved === undefined) delete process.env[name];
      else process.env[name] = saved;
    });
  }
  const urls = {
    authorize: "https://id.stage.doctor.school/oauth/v2/authorize?x=1",
    callback: `${slotHost("doctor")}/auth/callback?code=c`,
    ...answers,
  };
  const calls = [];
  t.after(
    stubTransport((url, { headers }) => {
      calls.push({ url, authorization: headers.authorization });
      const reply = (status, json, init = {}) =>
        new globalThis.Response(json && JSON.stringify(json), {
          status,
          headers: init,
        });
      if (url.endsWith("/login") && url.startsWith(slotHost("doctor")))
        return reply(303, null, { location: urls.authorize });
      if (url === urls.authorize)
        return reply(302, null, {
          location: `${slotHost("login")}/login?authRequest=A`,
        });
      if (url.includes("/sign-in-host/entry"))
        return answers.entry
          ? reply(302, null, { location: answers.entry })
          : reply(200, { action: "render", csrf: "c" });
      if (url.endsWith("/sign-in-host/login"))
        return reply(200, { status: "redirect", url: urls.callback });
      return reply(303, null, {
        location: "/",
        "set-cookie": "__Host-ds_session=s; Path=/",
      });
    }),
  );
  const gate = roomPollsGate(slotHost("api"), {
    [ROOM_POLLS_SLOT_ENV]: "pr-12",
    LOADTEST_STAGE_GATE_PASSWORD: "gate",
  });
  const run = hostSignIn(slotHost("api"), {
    email: "a@loadtest.invalid",
    password: "pw",
    headers: {},
    allowTarget: gate.allowTarget,
    send: createSender(gate),
  });
  return { calls, outcome: await run.catch((error) => ({ error })) };
}

test("a sign-in on the named slot: the edge's password goes to the slot and not to the shared IdP", async (t) => {
  const { calls, outcome } = await signInOnSlot(t);
  assert.equal(outcome.cookie, "__Host-ds_session=s");
  assert.equal(calls.length, 5);
  for (const { url, authorization } of calls)
    assert.equal(
      authorization === undefined,
      url.startsWith("https://id."),
      url,
    );
});

test("a server answer cannot lead the sign-in off the slot", async (t) => {
  const away = [
    "https://id.doctor.school/oauth/v2/authorize",
    "https://doctor-main.stage.doctor.school/auth/callback?code=c",
    "https://doctor-pr-13.stage.doctor.school/auth/callback?code=c",
    "https://doctor-pr-12.stage.doctor.school./auth/callback?code=c",
    "https://77.233.220.222/",
  ];
  for (const url of away)
    for (const leg of ["authorize", "callback"])
      await t.test(`${leg} → ${url}`, async (sub) => {
        const { calls, outcome } = await signInOnSlot(sub, { [leg]: url });
        assert.match(outcome.error?.message ?? "", /REFUSING/);
        assert.ok(!calls.some((call) => call.url === url));
      });
  await t.test("a redirect of an API call is not followed", async (sub) => {
    const { calls, outcome } = await signInOnSlot(sub, { entry: away[0] });
    assert.equal(outcome.cookie, null);
    assert.ok(!calls.some((call) => call.url === away[0]));
  });
});
