// tools/deploy/edge-cookies-internal-api.test.mjs — Issue #3171, ADR-0015 §4.
//
// Both public edges (prod `api-prod/Caddyfile`, stage `stg-infra/Caddyfile`) are
// static text, so the two §4 edge requirements are locked by reading them:
// req 2 — the API's storefront-server-only prefix has no public route on ANY
// host that can reach the api (every app vhost proxies /v1 there, directly or
// through its Next BFF); req 4 — no app response gains a cookie `Domain` at the
// edge. Caddy itself is not run here; `caddy validate` is the box's own gate.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { INTERNAL_API_PREFIX } from "../../packages/schemas/src/internal-api/index.js";

const read = (rel) =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const PROD = read("../../infra/deploy/compose/api-prod/Caddyfile");
const STAGE = read("../../infra/deploy/compose/stg-infra/Caddyfile");
const uncommented = (text) =>
  text.split("\n").filter((line) => !/^\s*#/.test(line));

/** Top-level site blocks of a Caddyfile: `{ address, body }`, comments dropped. */
function siteBlocks(text) {
  const blocks = [];
  let current = null;
  let depth = 0;
  for (const line of uncommented(text)) {
    const opens = (line.match(/\{/g) ?? []).length;
    const closes = (line.match(/\}/g) ?? []).length;
    if (depth === 0 && opens > 0)
      current = { address: line.replace(/\{.*$/, "").trim(), body: [] };
    else if (current) current.body.push(line);
    depth += opens - closes;
    if (depth === 0 && current) {
      current.body.pop(); // the site's own closing brace
      blocks.push(current);
      current = null;
    }
  }
  return blocks;
}

// `handle` takes ONE matcher token, so the two paths live in a named matcher
// (#3273: the two-token form crash-looped the prod edge).
const INTERNAL_MATCHER = `@internal_api path ${INTERNAL_API_PREFIX} ${INTERNAL_API_PREFIX}/*`;
const INTERNAL_HANDLE = "handle @internal_api {";

test("ADR-0015 §4 req 2: the prod edge answers the internal API prefix 404 on every app vhost", () => {
  assert.equal(INTERNAL_API_PREFIX, "/v1/internal");
  const blocks = siteBlocks(PROD);
  const snippet = blocks.find(
    (b) => b.address === "(internal_api_unreachable)",
  );
  assert.ok(snippet, "the shared snippet exists");
  assert.deepEqual(
    snippet.body.map((l) => l.trim()).filter((l) => l && !l.startsWith("#")),
    [INTERNAL_MATCHER, INTERNAL_HANDLE, "respond 404", "}"],
    "the snippet routes the prefix nowhere — no upstream",
  );
  const appHosts = ["academy", "new", "login", "admin", "api"].map(
    (h) => `${h}.doctor.school`,
  );
  for (const host of appHosts) {
    const block = blocks.find((b) => b.address === host);
    assert.ok(block, `${host} vhost exists`);
    const body = block.body.map((l) => l.trim());
    assert.equal(
      body[0],
      "import internal_api_unreachable",
      `${host} imports the refusal first`,
    );
    // Every proxy sits inside a `handle`, so the snippet's more specific
    // `handle` wins over the catch-all (Caddy's handle blocks are exclusive).
    for (const [i, line] of body.entries()) {
      if (line.startsWith("reverse_proxy")) {
        const opener = body
          .slice(0, i)
          .reverse()
          .find((l) => l.endsWith("{"));
        assert.match(
          opener ?? "",
          /^handle\b/,
          `${host}: ${line} is inside a handle block`,
        );
      }
    }
  }
  // Every vhost that can reach the api (all but the IdP) is covered.
  for (const block of blocks) {
    if (
      /doctor\.school$/.test(block.address) &&
      block.address !== "id.doctor.school"
    ) {
      assert.ok(
        appHosts.includes(block.address),
        `${block.address} is in the covered set`,
      );
    }
  }
});

test("ADR-0015 §4 req 2: POST /v1/auth/login/otp/handoff stays routed on the public api vhost (003 EARS-44)", () => {
  const api = siteBlocks(PROD).find((b) => b.address === "api.doctor.school");
  const body = api.body.map((l) => l.trim());
  // `/v1/auth/*` matches none of the specific handles, so the catch-all carries it.
  const specific = body.filter((l) => /^handle \//.test(l));
  assert.ok(
    specific.every((l) => !/\/v1\/auth/.test(l) && !/\/v1\/\*/.test(l)),
    specific.join(" | "),
  );
  assert.ok(
    body.includes("handle {") && body.includes("reverse_proxy api:3000 {"),
  );
});

test("ADR-0015 §4 req 2: the stage edge answers the internal API prefix 404 on every slot host", () => {
  const lines = uncommented(STAGE).map((l) => l.trim());
  const start = lines.indexOf("@stage_internal_api {");
  assert.ok(start >= 0);
  const host = lines[start + 1].match(
    /^header_regexp internal Host "(.+)"$/,
  )?.[1];
  const slot = lines
    .find((l) => l.startsWith("@stage_slot header_regexp slot Host "))
    ?.match(/"(.+)"$/)?.[1];
  assert.equal(
    host,
    slot,
    "the refusal covers exactly the slot hosts, api-<slot> and every Next host",
  );
  assert.equal(
    lines[start + 2],
    `path ${INTERNAL_API_PREFIX} ${INTERNAL_API_PREFIX}/*`,
  );
  const handle = lines.indexOf("handle @stage_internal_api {");
  assert.ok(
    handle > start && handle < lines.indexOf("handle @stage_slot {"),
    "refused before the slot route",
  );
  assert.equal(lines[handle + 1], "respond 404");
});

test("ADR-0015 §4 req 4: neither edge sets or rewrites a cookie Domain for app responses", () => {
  for (const [name, text] of [
    ["prod", PROD],
    ["stage", STAGE],
  ]) {
    const cookieLines = uncommented(text).filter((l) =>
      /set-cookie|domain=|cookie_domain|cookie_path/i.test(l),
    );
    const exceptions = cookieLines.filter((l) =>
      /^\s*header \+Set-Cookie "ds_stage_gate=/.test(l),
    );
    // The one named exception: the stage gate's own cookie (not an app cookie).
    assert.deepEqual(
      cookieLines.filter((l) => !exceptions.includes(l)),
      [],
      `${name} edge touches no app cookie`,
    );
    assert.equal(exceptions.length, name === "stage" ? 1 : 0);
    assert.doesNotMatch(
      text.replace(/^\s*#.*$/gm, ""),
      /header_down\s+[-+]?Set-Cookie/i,
    );
  }
});

// #4331: the prod `(masked_log_format)` snippet is locked by reading it (the stage
// edge's copy is held equal to it by the #4779 test below): no
// header of either direction is logged — an allow-nothing filter, so a new
// credential-bearing header can never leak by default — the client address is
// cut to its network, and the query string never reaches Loki.
test("#4331: the prod access log carries no header, a masked client address and no query", () => {
  const blocks = siteBlocks(PROD);
  const snippet = blocks.find((b) => b.address === "(masked_log_format)");
  assert.ok(snippet, "the shared (masked_log_format) snippet exists");
  const vhosts = blocks.filter((b) => b.address && !b.address.startsWith("("));
  assert.ok(vhosts.length >= 6, "the prod edge's vhosts were read");
  for (const vhost of vhosts)
    assert.ok(
      vhost.body.some((l) => l.trim() === "import access_log"),
      `${vhost.address} imports access_log`,
    );
  const fields = snippet.body.map((l) => l.trim());
  assert.ok(fields.includes("format filter {"), "the log format is filtered");
  assert.ok(
    fields.includes("request>headers delete"),
    "request headers are not logged",
  );
  assert.ok(
    fields.includes("resp_headers delete"),
    "response headers are not logged",
  );
  assert.deepEqual(
    fields.filter((l) => /^(request>headers|resp_headers)>/.test(l)),
    [],
    "no per-header rule survives once whole header maps are deleted",
  );
  for (const ip of ["remote_ip", "client_ip"])
    assert.ok(
      fields.includes(`request>${ip} ip_mask 24 48`),
      `${ip} is masked to its /24 (IPv6 /48)`,
    );
  const uri = fields.find((l) => l.startsWith("request>uri "));
  assert.equal(
    uri,
    String.raw`request>uri regexp "\?.*$" "?redacted"`,
    "the query is cut",
  );
});

// #4331: a request whose Host matches no site block (a scanner on the bare IP,
// over :80 or :443) is logged by Caddy's DEFAULT log, not by a vhost's `log`:
// once any site logs, the server maps only its named hosts to their loggers.
// So the default log carries the very same masking format as every vhost — one
// `(masked_log_format)` snippet, imported by both — and an unmapped request is
// still logged, masked, instead of carrying a full address and every header.
test("#4331: the default log masks unmapped-host requests with the vhosts' format", () => {
  const blocks = siteBlocks(PROD);
  const format = blocks.find((b) => b.address === "(masked_log_format)");
  assert.ok(format, "the shared (masked_log_format) snippet exists");
  const fields = format.body.map((l) => l.trim());
  assert.equal(fields[0], "format filter {", "the format is a filter");
  for (const rule of [
    "request>remote_ip ip_mask 24 48",
    "request>client_ip ip_mask 24 48",
    "request>headers delete",
    "resp_headers delete",
  ])
    assert.ok(fields.includes(rule), rule);
  const global = blocks.find((b) => b.address === "");
  assert.ok(global, "the global options block exists");
  const g = global.body.map((l) => l.trim()).filter(Boolean);
  const at = g.indexOf("log default {");
  assert.ok(at >= 0, "the global options configure the default log");
  assert.equal(
    g[at + 1],
    "import masked_log_format",
    "the default log uses the masking format",
  );
  const access = blocks.find((b) => b.address === "(access_log)");
  const a = access.body.map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(
    a,
    ["log {", "output stdout", "import masked_log_format", "}"],
    "every vhost log uses the same format",
  );
});

// #4779: the stage edge logs every staging host in prod's masked format. The two
// Caddyfiles are separate single-file mounts, so the snippets are copies; stage adds
// exactly two rules, for fields only its edge fills (the basic-auth user, and the
// client address on on-demand TLS entries).
test("#4779: the stage edge logs every staging host, masked as prod's access log is", () => {
  const rules = (text, address) => {
    const block = siteBlocks(text).find((b) => b.address === address);
    assert.ok(block, `the ${address || "global options"} block exists`);
    return block.body.map((l) => l.trim()).filter(Boolean);
  };
  const stageOnly = ["user_id delete", "remote_ip ip_mask 24 48"];
  const stageFormat = rules(STAGE, "(masked_log_format)");
  assert.deepEqual(
    stageFormat.filter((l) => !stageOnly.includes(l)),
    rules(PROD, "(masked_log_format)"),
    "every prod masking rule holds on stage",
  );
  for (const rule of stageOnly) assert.ok(stageFormat.includes(rule), rule);
  assert.deepEqual(rules(STAGE, "(access_log)"), rules(PROD, "(access_log)"));

  const global = rules(STAGE, "");
  const at = global.indexOf("log default {");
  assert.ok(at >= 0, "the global options configure the default log");
  assert.equal(global[at + 1], "import masked_log_format");

  // `siteBlocks` cuts an address at its first brace, so the variable is filled in.
  const sites = siteBlocks(
    STAGE.replaceAll("{$STAGE_BASE_DOMAIN}", "stage.test"),
  ).filter((b) => b.address.endsWith("stage.test"));
  assert.ok(
    sites.some((b) => b.address === "*.stage.test"),
    "the wildcard site was read",
  );
  for (const site of sites)
    assert.ok(
      site.body.some((l) => l.trim() === "import access_log"),
      `${site.address} imports access_log`,
    );
  // No third log bypasses the format, and no `log_append` adds a field to it.
  for (const text of [PROD, STAGE]) {
    const directives = uncommented(text).map((l) => l.trim().split(/\s+/)[0]);
    assert.equal(directives.filter((d) => d === "log").length, 2);
    assert.ok(!directives.includes("log_append"), "no log_append");
  }
});

// #4787: two default-log entries carry the client outside the `request` object: the
// `error` text of a download the client cut off, and the top-level fields of an ACME
// challenge request. tools/ci/drive-edge-log-masking.mjs drives both on a real Caddy.
test("#4787: the format masks the client address in error texts and ACME challenge entries", () => {
  for (const text of [PROD, STAGE]) {
    const fields = siteBlocks(text)
      .find((b) => b.address === "(masked_log_format)")
      .body.map((l) => l.trim());
    for (const rule of [
      String.raw`uri regexp "\?.*$" "?redacted"`,
      "remote_addr ip_mask 24 48",
      "remote ip_mask 24 48",
      "user_agent delete",
    ])
      assert.ok(fields.includes(rule), rule);

    const error = fields
      .map((l) => /^error regexp "(.+)" "(.+)"$/.exec(l))
      .find(Boolean);
    assert.ok(error, "the error text is filtered");
    const masked = (value) =>
      value.replace(new RegExp(error[1], "g"), error[2]);
    for (const client of ["203.0.113.7:50000", "[2001:db8::7]:50000"])
      assert.equal(
        masked(
          `writing: write tcp 192.0.2.1:443->${client}: write: broken pipe`,
        ),
        "writing: write tcp 192.0.2.1:443->redacted: write: broken pipe",
      );
    const refused = "dial tcp 192.0.2.9:3000: connect: connection refused";
    assert.equal(masked(refused), refused, "an upstream error stays readable");
  }
});
