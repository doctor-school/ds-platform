// tools/staging/stage-edge.test.mjs — Issue #2194.
//
// The stage edge is STATIC: `infra/deploy/compose/stg-infra/Caddyfile` alone
// describes every host that can ever exist, through ONE regexp over the §3 naming
// convention. That regexp is unavoidably written more than once — the routing
// matchers live inside the wildcard site (where the domain suffix is already
// implied) and the on-demand-TLS `ask` responder judges a whole hostname — so the
// regression this file locks is that the copies AGREE, and that nothing generated
// crept back in.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { SLOT_NAME_RE } from "./slot.mjs";

const CADDYFILE = fileURLToPath(
  new URL(
    "../../infra/deploy/compose/stg-infra/Caddyfile",
    import.meta.url,
  ),
);
const text = readFileSync(CADDYFILE, "utf8");
const NEWLINE = "\n";
// Horizontal whitespace only: the table rows are re-joined with single spaces,
// and a newline must never be collapsed into one.
const SPACES = /[^\S\n]+/;

// The one slot-name alternation — DERIVED from the tool's authority rather than
// re-typed, so the edge cannot drift from the names `slot up` can actually create
// (a name the edge admits but the tool refuses mints a certificate, and the
// issuance quota is the only bound the static edge has).
const SLOT_ALTERNATION = `(${SLOT_NAME_RE.source.replace(/^\^\(\?:/, "").replace(/\)\$$/, "")})`;
/** The one app-label alternation, as §3 «Hostnames» lists it. */
const APP_ALTERNATION = "(academy|doctor|admin|api|login)";

function matcherRegexp(name) {
  // The DEFINITION line, not the prose that references the matcher by name: a
  // definition is the only place `@<name>` starts a line.
  const lines = text.split(NEWLINE);
  const at = lines.findIndex((line) => line.trimStart().startsWith(`@${name} `));
  assert.notEqual(at, -1, `matcher ${name} is missing from the Caddyfile`);
  const quoted = lines.slice(at, at + 4).join(NEWLINE).match(/"([^"]+)"/);
  assert.ok(quoted, `matcher ${name} does not carry a quoted regexp`);
  return quoted[1];
}

/** The `map` table rows, normalised to single spaces. */
function mapRows() {
  const lines = text.split(NEWLINE);
  const at = lines.findIndex((line) => line.includes("map {re.slot.1}"));
  assert.notEqual(at, -1, "the app -> service map table is missing");
  const rows = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() === "}") break;
    rows.push(line.trim().split(SPACES).join(" "));
  }
  return rows;
}

test("the routing matcher and the ask responder use the same app alternation", () => {
  const slot = matcherRegexp("stage_slot");
  const ask = matcherRegexp("stage_ask");
  assert.ok(
    slot.includes(APP_ALTERNATION),
    `@stage_slot must list the apps as ${APP_ALTERNATION}, got ${slot}`,
  );
  assert.ok(
    ask.includes(APP_ALTERNATION),
    `@stage_ask must list the apps as ${APP_ALTERNATION}, got ${ask}`,
  );
});

test("every host matcher uses the same slot alternation", () => {
  for (const name of ["stage_slot", "stage_ask", "stage_centrifugo", "stage_back_channel_logout"]) {
    const pattern = matcherRegexp(name);
    assert.ok(
      pattern.includes(SLOT_ALTERNATION),
      `matcher ${name} must spell the slot as ${SLOT_ALTERNATION}, got ${pattern}`,
    );
  }
});

test("the edge admits exactly the slot names the tool can create", () => {
  const alternation = new RegExp(`^${SLOT_ALTERNATION}$`);
  for (const name of ["main", "pr-1", "pr-42", "pr-1234567890"]) {
    assert.ok(alternation.test(name), `${name} must be admitted`);
    assert.ok(SLOT_NAME_RE.test(name), `${name} must be a valid slot name`);
  }
  for (const name of ["pr-0", "pr-007", "pr-", "PR-1", "staging", "pr-12345678901"]) {
    assert.ok(!alternation.test(name), `${name} must not be admitted`);
    assert.ok(!SLOT_NAME_RE.test(name), `${name} must not be a valid slot name`);
  }
});

