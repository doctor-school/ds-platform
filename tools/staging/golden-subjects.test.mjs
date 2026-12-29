import test from "node:test";
import assert from "node:assert/strict";

import {
  GOLDEN_EVENT_LIMIT,
  GOLDEN_IDP_ACCOUNTS,
  GOLDEN_RECREATE_KEYS,
  IdpError,
  STAGE_AGENT_ADMIN,
  STAGE_AGENT_COMMITTEE,
  convergeGoldenIdentities,
  createIdpClient,
  parseGoldenSubjectsEnv,
  parsePasswordState,
  readCurrentSubjects,
  renderGoldenSubjectsEnv,
} from "./idp.mjs";
import {
  LIST_DATABASES_STATEMENT,
  SIGN_IN_RECORDS_STATEMENT,
  alignGoldenSubjects,
  dropSessionsArgs,
  moveSubjectsStatement,
  staleSubjectsStatement,
} from "./golden-subjects.mjs";
import { REDIS_DB_MAX, runSlotCommand } from "./slot.mjs";

const PASSWORDS = Object.fromEntries(
  GOLDEN_IDP_ACCOUNTS.map((account) => [account.passwordEnvVar, `Pw-${account.passwordEnvVar}!`]),
);
const LIVE = GOLDEN_IDP_ACCOUNTS.filter((account) => account.idpAccountExpected);
const VERIFIED = LIVE.find((account) => account.key === "doctorVerified");
const PASSWORD_METHOD = "AUTHENTICATION_METHOD_TYPE_PASSWORD";
const EMAIL_CODE_METHOD = "AUTHENTICATION_METHOD_TYPE_OTP_EMAIL";
const SMS_CODE_METHOD = "AUTHENTICATION_METHOD_TYPE_OTP_SMS";
const TOTP_METHOD = "AUTHENTICATION_METHOD_TYPE_TOTP";
/** An entry of the factor search: `kind` is the proto-JSON name of its type. */
const factor = (kind) => ({ state: "AUTH_FACTOR_STATE_READY", [kind]: {} });

/**
 * A stateful IdP with the answers Zitadel gave on 2026-12-21, v4.17.3 on the dev stand
 * and v4.22.1 on stage: an empty search is `{}`, `changeDate` of a password write equals
 * the user's later `passwordChanged`, a code factor is `{ state, otpEmail: {} }`. The
 * shapes of `otpSms`, `otp`, `u2f` and the other method names follow the v4.22.1 proto.
 */
