import assert from "node:assert/strict";
import test from "node:test";
import { idpHostname, slotHostnames } from "../staging/slot.mjs";
import { assertAuthBurstAllowed } from "./auth-burst.mjs";
import { assertRoomFanoutAllowed } from "./room-fanout.mjs";
import { ROOM_POLLS_SLOT_ENV, roomPollsGate } from "./room-polls-gate.mjs";

const BASE = "stage.doctor.school";
const API = `https://api-pr-12.${BASE}`;
const NAMED = { [ROOM_POLLS_SLOT_ENV]: "pr-12" };
const refused = /REFUSING to run room-polls/;

test("without a named slot room-polls refuses every stage and production name", () => {
  for (const origin of [
    API,
    `https://api-main.${BASE}`,
    `https://id.${BASE}`,
    "https://api.doctor.school",
    "https://doctor.school",
    "http://77.233.220.222",
  ])
    assert.throws(() => roomPollsGate(origin, {}), refused, origin);
  assert.doesNotThrow(() => roomPollsGate("http://localhost:3000", {}));
});

test("the named slot admits exactly its own hosts and the shared identity host, as tools/staging names them", () => {
  const { allowTarget, slot } = roomPollsGate(API, NAMED);
  assert.equal(slot, "pr-12");
  for (const host of [
    ...Object.values(slotHostnames("pr-12", BASE)),
    idpHostname(BASE),
  ]) {
    assert.doesNotThrow(() => allowTarget(`https://${host}/x?y=1`, "a"), host);
    assert.doesNotThrow(() => allowTarget(`https://${host}:443/`, "a"), host);
  }
  assert.doesNotThrow(() =>
    allowTarget(`wss://api-pr-12.${BASE}/connection/websocket`, "a"),
  );
});

test("everything else stays refused while a slot is named", () => {
  const { allowTarget } = roomPollsGate(API, NAMED);
  for (const url of [
    // main, other slots, other stage names
    `https://api-main.${BASE}`,
    `https://api-pr-1.${BASE}`,
    `https://api-pr-123.${BASE}`,
    `https://academy-entry-unavailable-pr-12.${BASE}`,
    `https://pr-12.${BASE}`,
    `https://${BASE}`,
    `https://s3.${BASE}`,
    `https://mailpit.${BASE}`,
    `https://sms-sink.${BASE}`,
    // production
    "https://api.doctor.school",
    "https://id.doctor.school",
    "https://login.doctor.school",
    "https://new.doctor.school",
    "https://doctor.school",
    // look-alikes
    `https://api-pr-12.${BASE}.example.com`,
    `https://xapi-pr-12.${BASE}`,
    `https://a.api-pr-12.${BASE}`,
    `https://api-pr-12-stage.doctor.school`,
    `https://api-pr-12.stage-doctor.school`,
    `https://api-pr-12.${BASE}@example.com`,
    `https://user:pw@api-pr-12.${BASE}`,
    // the fully qualified spelling, IP literals, other ports and schemes
    `https://api-pr-12.${BASE}.`,
    `https://id.${BASE}.`,
    "https://77.233.220.222",
    "https://0x4de9dcde",
    "https://[2a03:6f00::1]",
    "http://127.0.0.1:3000",
    `https://api-pr-12.${BASE}:8443`,
    `http://api-pr-12.${BASE}`,
    `ws://api-pr-12.${BASE}/connection/websocket`,
    // a slot run is a slot run: no other machine mixes in
    "http://localhost:3000",
    "https://example.com",
    "not a url",
    "",
  ])
    assert.throws(() => allowTarget(url, "a followed URL"), refused, url);
});

test("only an exact pr-<N> names a slot", () => {
  for (const name of [
    "main",
    "pr-0",
    "pr-012",
    "pr-",
    "12",
    "PR-12",
    "pr-12,pr-13",
    "pr-12 pr-13",
    "pr-*",
    "pr-12.",
    "pr-12\npr-13",
    "production",
  ])
    for (const origin of [
      API,
      `https://api-main.${BASE}`,
      "http://localhost:1",
    ])
      assert.throws(
        () => roomPollsGate(origin, { [ROOM_POLLS_SLOT_ENV]: name }),
        new RegExp(`${ROOM_POLLS_SLOT_ENV}.*pr-<N>`, "s"),
        `${name} ${origin}`,
      );
});

test("every origin the run is configured with passes the gate before any request", () => {
  for (const [name, value] of [
    ["LOADTEST_STOREFRONT_ORIGIN", `https://doctor-main.${BASE}`],
    ["LOADTEST_STOREFRONT_ORIGIN", "https://new.doctor.school"],
    ["LOADTEST_SIGN_IN_HOST_ORIGIN", "https://login.doctor.school"],
    ["LOADTEST_CENTRIFUGO_ORIGIN", `https://api-pr-13.${BASE}`],
  ])
    assert.throws(
      () => roomPollsGate(API, { ...NAMED, [name]: value }),
      new RegExp(`REFUSING to run room-polls.*${name}`, "s"),
      value,
    );
});

test("no confirmation and no address allowlist widens the gate", () => {
  const env = {
    LOADTEST_ROOM_PROD_CONFIRMED: "1",
    LOADTEST_SUPPRESSION_CONFIRMED: "1",
    LOADTEST_NON_PROD_IPS: "77.233.220.222",
  };
  for (const origin of ["https://api.doctor.school", API])
    assert.throws(() => roomPollsGate(origin, env), refused);
  for (const origin of ["https://api.doctor.school", "https://77.233.220.222"])
    assert.throws(() => roomPollsGate(origin, { ...env, ...NAMED }), refused);
});

test("the slot name opens nothing for the other scenarios", () => {
  assert.throws(() => assertRoomFanoutAllowed(API, NAMED), /REFUSING/);
  assert.throws(() => assertAuthBurstAllowed(API, NAMED), /REFUSING/);
});

test("a refusal names the origin only, never a code or a password of the URL", () => {
  const { allowTarget } = roomPollsGate(API, NAMED);
  assert.throws(
    () =>
      allowTarget("https://u:pw-1@new.doctor.school/cb?code=one-time", "cb"),
    (err) => {
      assert.match(err.message, /new\.doctor\.school/);
      assert.doesNotMatch(err.message, /one-time|pw-1/);
      return true;
    },
  );
});

test("the credentials of the stage gate go to the slot's own hosts only", () => {
  const { gateHeaders } = roomPollsGate(API, {
    ...NAMED,
    LOADTEST_STAGE_GATE_PASSWORD: "gate-pw",
  });
  const basic = `Basic ${Buffer.from("stage:gate-pw").toString("base64")}`;
  assert.deepEqual(gateHeaders(`${API}/v1/health`), { authorization: basic });
  assert.deepEqual(gateHeaders(`https://id.${BASE}/oauth/v2/authorize`), {});
  assert.deepEqual(gateHeaders("https://example.com"), {});
  const stand = roomPollsGate("http://localhost:3000", {
    LOADTEST_STAGE_GATE_PASSWORD: "gate-pw",
  });
  assert.deepEqual(stand.gateHeaders("http://localhost:3000/v1"), {});
});