test("4121 / 033 EARS-18: Academy partnership fault routes accept only gated home, asset and intake traffic", () => {
  const fixture = matcherRegexp("stage_partnership_unavailable");
  assert.equal(fixture, `^academy-partnership-unavailable-${SLOT_ALTERNATION}[.]`);
  const ask = new RegExp(matcherRegexp("stage_ask").replace("{$STAGE_BASE_DOMAIN}", "stage\\.test"));
  assert.ok(ask.source.includes(`academy-partnership-unavailable-${SLOT_ALTERNATION}`));
  for (const slot of ["main", "pr-42"]) {
    assert.ok(ask.test(`/ask/academy-partnership-unavailable-${slot}.stage.test`));
  }
  assert.ok(!ask.test("/ask/academy-partnership-unavailable-pr-0.stage.test"));
  const block = text.match(/\n\thandle @stage_partnership_unavailable \{([\s\S]*?)\n\t\}/)?.[1];
  assert.ok(block, "fixture route exists");
  assert.match(block, /@fixture_post\s*\{\s*method POST\s*path \/v1\/public\/applications\/partnership\s*\}/);
  assert.match(block, /@fixture_get\s*\{\s*method GET HEAD\s*path \/ \/_next\/static\/\* \/_next\/image \/brand\/\* \/experts\/\* \/icon.svg \/favicon.ico\s*\}/);
  const upstream = "import staging_gate {re.partnership_unavailable.1}-portal-partnership-unavailable:3001";
  for (const matcher of ["fixture_post", "fixture_get"]) {
    assert.ok(block.includes(`handle @${matcher} {\n\t\t\t${upstream}`));
  }
  assert.equal(block.split(upstream).length - 1, 2);
  assert.match(block, /handle\s*\{\s*respond 404\s*\}/);
  assert.doesNotMatch(block, /reverse_proxy/);
  assert.deepEqual(block.match(/\/v1\/\S*/g), ["/v1/public/applications/partnership"]);
});
test("4128: both unavailable-entry fixture hosts are gated and route only browser reads", () => {
  const fixture = matcherRegexp("stage_entry_unavailable");
  assert.equal(
    fixture,
    `^(academy|doctor)-entry-unavailable-${SLOT_ALTERNATION}[.]`,
  );
  const ask = new RegExp(
    matcherRegexp("stage_ask").replace("{$STAGE_BASE_DOMAIN}", "stage\\.test"),
  );
  for (const host of ["academy", "doctor"]) {
    for (const slot of ["main", "pr-42"]) {
      assert.ok(ask.test(`/ask/${host}-entry-unavailable-${slot}.stage.test`));
    }
    assert.ok(!ask.test(`/ask/${host}-entry-unavailable-pr-0.stage.test`));
  }
  const block = text.match(
    /\n\thandle @stage_entry_unavailable \{([\s\S]*?)\n\t\}/,
  )?.[1];
  assert.ok(block);
  assert.match(
    block,
    /map \{re\.entry_unavailable\.1\} \{entry_fixture\} \{entry_fixture_port\}\s*\{\s*academy portal-entry-unavailable 3001\s*doctor doctor-entry-unavailable 3004\s*\}/,
  );
  assert.match(
    block,
    /@entry_fixture_read\s*\{\s*method GET HEAD\s*path \/ \/login \/_next\/static\/\* \/_next\/image \/brand\/\* \/icon.svg \/favicon.ico\s*\}/,
  );
  assert.match(
    block,
    /handle @entry_fixture_read\s*\{\s*import staging_gate \{re\.entry_unavailable\.2\}-\{entry_fixture\}:\{entry_fixture_port\}\s*\}/,
  );
  assert.match(block, /handle\s*\{\s*respond 404\s*\}/);
  assert.doesNotMatch(block, /\/v1\/|reverse_proxy|method POST/);
});

test("the ask responder answers for the shared IdP host too", () => {
  assert.match(matcherRegexp("stage_ask"), /\|id\|/);
});