function fakeIdp({ accounts = LIVE, events = {}, methods = {}, factors = {}, phones = {}, fail = {} } = {}) {
  const users = new Map();
  let clock = 0;
  let next = 0;
  const add = (username, verified) => {
    const id = `id-${(next += 1)}`;
    users.set(id, { id, username, verified, passwordChanged: undefined, password: undefined, roleKeys: null });
    return id;
  };
  for (const account of accounts) users.get(add(account.username, account.emailVerified)).roleKeys = account.roleKeys;
  const calls = [];
  const keyOf = (id) => [...LIVE].find((a) => a.username === users.get(id)?.username)?.key;
  const answer = (method, path, body) => {
    const id = /users\/(id-\d+)/.exec(path)?.[1];
    if (path === "/v2/users") {
      const email = body.queries[0].emailQuery.emailAddress;
      const result = [...users.values()]
        .filter((u) => u.username === email)
        .map((u) => ({
          userId: u.id,
          username: u.username,
          human: {
            email: { email: u.username, isVerified: u.verified },
            ...(phones[u.id] ? { phone: { phone: phones[u.id], isVerified: true } } : {}),
            passwordChanged: u.passwordChanged,
          },
        }));
      return result.length ? { result } : {};
    }
    if (path === "/management/v1/projects/_search") return { result: [{ id: "p1", name: "ds-platform-dev" }] };
    if (path === "/management/v1/users/grants/_search") {
      const user = users.get(body.queries[0].userIdQuery.userId);
      return user.roleKeys ? { result: [{ id: "g", projectId: "p1", roleKeys: user.roleKeys }] } : {};
    }
    if (path === "/auth/v1/users/me") return { user: { details: { resourceOwner: "org" } } };
    if (path === "/admin/v1/events/_search") {
      const count = events[keyOf(body.aggregateId)] ?? 3;
      return count > body.sequence
        ? { events: [{ aggregate: { id: body.aggregateId }, sequence: String(body.sequence + 1) }] }
        : {};
    }
    if (path.endsWith("/auth_factors/_search")) return keyOf(id) in factors ? factors[keyOf(id)] : {};
    if (path.endsWith("/authentication_methods")) return { authMethodTypes: methods[keyOf(id)] ?? [PASSWORD_METHOD] };
    if (method === "GET") {
      const user = users.get(id);
      return user ? { user: { userId: id, username: user.username } } : 404;
    }
    if (method === "DELETE") {
      users.delete(id);
      return {};
    }
    if (path === "/v2/users/new" && [...users.values()].some((u) => u.username === body.username)) return 409;
    if (path === "/v2/users/new") return { id: add(body.username, body.human.email.isVerified === true) };
    if (path.endsWith("/password")) {
      const user = users.get(id);
      user.password = body.newPassword.password;
      user.passwordChanged = `t${(clock += 1)}`;
      return { details: { changeDate: user.passwordChanged } };
    }
    if (path.endsWith("/grants")) {
      if (users.get(id).roleKeys) return 409;
      users.get(id).roleKeys = body.roleKeys;
      return {};
    }
    throw new Error(`unrouted: ${method} ${path}`);
  };
  const client = createIdpClient({
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
    fetch: async (url, init) => {
      const path = new URL(url).pathname;
      const body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({ method: init.method, path, body });
      const failing = Object.entries(fail).find(([part]) => `${init.method} ${path}`.includes(part));
      if (failing) return { ok: false, status: failing[1] };
      idp.before?.(init.method, path);
      const json = answer(init.method, path, body);
      if (typeof json === "number") return { ok: false, status: json };
      return { ok: true, status: 200, json: async () => json };
    },
  });
  const idp = {
    client,
    users,
    calls,
    add,
    fail,
    of: (account) => [...users.values()].find((u) => u.username === account.username),
    sent: (method, part) => calls.filter((c) => c.method === method && c.path.includes(part)),
  };
  return idp;
}

function stateFile(text = "") {
  const file = { text, writes: 0 };
  file.state = {
    read: async () => file.text,
    write: async (next) => {
      file.text = next;
      file.writes += 1;
    },
  };
  return file;
}

async function converge(idp, { file, passwords = PASSWORDS, accounts = LIVE, replaceLongHistories } = {}) {
  const lines = [];
  const subjects = await convergeGoldenIdentities({
    client: idp.client,
    accounts,
    passwords,
    passwordState: file?.state,
    replaceLongHistories,
    wait: async () => {},
    log: (line) => lines.push(line),
  });
  return { subjects, log: lines.join("\n") };
}

const passwordWrites = (idp) => idp.sent("POST", "/password").length;

// --- A: an unchanged password is not written again -----------------------------

test("the second converge writes no password, for the owner's accounts too", async () => {
  const idp = fakeIdp();
  const file = stateFile();
  const first = await converge(idp, { file });
  assert.equal(passwordWrites(idp), LIVE.length);
  assert.match(first.log, /is written: no record of an earlier write/);
  const second = await converge(idp, { file });
  assert.equal(passwordWrites(idp), LIVE.length);
  assert.match(second.log, /password of golden\.admin@example\.test is unchanged — not written/);
  assert.equal(file.writes, 1);
  // Neither the file nor the log tells a password.
  for (const password of Object.values(PASSWORDS)) {
    assert.ok(!`${file.text}${first.log}${second.log}`.includes(password));
  }
});

test("equal passwords of two accounts leave different digests", async () => {
  const file = stateFile();
  await converge(fakeIdp(), { file });
  const records = parsePasswordState(file.text);
  assert.notEqual(
    records[VERIFIED.username].digest,
    records["golden.doctor.verified.w1@example.test"].digest,
  );
});

