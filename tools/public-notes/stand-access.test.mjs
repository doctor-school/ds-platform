// Tests for tools/public-notes/stand-access.mjs (#4729). The box read and the page are
// fakes; the real sign-in is proven by the live run recorded on the PR.
import assert from "node:assert/strict";
import test from "node:test";

import { stageStaffFor, totpCode } from "../staging/idp.mjs";
import {
  readAgentAdmin,
  signInAgentAdmin,
  signInScreenInPage,
  stageGate,
} from "./stand-access.mjs";

const TOKEN = "ab12".repeat(16);
const BOX = {
  STAGE_BASE_DOMAIN: "stage.example.test",
  STAGE_GATE_TOKEN: TOKEN,
};
const TRIO = {
  STAGE_BASE_DOMAIN: "other.example.test",
  E2E_HTTP_USER: "stage",
  E2E_HTTP_PASS: "secret",
};

test("stageGate: the exported trio wins and the box is not read", async () => {
  const gate = await stageGate(TRIO, () => assert.fail("box read"));
  assert.deepEqual(gate, {
    baseDomain: "other.example.test",
    httpCredentials: { username: "stage", password: "secret" },
    token: null,
  });
});

test("stageGate: without the whole trio, exactly two named keys are read from the box", async () => {
  for (const env of [{}, { ...TRIO, E2E_HTTP_PASS: "" }]) {
    const reads = [];
    const gate = await stageGate(env, async (path, keys) => {
      reads.push([path, [...keys]]);
      return BOX;
    });
    assert.deepEqual(reads, [
      ["/etc/ds-platform/stage.env", ["STAGE_BASE_DOMAIN", "STAGE_GATE_TOKEN"]],
    ]);
    assert.deepEqual(gate, {
      baseDomain: "stage.example.test",
      httpCredentials: null,
      token: TOKEN,
    });
  }
});

test("stageGate: no ssh access is a refusal naming both ways in", async () => {
  await assert.rejects(
    stageGate({}, async () => {
      throw new Error("ssh capture on ds-stage-1 exited 255");
    }),
    (e) => {
      assert.match(e.message, /exited 255/);
      assert.match(e.message, /ssh access to the stage box/);
      assert.match(
        e.message,
        /STAGE_BASE_DOMAIN, E2E_HTTP_USER and E2E_HTTP_PASS/,
      );
      assert.equal(e.exitCode, 2);
      return true;
    },
  );
});

test("stageGate: an unusable token is refused without being quoted", async () => {
  for (const token of [undefined, "", "leaky\nvalue"])
    await assert.rejects(
      stageGate({}, async () => ({ ...BOX, STAGE_GATE_TOKEN: token })),
      (e) => /STAGE_GATE_TOKEN/.test(e.message) && !/leaky/.test(e.message),
    );
});

const STAGE_AGENT_ADMIN = stageStaffFor("main").admin;
const SECRETS = {
  [STAGE_AGENT_ADMIN.passwordEnvVar]: "pw-never-shown",
  [STAGE_AGENT_ADMIN.totpEnvVar]: "JBSWY3DPEHPK3PXP",
};

test("readAgentAdmin reads the agent admin's own file, and names the fix when it is incomplete", async () => {
  const reads = [];
  assert.deepEqual(
    await readAgentAdmin("main", async (path, keys) => {
      reads.push([path, keys]);
      return SECRETS;
    }),
    SECRETS,
  );
  assert.deepEqual(reads, [
    [
      "/etc/ds-platform/stage-agent-admin.env",
      [STAGE_AGENT_ADMIN.passwordEnvVar, STAGE_AGENT_ADMIN.totpEnvVar],
    ],
  ]);
  await assert.rejects(
    readAgentAdmin("pr-7", async () => ({})),
    /reset-identities/,
  );
  await assert.rejects(
    readAgentAdmin("pr-7", async () => {
      throw new Error("exited 255");
    }),
    /ssh access to the stage box/,
  );
});

const STAND = {
  slot: "main",
  label: "slot main",
  origin: "https://admin-main.stage.example.test",
};