test("Mailpit is a shared gated host, never a slot", () => {
  const ask = new RegExp(matcherRegexp("stage_ask").replace("{$STAGE_BASE_DOMAIN}", "stage\\.test"));
  assert.ok(ask.test("/ask/mailpit.stage.test"));
  assert.ok(!ask.test("/ask/mailpit-pr-1.stage.test"));
  assert.ok(!new RegExp(matcherRegexp("stage_slot")).test("mailpit.stage.test"));
  assert.ok(!SLOT_NAME_RE.test("mailpit"));
  assert.match(text, /@mailpit host mailpit\.\{\$STAGE_BASE_DOMAIN\}/);
  assert.match(text, /handle @mailpit\s*\{\s*import staging_gate mailpit:8025\s*\}/);
  assert.match(text, /import staging_gate \{re\.slot\.2\}-\{slot_service\}:\{slot_port\}/);
});

test("the SMS sink is a shared gated host, never a slot (#2878)", () => {
  const ask = new RegExp(matcherRegexp("stage_ask").replace("{$STAGE_BASE_DOMAIN}", "stage\\.test"));
  assert.ok(ask.test("/ask/sms-sink.stage.test"), "sms-sink must be admitted");
  assert.ok(!ask.test("/ask/sms-sink-pr-1.stage.test"), "sms-sink-pr-1 must not be admitted");
  assert.ok(!new RegExp(matcherRegexp("stage_slot")).test("sms-sink.stage.test"));
  assert.ok(!SLOT_NAME_RE.test("sms-sink"));
  assert.match(text, /@sms_sink host sms-sink\.\{\$STAGE_BASE_DOMAIN\}/);
});

test("the SMS sink publishes only its gated GET read API; every other request is refused (#2878)", () => {
  // `POST /` is the Zitadel webhook that STORES an SMS. Reachable at the edge, it
  // would let anyone holding the gate pair inject a code the suite trusts.
  const lines = text.split(NEWLINE);
  const at = lines.findIndex((line) => line.trimStart().startsWith("handle @sms_sink {"));
  assert.notEqual(at, -1, "the @sms_sink handler is missing from the Caddyfile");
  const end = lines.findIndex((line, i) => i > at && line === "\t}");
  const block = lines.slice(at, end + 1).join(NEWLINE);
  assert.match(block, /@sms_sink_read\s*\{\s*method GET\s*path \/api\/messages \/healthz\s*\}/);
  assert.match(block, /handle @sms_sink_read\s*\{\s*import staging_gate sms-sink:8090\s*\}/);
  assert.match(block, /handle\s*\{\s*respond 405\s*\}/);
  assert.equal(
    (block.match(/sms-sink:8090/g) ?? []).length,
    1,
    "the sink upstream is reachable only through the GET read matcher",
  );
  assert.doesNotMatch(block, /staging_basic_auth/, "the gate comes from staging_gate, not a second pair");
});

test("the ask responder admits the shared object-storage host, and only that label", () => {
  const ask = new RegExp(matcherRegexp("stage_ask").replace("{$STAGE_BASE_DOMAIN}", "stage\\.test"));
  assert.ok(ask.test("/ask/s3.stage.test"), "s3 must be admitted");
  // A single fixed label, not a family: `s3-pr-1` would mint a certificate for a
  // host nothing routes, and the on-demand issuance quota is the only bound here.
  assert.ok(!ask.test("/ask/s3-pr-1.stage.test"), "s3-pr-1 must not be admitted");
  assert.ok(!ask.test("/ask/console.s3.stage.test"), "no wildcard beneath s3");
});

test("the object-storage host is routed to MinIO's S3 port with no gate and no console", () => {
  // The `@s3` handler carries no `import staging_basic_auth`: a presigned SigV4 GET
  // is its own authorization and an `<img src>` sends no basic-auth credentials.
  const at = text.split(NEWLINE).findIndex((line) => line.trimStart().startsWith("@s3 "));
  assert.notEqual(at, -1, "the @s3 matcher is missing from the Caddyfile");
  const block = text.split(NEWLINE).slice(at, at + 4).join(NEWLINE);
  assert.match(block, /host s3\.\{\$STAGE_BASE_DOMAIN\}/);
  assert.match(block, /reverse_proxy minio:9000/);
  assert.doesNotMatch(block, /staging_basic_auth/);
  assert.doesNotMatch(text, /minio:9001/);
});