test("a password is written when its value in stage.env changed", async () => {
  const idp = fakeIdp();
  const file = stateFile();
  await converge(idp, { file });
  const passwords = { ...PASSWORDS, DS_GOLDEN_PASSWORD_ADMIN: "Another-1!" };
  const { log } = await converge(idp, { file, passwords });
  assert.equal(passwordWrites(idp), LIVE.length + 1);
  assert.match(log, /golden\.admin@example\.test is written: its configured value changed/);
  assert.equal(idp.of(LIVE.find((a) => a.key === "admin")).password, "Another-1!");
});

test("a password is written when something else changed it at the IdP", async () => {
  const idp = fakeIdp();
  const file = stateFile();
  await converge(idp, { file });
  Object.assign(idp.of(VERIFIED), { password: "Someone-else-1!", passwordChanged: "t999" });
  const { log } = await converge(idp, { file });
  assert.match(log, /doctor\.verified@example\.test is written: it was changed at the IdP since/);
  assert.equal(idp.of(VERIFIED).password, PASSWORDS[VERIFIED.passwordEnvVar]);
});

test("a password is written when the account is not the one recorded", async () => {
  const idp = fakeIdp();
  const file = stateFile();
  await converge(idp, { file });
  const state = JSON.parse(file.text);
  state.accounts[VERIFIED.username].userId = "id-old";
  file.text = JSON.stringify(state);
  assert.match((await converge(idp, { file })).log, /doctor\.verified@example\.test is written: the account is new/);
});

test("a missing, broken or unreadable state file means every password is written", async () => {
  for (const text of ["", "{", "[]", '{"version":2}', '{"version":1,"accounts":{"golden.admin@example.test":5}}']) {
    const idp = fakeIdp();
    await converge(idp, { file: stateFile(text) });
    assert.equal(passwordWrites(idp), LIVE.length);
  }
  const idp = fakeIdp();
  const file = stateFile();
  file.state.read = async () => {
    throw new Error("permission denied");
  };
  assert.match((await converge(idp, { file })).log, /could not be read \(permission denied\)/);
  assert.equal(passwordWrites(idp), LIVE.length);
});

// --- B: a fresh account past the limit -----------------------------------------

test("an account past the limit is replaced by the same one with a new id", async () => {
  const idp = fakeIdp({ events: { doctorVerified: GOLDEN_EVENT_LIMIT + 1 } });
  const file = stateFile();
  const before = await converge(idp, { file });
  const { subjects, log } = await converge(idp, { file, replaceLongHistories: true });
  const user = idp.of(VERIFIED);
  assert.notEqual(subjects[VERIFIED.subjectEnvVar], before.subjects[VERIFIED.subjectEnvVar]);
  assert.equal(subjects[VERIFIED.subjectEnvVar], user.id);
  assert.equal(user.password, PASSWORDS[VERIFIED.passwordEnvVar]);
  assert.equal(user.verified, true);
  assert.deepEqual(user.roleKeys, VERIFIED.roleKeys);
  assert.deepEqual(idp.sent("DELETE", "/v2/users/").length, 1);
  assert.match(log, /removed golden\.doctor\.verified@example\.test: over 2000 events/);
  // Everybody else keeps id and password.
  for (const account of LIVE.filter((a) => a !== VERIFIED)) {
    assert.equal(subjects[account.subjectEnvVar], before.subjects[account.subjectEnvVar]);
  }
  assert.equal(passwordWrites(idp), LIVE.length + 1);
});

test("an account at the limit is kept, and nothing is counted unless the slot asks", async () => {
  const events = { doctorVerified: GOLDEN_EVENT_LIMIT };
  const idp = fakeIdp({ events });
  await converge(idp, { replaceLongHistories: true });
  assert.equal(idp.sent("DELETE", "").length, 0);
  const other = fakeIdp({ events: { doctorVerified: 50_000 } });
  await converge(other);
  assert.equal(other.sent("POST", "/events/_search").length, 0);
  assert.equal(other.sent("DELETE", "").length, 0);
});