/** A page whose sign-in screens settle in the given order, on a clock it advances itself. */
function fakePage(screens, { origin = STAND.origin, failOn = null } = {}) {
  const log = [];
  const clock = { now: 1_800_000_010_000 };
  return {
    log,
    now: () => clock.now,
    async goto(path) {
      log.push(["goto", path]);
    },
    url: () => `${origin}/login`,
    async waitForFunction() {
      const value = screens.shift();
      return { jsonValue: async () => value };
    },
    async waitForTimeout(ms) {
      log.push(["wait", ms]);
      clock.now += ms;
    },
    locator: (selector) => ({
      async evaluate(_fn, value) {
        if (failOn === selector)
          throw new Error(`Timeout; call log: ${String(value)}`);
        log.push(["type", selector, value]);
      },
      async click() {
        log.push(["click", selector]);
      },
    }),
  };
}
const signIn = (page) =>
  signInAgentAdmin(page, { stand: STAND, secrets: SECRETS, now: page.now });
const typed = (page) =>
  page.log.filter((l) => l[0] === "type").map((l) => l[2]);

test("signInAgentAdmin: password, then the current code", async () => {
  const page = fakePage(["login", "challenge", "in"]);
  const at = page.now();
  await signIn(page);
  assert.deepEqual(typed(page), [
    "golden.admin.agent@example.test",
    "pw-never-shown",
    totpCode(SECRETS[STAGE_AGENT_ADMIN.totpEnvVar], at),
  ]);
});

test("#5118: a PR slot is entered as the PR slots' own agent admin, with its own file", async () => {
  const reads = [];
  await readAgentAdmin("pr-7", async (path) => (reads.push(path), SECRETS));
  assert.deepEqual(reads, ["/etc/ds-platform/stage-pr-agent-admin.env"]);
  const page = fakePage(["login", "challenge", "in"]);
  await signInAgentAdmin(page, { stand: { ...STAND, slot: "pr-7" }, secrets: SECRETS, now: page.now });
  assert.equal(typed(page)[0], "golden.admin.agent.pr@example.test");
});

test("signInAgentAdmin: a refused (replayed) code waits for the next one", async () => {
  const page = fakePage(["login", "challenge", "refused", "challenge", "in"]);
  await signIn(page);
  const codes = typed(page).slice(2);
  assert.equal(codes.length, 2);
  assert.notEqual(codes[0], codes[1]);
});

test("signInAgentAdmin stops: wrong password, no factor, three refused codes, a foreign origin", async () => {
  await assert.rejects(signIn(fakePage(["login", "refused"])), /«refused»/);
  const enroll = fakePage(["login", "enroll"]);
  await assert.rejects(signIn(enroll), /reset-identities/);
  assert.equal(typed(enroll).length, 2, "never types into the enrolment form");
  const refused = fakePage([
    "login",
    "challenge",
    "refused",
    ...["challenge", "refused"],
    ...["challenge", "refused"],
  ]);
  await assert.rejects(signIn(refused), /code challenge/);
  assert.equal(typed(refused).length, 5);
  const foreign = fakePage(["login"], { origin: "https://example.test" });
  await assert.rejects(signIn(foreign), /admin origin/);
  assert.deepEqual(typed(foreign), []);
});

test("signInAgentAdmin: a browser error is reported by its step, never by its text", async () => {
  const page = fakePage(["login"], { failOn: "#password" });
  await assert.rejects(signIn(page), (e) => {
    assert.match(e.message, /submitting the password/);
    assert.doesNotMatch(`${e.stack} ${e.cause}`, /pw-never-shown/);
    return true;
  });
});

test("signInScreenInPage: the settled screen per path", () => {
  const at = (pathname, shown, after) => {
    const saved = ["document", "location"].map((k) => [
      k,
      Object.getOwnPropertyDescriptor(globalThis, k),
    ]);
    const define = (k, value) =>
      Object.defineProperty(globalThis, k, { value, configurable: true });
    define("location", { pathname });
    define("document", {
      querySelector: (sel) =>
        shown.some((s) => sel.includes(s))
          ? { getClientRects: () => [{}] }
          : null,
    });
    try {
      return signInScreenInPage({ after });
    } finally {
      for (const [k, d] of saved)
        if (d) Object.defineProperty(globalThis, k, d);
        else delete globalThis[k];
    }
  };
  assert.equal(at("/login", [], "open"), false);
  assert.equal(at("/login", ["#email"], "open"), "login");
  assert.equal(at("/login", ["#email"], "password"), false);
  assert.equal(at("/login", ["#email", "login-error"], "password"), "refused");
  assert.equal(
    at("/mfa/challenge", ["challenge-form"], "password"),
    "challenge",
  );
  assert.equal(at("/mfa/challenge", ["challenge-form"], "code"), false);
  assert.equal(at("/mfa/challenge", ["mfa-error"], "code"), "refused");
  assert.equal(at("/mfa/enroll", [], "password"), "enroll");
  assert.equal(at("/events", [], "code"), "in");
});