test("the Centrifugo exemption is scoped to the api host and its two path families", () => {
  assert.match(matcherRegexp("stage_centrifugo"), /\^\(api\)-/);
  assert.match(text, /path \/connection\/websocket \/api\/\*/);
});

/** A named matcher's (or handler's) body lines, trimmed, from its `{` to its `}`. */
function blockBody(opener) {
  const lines = text.split(NEWLINE);
  const at = lines.findIndex((line) => line.trimStart().startsWith(opener));
  assert.notEqual(at, -1, `${opener} is missing from the Caddyfile`);
  const end = lines.findIndex((line, i) => i > at && line.trim() === "}");
  return lines
    .slice(at + 1, end)
    .map((line) => line.trim().split(SPACES).join(" "))
    .filter((line) => line && !line.startsWith("#"));
}

test("3545: the back-channel logout exemption admits only POST of the one logout path on api-<slot>", () => {
  // Zitadel posts the OIDC back-channel logout (003 EARS-65) to the PUBLIC
  // `https://api-<slot>.<base>/v1/auth/back-channel-logout` (tools/staging/idp.mjs)
  // with no browser credentials; the endpoint authenticates the signed logout
  // token itself and is rate-limited (ADR-0015 §4 req 9), exactly as in prod.
  const body = blockBody("@stage_back_channel_logout {");
  const hostLine = body.find((line) => line.startsWith("header_regexp "));
  assert.ok(hostLine, "the exemption is scoped by a Host regexp");
  const hostRe = hostLine.match(/^header_regexp slot Host "([^"]+)"$/);
  assert.ok(hostRe, `the Host regexp shares the \`slot\` capture name, got ${hostLine}`);
  assert.equal(hostRe[1], `^(api)-${SLOT_ALTERNATION}[.]`);
  assert.deepEqual(
    body.filter((line) => line !== hostLine),
    ["method POST", "path /v1/auth/back-channel-logout"],
    "no other matcher widens or narrows the exemption",
  );

  // Caddy's semantics for this matcher set: every matcher must hold (AND); `path`
  // is an exact, case-insensitive match; `method` is exact. This model documents
  // the intended scope; the protection itself is the exact-body deepEqual above
  // plus the upstream and ordering checks below.
  const host = new RegExp(hostRe[1]);
  const exempt = (h, method, path) =>
    host.test(h) && method === "POST" && path.toLowerCase() === "/v1/auth/back-channel-logout";
  assert.ok(exempt("api-pr-7.stage.test", "POST", "/v1/auth/back-channel-logout"));
  assert.ok(exempt("api-main.stage.test", "POST", "/v1/auth/back-channel-logout"));
  assert.ok(!exempt("api-pr-7.stage.test", "GET", "/v1/auth/back-channel-logout"), "GET stays gated");
  assert.ok(!exempt("api-pr-7.stage.test", "POST", "/v1/auth/back-channel-logout/x"), "no sub-path");
  assert.ok(!exempt("api-pr-7.stage.test", "POST", "/v1/auth/logout"), "no other auth path");
  assert.ok(!exempt("api-pr-7.stage.test", "POST", "/v1/health"), "no other api path");
  for (const other of ["academy", "doctor", "admin", "login"]) {
    assert.ok(!exempt(`${other}-pr-7.stage.test`, "POST", "/v1/auth/back-channel-logout"), `${other} stays gated`);
  }

  // The handler goes straight to the slot's api — the same upstream `@stage_slot`
  // maps `api` to — with no gate, and it is reached before the gated slot handler.
  const [, service, port] = mapRows().find((row) => row.startsWith("api ")).split(" ");
  assert.deepEqual(blockBody("handle @stage_back_channel_logout {"), [
    `reverse_proxy {re.slot.2}-${service}:${port}`,
  ]);
  const lines = text.split(NEWLINE).map((line) => line.trim());
  assert.ok(
    lines.indexOf("handle @stage_back_channel_logout {") < lines.indexOf("handle @stage_slot {"),
    "the exemption precedes the gated slot handler",
  );
});