test("only the suite's accounts are ever replaced, whatever their history", async () => {
  assert.deepEqual(
    [...GOLDEN_RECREATE_KEYS],
    ["doctorVerified", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `doctorVerifiedW${n}`)],
  );
  for (const account of LIVE.filter((a) => GOLDEN_RECREATE_KEYS.includes(a.key))) {
    assert.equal(account.mfaEnrolled, false);
  }
  for (const account of [STAGE_AGENT_ADMIN, STAGE_AGENT_COMMITTEE]) {
    assert.ok(!GOLDEN_RECREATE_KEYS.includes(account.key));
  }
  const events = Object.fromEntries(LIVE.map((account) => [account.key, 50_000]));
  const idp = fakeIdp({ events });
  const kept = LIVE.filter((a) => !GOLDEN_RECREATE_KEYS.includes(a.key));
  assert.deepEqual(kept.map((a) => a.key), ["doctorUnverified", "doctorMfa", "admin"]);
  const ids = kept.map((account) => idp.of(account).id);
  await converge(idp, { replaceLongHistories: true });
  assert.deepEqual(kept.map((account) => idp.of(account).id), ids);
  assert.equal(idp.sent("DELETE", "").length, GOLDEN_RECREATE_KEYS.length);
});

test("the code factors the api enrols by itself do not keep an account", async () => {
  const cases = [
    { methods: [PASSWORD_METHOD, EMAIL_CODE_METHOD], result: [factor("otpEmail")] },
    { methods: [EMAIL_CODE_METHOD, SMS_CODE_METHOD, PASSWORD_METHOD], result: [factor("otpEmail"), factor("otpSms")] },
  ];
  for (const { methods, result } of cases) {
    const idp = fakeIdp({
      events: { doctorVerified: 50_000 },
      methods: { doctorVerified: methods },
      factors: { doctorVerified: { result } },
    });
    const id = idp.of(VERIFIED).id;
    const { subjects } = await converge(idp, { replaceLongHistories: true });
    assert.equal(idp.sent("DELETE", "").length, 1);
    assert.notEqual(subjects[VERIFIED.subjectEnvVar], id);
    assert.equal(idp.of(VERIFIED).password, PASSWORDS[VERIFIED.passwordEnvVar]);
  }
});

test("any other method, or no clear answer about one, keeps the account", async () => {
  const events = { doctorVerified: 50_000 };
  const methods = (...names) => ({ methods: { doctorVerified: names } });
  const factors = (answer) => ({ factors: { doctorVerified: answer } });
  const cases = [
    [methods(PASSWORD_METHOD, TOTP_METHOD), /AUTHENTICATION_METHOD_TYPE_TOTP/],
    [methods(PASSWORD_METHOD, EMAIL_CODE_METHOD, TOTP_METHOD), /AUTHENTICATION_METHOD_TYPE_TOTP/],
    [methods("AUTHENTICATION_METHOD_TYPE_PASSKEY", PASSWORD_METHOD), /TYPE_PASSKEY/],
    [methods(PASSWORD_METHOD, "AUTHENTICATION_METHOD_TYPE_U2F"), /TYPE_U2F/],
    [methods(PASSWORD_METHOD, "AUTHENTICATION_METHOD_TYPE_IDP"), /TYPE_IDP/],
    [methods(PASSWORD_METHOD, "AUTHENTICATION_METHOD_TYPE_NEW"), /TYPE_NEW/],
    [methods(PASSWORD_METHOD, 9), /signed in to in another way \(9\)/],
    [methods(), /did not say/],
    [methods(EMAIL_CODE_METHOD), /did not say/],
    // The factor search alone names it.
    [factors({ result: [factor("otp")] }), /\(otp\)/],
    [factors({ result: [factor("otpEmail"), factor("otp")] }), /\(otp\)/],
    [factors({ result: [factor("u2f")] }), /\(u2f\)/],
    [factors({ result: [factor("somethingNew")] }), /\(somethingNew\)/],
    [factors({ result: [{ ...factor("otpEmail"), otp: {} }] }), /\(otpEmail\+otp\)/],
    [factors({ result: [{ state: "AUTH_FACTOR_STATE_READY" }] }), /unnamed factor/],
    [factors({ result: [null] }), /unnamed factor/],
    [factors({ result: "none" }), /did not say/],
    [factors(null), /did not say/],
    [{ fail: { "/authentication_methods": 503 } }, /did not say.*503/],
    [{ fail: { "/auth_factors/_search": 503 } }, /did not say.*503/],
    [{ fail: { "/events/_search": 403 } }, /could not be counted.*403/],
  ];
  for (const [setup, reason] of cases) {
    const idp = fakeIdp({ events, ...setup });
    const id = idp.of(VERIFIED).id;
    const { subjects, log } = await converge(idp, { replaceLongHistories: true });
    assert.equal(idp.sent("DELETE", "").length, 0, String(reason));
    assert.equal(subjects[VERIFIED.subjectEnvVar], id);
    assert.match(log, reason);
  }
});