test("4574 / 024 §10.5: the Kinescope drm-auth exemption admits only POST of that one path on api-main", () => {
  const body = blockBody("@stage_kinescope_drm_auth {");
  const hostLine = body.find((line) => line.startsWith("header_regexp "));
  assert.ok(hostLine, "the exemption is scoped by a Host regexp");
  const hostRe = hostLine.match(/^header_regexp slot Host "([^"]+)"$/);
  assert.ok(hostRe, `the Host regexp shares the \`slot\` capture name, got ${hostLine}`);
  assert.equal(hostRe[1], "^(api)-(main)[.]", "the main slot's api only — never a PR slot");
  assert.deepEqual(
    body.filter((line) => line !== hostLine),
    ["method POST", "path /v1/integrations/kinescope/drm-auth"],
    "no other matcher widens or narrows the exemption",
  );
  const host = new RegExp(hostRe[1]);
  const exempt = (h, method, path) =>
    host.test(h) && method === "POST" && path.toLowerCase() === "/v1/integrations/kinescope/drm-auth";
  assert.ok(exempt("api-main.stage.test", "POST", "/v1/integrations/kinescope/drm-auth"));
  assert.ok(!exempt("api-pr-7.stage.test", "POST", "/v1/integrations/kinescope/drm-auth"), "a PR slot stays gated");
  assert.ok(!exempt("api-main.stage.test", "POST", "/v1/integrations/kinescope/webhook"), "the webhook stays gated");
  assert.ok(!exempt("api-main.stage.test", "GET", "/v1/integrations/kinescope/drm-auth"), "GET stays gated");
  for (const other of ["academy", "doctor", "admin", "login"]) {
    assert.ok(!exempt(`${other}-main.stage.test`, "POST", "/v1/integrations/kinescope/drm-auth"), `${other} stays gated`);
  }
  assert.ok(!text.includes("/v1/integrations/kinescope/webhook"), "no matcher names the webhook");
  const [, service, port] = mapRows().find((row) => row.startsWith("api ")).split(" ");
  assert.deepEqual(blockBody("handle @stage_kinescope_drm_auth {"), [
    `reverse_proxy {re.slot.2}-${service}:${port}`,
  ]);
  const lines = text.split(NEWLINE).map((line) => line.trim());
  assert.ok(
    lines.indexOf("handle @stage_kinescope_drm_auth {") < lines.indexOf("handle @stage_slot {"),
    "the exemption precedes the gated slot handler",
  );
});

test("every public app label has an upstream in the map table", () => {
  assert.deepEqual(mapRows(), [
    "academy portal 3001",
    "doctor doctor 3004",
    "admin admin 3002",
    "api api 3000",
    "login login 3005",
  ]);
});

test("3171: login-<slot> routes to the slot's sign-in host container; api-<slot> is unchanged", () => {
  const slot = new RegExp(matcherRegexp("stage_slot"));
  const upstream = (host) => {
    const match = slot.exec(host);
    if (!match) return null;
    const row = mapRows().find((line) => line.startsWith(`${match[1]} `));
    const [, service, port] = row.split(" ");
    return `${match[2]}-${service}:${port}`;
  };
  assert.equal(upstream("login-pr-7.stage.test"), "pr-7-login:3005");
  assert.equal(upstream("login-main.stage.test"), "main-login:3005");
  assert.equal(upstream("api-pr-7.stage.test"), "pr-7-api:3000");
  assert.equal(upstream("login.stage.test"), null, "the sign-in host is per slot, never shared");
  const ask = new RegExp(matcherRegexp("stage_ask").replace("{$STAGE_BASE_DOMAIN}", "stage\\.test"));
  assert.ok(ask.test("/ask/login-pr-7.stage.test"), "login-<slot> gets a certificate");
});

test("nothing generated is imported or mounted any more", () => {
  assert.doesNotMatch(text, /\/etc\/caddy\/slots/);
  assert.doesNotMatch(text, /slots\.caddy|ask\.caddy/);
  assert.doesNotMatch(text, /import slot /);

  const compose = readFileSync(
    fileURLToPath(
      new URL(
        "../../infra/deploy/compose/stg-infra/compose.yml",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  assert.doesNotMatch(compose, /\/etc\/ds-platform\/caddy/);
  assert.doesNotMatch(compose, /slots\.json/);
});