test("a phone somebody gave a replaced account is reported, without the number", async () => {
  const phones = {};
  const idp = fakeIdp({ events: { doctorVerified: 50_000 }, phones });
  phones[idp.of(VERIFIED).id] = "+70000000001";
  const { log } = await converge(idp, { replaceLongHistories: true });
  assert.match(log, /golden\.doctor\.verified@example\.test had a phone number/);
  assert.doesNotMatch(log, /70000000001/);
});

test("an email hit that is another account is never deleted", async () => {
  const idp = fakeIdp({ events: { doctorVerified: 50_000 } });
  const real = idp.client.request;
  idp.client.request = async (method, path, ...rest) => {
    const data = await real(method, path, ...rest);
    if (path === "/v2/users") for (const user of data.result ?? []) user.username = "someone.else";
    return data;
  };
  assert.match((await converge(idp, { replaceLongHistories: true })).log, /not exactly this one/);
  assert.equal(idp.sent("DELETE", "").length, 0);
});

test("a run that died between the delete and the create is finished by any next converge", async () => {
  const idp = fakeIdp({ events: { doctorVerified: 50_000 }, fail: { "POST /v2/users/new": 500 } });
  await assert.rejects(converge(idp, { replaceLongHistories: true }), IdpError);
  assert.equal(idp.of(VERIFIED), undefined);
  delete idp.fail["POST /v2/users/new"];
  const { subjects } = await converge(idp);
  assert.equal(subjects[VERIFIED.subjectEnvVar], idp.of(VERIFIED).id);
  assert.equal(idp.of(VERIFIED).password, PASSWORDS[VERIFIED.passwordEnvVar]);
});

test("each account is created right after its own delete", async () => {
  const events = Object.fromEntries(GOLDEN_RECREATE_KEYS.map((key) => [key, 50_000]));
  const idp = fakeIdp({ events });
  await converge(idp, { replaceLongHistories: true });
  const order = idp.calls
    .filter((c) => c.method === "DELETE" || c.path === "/v2/users/new")
    .map((c) => c.method);
  assert.deepEqual(order, GOLDEN_RECREATE_KEYS.flatMap(() => ["DELETE", "POST"]));

  // A delete that fails leaves nobody absent.
  const failing = fakeIdp({ events });
  const third = LIVE.find((account) => account.key === GOLDEN_RECREATE_KEYS[2]);
  failing.fail[`DELETE /v2/users/${failing.of(third).id}`] = 500;
  await assert.rejects(converge(failing, { replaceLongHistories: true }), IdpError);
  assert.equal(failing.users.size, LIVE.length);
});

test("an account a parallel converge created first is taken over", async () => {
  const idp = fakeIdp({ events: { doctorVerified: 50_000 } });
  let other;
  idp.before = (method, path) => {
    if (path !== "/v2/users/new" || other) return;
    other = idp.add(VERIFIED.username, true);
    idp.users.get(other).roleKeys = VERIFIED.roleKeys;
  };
  const { subjects, log } = await converge(idp, { replaceLongHistories: true });
  assert.equal(subjects[VERIFIED.subjectEnvVar], other);
  assert.equal(idp.of(VERIFIED).password, PASSWORDS[VERIFIED.passwordEnvVar]);
  assert.match(log, /was created by another converge — taken over/);
});

test("a grant the parallel converge writes in between is accepted", async () => {
  const idp = fakeIdp({ events: { doctorVerified: 50_000 } });
  idp.before = (method, path) => {
    if (method === "POST" && /id-\d+\/grants$/.test(path)) idp.of(VERIFIED).roleKeys = VERIFIED.roleKeys;
  };
  const { subjects } = await converge(idp, { replaceLongHistories: true });
  assert.equal(subjects[VERIFIED.subjectEnvVar], idp.of(VERIFIED).id);
});

test("a create refused for a name nobody is found under fails", async () => {
  const idp = fakeIdp({ events: { doctorVerified: 50_000 }, fail: { "POST /v2/users/new": 409 } });
  await assert.rejects(converge(idp, { replaceLongHistories: true }), /refuses to create .* as existing/);
});

test("a password state that cannot be written does not stop the converge", async () => {
  const idp = fakeIdp();
  const file = stateFile();
  file.state.write = async () => {
    throw new Error("disk full");
  };
  const { subjects, log } = await converge(idp, { file });
  assert.equal(subjects[VERIFIED.subjectEnvVar], idp.of(VERIFIED).id);
  assert.match(log, /could not be written \(disk full\)/);
});

test("the subjects read again are only those the IdP confirms", async () => {
  const idp = fakeIdp();
  const { subjects } = await converge(idp);
  assert.deepEqual(await readCurrentSubjects({ client: idp.client, subjects }), subjects);
  // Replaced by another converge: the given id is gone, the new one is found.
  idp.users.delete(subjects[VERIFIED.subjectEnvVar]);
  const fresh = idp.add(VERIFIED.username, true);
  // Being replaced right now: nobody is there.
  idp.users.delete(subjects.DS_GOLDEN_SUB_DOCTOR_VERIFIED_W1);
  const current = await readCurrentSubjects({ client: idp.client, subjects });
  assert.equal(current[VERIFIED.subjectEnvVar], fresh);
  assert.ok(!("DS_GOLDEN_SUB_DOCTOR_VERIFIED_W1" in current));
  assert.equal(current.DS_GOLDEN_SUB_ADMIN, subjects.DS_GOLDEN_SUB_ADMIN);
});

// --- the subjects on the box ----------------------------------------------------

const subjectsWith = (over = {}) => ({
  ...Object.fromEntries(GOLDEN_IDP_ACCOUNTS.map((a) => [a.subjectEnvVar, `sub-${a.key}`])),
  ...over,
});

/**
 * Databases as `{ name: { users, signInRecords } }`: `users` maps a username to the
 * subject its row holds (`null`: no `users` table), `signInRecords` says whether that
 * table is there (it is not in the older `ds_golden`). A statement that names a missing
 * table fails, as in Postgres.
 */
function fakeBox({ databases, idp = subjectsWith(), file = renderGoldenSubjectsEnv(subjectsWith()), failOn = {} }) {
  const box = { idp, file, ran: [], asked: [], databases };
  const effects = {
    readSubjects: async () => box.idp,
    readFile: async () => box.file,
    writeFile: async (text) => {
      box.ran.push("write");
      box.file = text;
    },
    redis: async (args) => {
      box.ran.push(`redis ${args[3]}`);
      return "1";
    },
    query: async (database, statement) => {
      if (statement === LIST_DATABASES_STATEMENT) return Object.keys(databases).join("\r\n");
      box.asked.push(database);
      failOn[database]?.(databases);
      const { users, signInRecords } = databases[database];
      if (statement === SIGN_IN_RECORDS_STATEMENT) return signInRecords ? "t\n" : "f\n";
      if (!users) throw new Error('relation "users" does not exist');
      if (statement.includes("sign_in_host_records") && !signInRecords) {
        throw new Error('relation "sign_in_host_records" does not exist');
      }
      const wanted = [...statement.matchAll(/\('([^']+@[^']+)', '([^']+)'\)/g)];
      const stale = [...new Map(wanted.map(([, email, sub]) => [email, sub]))].filter(
        ([email, sub]) => users[email] && users[email] !== sub,
      );
      if (statement.startsWith("SELECT")) return stale.map(([email]) => users[email]).join("\n");
      box.ran.push(`update ${database}`);
      for (const [email, sub] of stale) users[email] = sub;
      return "";
    },
  };
  box.align = () => alignGoldenSubjects({ ...effects, log: () => {} });
  return box;
}

const FRESH = "sub-fresh";
const NEW = subjectsWith({ [VERIFIED.subjectEnvVar]: FRESH });
/** A migrated slot database, and `ds_golden` as it is on stage: no table, no worker rows. */
const slotDb = (sub = "sub-doctorVerified") => ({
  signInRecords: true,
  users: Object.fromEntries(LIVE.map((a) => [a.username, a === VERIFIED ? sub : `sub-${a.key}`])),
});
const oldTemplate = (sub = "sub-doctorVerified") => ({
  signInRecords: false,
  users: { [VERIFIED.username]: sub, "golden.admin@example.test": "sub-admin" },
});
const held = (box, database) => box.databases[database].users[VERIFIED.username];

test("a new subject reaches the old template and every slot database, then the file", async () => {
  const box = fakeBox({
    idp: NEW,
    databases: { ds_golden: oldTemplate(), ds_golden_prev: slotDb(), ds_main: slotDb(), ds_pr_7: slotDb(), ds_pr_12: slotDb(FRESH), ds_stage: { users: null }, postgres: { users: null }, zitadel: { users: null } },
  });
  assert.deepEqual(await box.align(), { moved: ["ds_golden", "ds_main", "ds_pr_7"] });
  // The sessions go first: once the row has moved, nothing names the old subject.
  assert.deepEqual(box.ran, [
    "redis sub-doctorVerified",
    "update ds_golden",
    "redis sub-doctorVerified",
    "update ds_main",
    "redis sub-doctorVerified",
    "update ds_pr_7",
    "write",
  ]);
  for (const database of ["ds_golden", "ds_main", "ds_pr_7", "ds_pr_12"]) assert.equal(held(box, database), FRESH);
  assert.equal(held(box, "ds_golden_prev"), "sub-doctorVerified");
  assert.ok(!box.asked.includes("ds_stage"));
  assert.deepEqual(parseGoldenSubjectsEnv(box.file), NEW);
  box.ran.length = 0;
  assert.deepEqual(await box.align(), { moved: [] });
  assert.deepEqual(box.ran, []);
});

test("a replaced worker without a row in the old template is nothing to do there", async () => {
  const idp = subjectsWith({ DS_GOLDEN_SUB_DOCTOR_VERIFIED_W1: "sub-w1-fresh" });
  const box = fakeBox({ idp, databases: { ds_golden: oldTemplate(), ds_main: slotDb() } });
  assert.deepEqual(await box.align(), { moved: ["ds_main"] });
});

test("a selected database without a `users` table is an error", async () => {
  const box = fakeBox({ idp: NEW, databases: { ds_golden: { users: null }, ds_main: slotDb() } });
  await assert.rejects(box.align(), /not aligned in ds_golden \(relation "users" does not exist\)/);
  assert.equal(held(box, "ds_main"), FRESH);
});

test("an interrupted alignment is finished though an older branch rewrote the file", async () => {
  const failOn = {
    ds_golden: () => {
      throw new Error("connection lost");
    },
  };
  const databases = { ds_golden: oldTemplate(), ds_main: slotDb(), ds_pr_7: slotDb() };
  const box = fakeBox({ idp: NEW, databases, failOn });
  await assert.rejects(box.align(), /not aligned in ds_golden \(connection lost\)/);
  assert.equal(held(box, "ds_pr_7"), FRESH);
  // The converge of an older branch: the file is current, no database is asked.
  box.file = renderGoldenSubjectsEnv(NEW);
  delete failOn.ds_golden;
  databases.ds_main = slotDb();
  assert.deepEqual(await box.align(), { moved: ["ds_golden", "ds_main"] });
  assert.equal(held(box, "ds_golden"), FRESH);
});

test("a late run never moves a database back to a removed subject", async () => {
  const box = fakeBox({ databases: { ds_golden: oldTemplate(), ds_main: slotDb(FRESH) }, file: renderGoldenSubjectsEnv(NEW) });
  // Read before the replacement, moved after it: the second read is the one that counts.
  const reads = [subjectsWith(), NEW];
  Object.defineProperty(box, "idp", { get: () => (reads.length > 1 ? reads.shift() : reads[0]) });
  await box.align();
  assert.equal(held(box, "ds_main"), FRESH);
  assert.deepEqual(parseGoldenSubjectsEnv(box.file), NEW);
});

test("an account the IdP does not confirm is left alone, and the file is not written", async () => {
  const { [VERIFIED.subjectEnvVar]: gone, ...rest } = subjectsWith({ DS_GOLDEN_SUB_ADMIN: "sub-admin-2" });
  assert.ok(gone);
  const box = fakeBox({ idp: rest, databases: { ds_main: slotDb("sub-other") } });
  const { file } = box;
  await box.align();
  assert.equal(held(box, "ds_main"), "sub-other");
  assert.equal(box.databases.ds_main.users["golden.admin@example.test"], "sub-admin-2");
  assert.equal(box.file, file);
});

test("a database that fails once is tried again; one dropped meanwhile is no failure", async () => {
  let failures = 1;
  const box = fakeBox({
    idp: NEW,
    databases: { ds_golden: oldTemplate(), ds_pr_7: slotDb() },
    failOn: {
      ds_golden: () => {
        if (failures-- > 0) throw new Error("terminating connection");
      },
      ds_pr_7: (databases) => delete databases.ds_pr_7,
    },
  });
  assert.deepEqual(await box.align(), { moved: ["ds_golden"] });
  assert.deepEqual(parseGoldenSubjectsEnv(box.file), NEW);
});

test("the statements move the subject and nothing else of the row's identity", () => {
  assert.match(staleSubjectsStatement(NEW), /^SELECT u\.zitadel_sub FROM users u JOIN/);
  const move = moveSubjectsStatement(NEW, { signInRecords: true });
  assert.match(move, /DELETE FROM sign_in_host_records .*r\.subject = u\.zitadel_sub; UPDATE users/);
  assert.match(move, /SET zitadel_sub = wanted\.sub, deactivated_at = NULL, updated_at = now\(\) FROM/);
  assert.ok(move.includes("('golden.doctor.verified@example.test', 'sub-fresh')"));
  assert.match(moveSubjectsStatement(NEW, { signInRecords: false }), /^UPDATE users/);
  // The synthetic subject of the deleted doctor belongs to no IdP account.
  assert.ok(!move.includes("golden.doctor.deleted@example.test"));
  assert.throws(() => staleSubjectsStatement({ ...NEW, DS_GOLDEN_SUB_ADMIN: "x'; --" }), IdpError);
});

test("the session drop covers every slot's logical database", () => {
  const args = dropSessionsArgs("sub-old");
  assert.deepEqual(args.slice(2), ["0", "sub-old", String(REDIS_DB_MAX + 1)]);
});

test("only `main` replaces accounts, not under a hold, and every run aligns again at its end", async () => {
  for (const [slot, mainHeld, replaces] of [["main", false, true], ["main", true, false], ["pr-7", false, false]]) {
    const seen = [];
    const aligned = [];
    await runSlotCommand({
      options: { command: "reset-identities", slot, actor: "x" },
      liveSlots: { [slot]: { images: [] } },
      baseDomain: "stage.example.test",
      mainHeld,
      effects: {
        sh: async () => {},
        write: async () => {},
        append: async () => {},
        alignSubjects: async (subjects) => aligned.push(subjects),
        idp: async (step) => {
          seen.push(step);
          return step.op === "golden-identities" ? NEW : { subject: step.op };
        },
      },
    });
    assert.equal(seen[0].replaceLongHistories, replaces);
    assert.deepEqual(aligned, [NEW, NEW]);
  }
});
