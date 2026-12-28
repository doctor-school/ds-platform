// tools/deploy/api-proxy.test.mjs — Issue #5030.
//
// The holding proxy between the storefront servers and the api: one service in the
// api-prod and in the slot compose, on one config. A release must leave it running, the
// storefront servers must call the api through it and nothing public may reach it.
// What it does with a request is driven on a real Caddy by
// tools/ci/drive-release-switch.mjs.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { parse } from "yaml";

import { STALL_BUDGET_BUILD_MS } from "./lib/remote.mjs";
import { API_WAIT_S, migrateAndUpScript, rollbackUpScript } from "./prod.mjs";
import {
  HOLDING_PROXY,
  deployServiceSet,
  holdingProxyOf,
  runningImage,
} from "./service-set.mjs";
import { verifyRunningShaScript } from "./verify-scripts.mjs";
import {
  apiUpCommandPlan,
  slotServiceSet,
  upCommandPlan,
  verifyRunningScript,
} from "../staging/slot.mjs";

const ROOT = join(import.meta.dirname, "..", "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const COMPOSE = "infra/deploy/compose";
const CONFIG = `${COMPOSE}/api-prod/api-proxy/Caddyfile`;
const EDGE = read(`${COMPOSE}/api-prod/Caddyfile`);
const composes = ["api-prod", "slot"].map((name) => {
  const text = read(`${COMPOSE}/${name}/compose.yml`);
  return { name, text, services: parse(text, { merge: true }).services };
});
const PROXY_ORIGIN = `http://${HOLDING_PROXY}:3000`;
const STOREFRONTS = ["portal", "doctor", "admin", "login"];
const SHA = "a".repeat(40);
const directives = (text) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
/** The body of a Caddyfile block from its opening line, comments dropped. */
function block(text, opening) {
  const lines = text.split("\n");
  const at = lines.indexOf(opening);
  assert.ok(at >= 0, `${opening} exists`);
  return directives(lines.slice(at + 1, lines.indexOf("}", at)).join("\n"));
}

for (const { name, services } of composes) {
  const proxy = services[HOLDING_PROXY];

  test(`5030: ${name}: an ordinary release leaves the holding proxy running`, () => {
    // `up -d` recreates a container whose definition changed: nothing in it may follow
    // the release, and a changed config must change it.
    assert.doesNotMatch(JSON.stringify(proxy), /DEPLOY_SHA/);
    assert.equal(proxy.env_file, undefined);
    assert.equal(proxy.depends_on, undefined, "it must not wait for the api");
    assert.deepEqual(proxy.volumes, [
      `${name === "slot" ? "../api-prod" : "."}/api-proxy/Caddyfile:/etc/caddy/Caddyfile:ro`,
    ]);
    assert.equal(
      proxy.labels["ds.config-sha256"],
      createHash("sha256").update(read(CONFIG)).digest("hex"),
      `${CONFIG} changed: put its sha256 into the label in both compose files`,
    );
    assert.ok(proxy.healthcheck && proxy.logging);
  });

  test(`5030: ${name}: every storefront server calls the api through the holding proxy`, () => {
    for (const storefront of STOREFRONTS) {
      const { environment, depends_on } = services[storefront];
      assert.equal(environment.API_PROXY_TARGET, PROXY_ORIGIN, storefront);
      if (environment.INTERNAL_API_URL !== undefined)
        assert.equal(environment.INTERNAL_API_URL, PROXY_ORIGIN, storefront);
      assert.ok(depends_on[HOLDING_PROXY], `${storefront} starts after it`);
    }
    for (const storefront of ["portal", "doctor"])
      assert.ok(services[storefront].environment.INTERNAL_API_URL);
  });

  test(`5030: ${name}: the holding proxy is reachable on the project network only`, () => {
    assert.equal(proxy.ports, undefined);
    assert.equal(proxy.networks, undefined);
  });
}

test("5030: no public edge routes to the holding proxy", () => {
  for (const edge of ["api-prod", "stg-infra"])
    assert.ok(
      !directives(read(`${COMPOSE}/${edge}/Caddyfile`)).some((line) =>
        line.includes(HOLDING_PROXY),
      ),
      edge,
    );
});

test("5030: one Caddy version at the edge and in both holding proxies", () => {
  const [prod, slot] = composes;
  assert.equal(prod.services[HOLDING_PROXY].image, prod.services.caddy.image);
  assert.equal(slot.services[HOLDING_PROXY].image, prod.services.caddy.image);
});

test("5030: the images are built with the holding proxy as their /v1 target", () => {
  const targets = [
    ...read(".github/workflows/runtime-images.yml").matchAll(
      /API_PROXY_TARGET=([^"\s]+)/g,
    ),
  ].map((m) => m[1]);
  assert.deepEqual(
    targets,
    STOREFRONTS.map(() => PROXY_ORIGIN),
  );
});

test("5030: the holding proxy logs in the edge's masked format and keeps no access log", () => {
  const text = read(CONFIG);
  assert.deepEqual(
    block(text, "(masked_log_format) {"),
    block(EDGE, "(masked_log_format) {"),
  );
  assert.equal(directives(text).filter((l) => /^log\b/.test(l)).length, 1);
  assert.match(text, /log default \{\n\t\timport masked_log_format\n\t\}/);
});

test("5030: the inner wait ends before a Next /v1 rewrite gives up after 30 s", () => {
  const inner = Number(/lb_try_duration (\d+)s/.exec(read(CONFIG))[1]);
  assert.ok(inner < 30);
});

test("5030: only what a release replaces is waited for, on both edges alike", () => {
  const stage = read(`${COMPOSE}/stg-infra/Caddyfile`);
  const rules = block(EDGE, "(waits_for_release) {");
  assert.deepEqual(block(stage, "(waits_for_release) {"), rules);
  // Without a retry matcher Caddy repeats only a GET once a connection was made.
  assert.ok(!rules.some((line) => line.startsWith("lb_retry_match")));
  const waiting = (text) => {
    const lines = directives(text);
    return lines.flatMap((line, i) =>
      line.startsWith("reverse_proxy ")
        ? [[line.split(" ")[1], lines[i + 1] === "import waits_for_release"]]
        : [],
    );
  };
  assert.deepEqual(waiting(EDGE), [
    ["portal:3001", true],
    ["doctor:3004", true],
    ["login:3005", true],
    ["admin:3002", true],
    ["centrifugo:8000", false],
    ["centrifugo:8000", false],
    ["api:3000", true],
    ["zitadel-login:3000", false],
    ["h2c://zitadel:8080", false],
  ]);
  assert.deepEqual(waiting(stage), [
    ["{args[0]}", true],
    ["{args[0]}", true],
    ["idp-login:3000", false],
    ["h2c://idp:8080", false],
    ["minio:9000", false],
    ["{re.slot.2}-centrifugo:8000", false],
    ["{re.slot.2}-api:3000", true],
    ["{re.slot.2}-api:3000", true],
  ]);
});

test("5030: the holding proxy is verified running, but is no image of the release", () => {
  for (const { text, services } of composes) {
    const [proxy, ...rest] = holdingProxyOf(text);
    assert.deepEqual(rest, []);
    assert.equal(proxy.name, HOLDING_PROXY);
    assert.equal(runningImage(proxy, SHA), services[HOLDING_PROXY].image);
    assert.ok(!deployServiceSet(text).some((s) => s.name === HOLDING_PROXY));
  }
  // A target from before it has none to verify.
  assert.deepEqual(holdingProxyOf("services:\n  api:\n    image: x\n"), []);

  const prod = verifyRunningShaScript(SHA, holdingProxyOf(composes[0].text));
  assert.match(prod, /docker inspect ds-api-prod-api-proxy-1 /);
  assert.match(
    prod,
    /\[ "\$api_proxy_img" = "caddy:[^"]+-alpine" \] && \[ "\$api_proxy_h" = healthy \]/,
  );
  const { running } = slotServiceSet(composes[1].text);
  assert.equal(running.at(-1).name, HOLDING_PROXY);
  const slot = verifyRunningScript({
    slot: "pr-7",
    sha: SHA,
    services: running,
  });
  assert.match(slot, /docker inspect pr-7-api-proxy /);
  assert.match(slot, /\[ "\$api_proxy_img" = "caddy:[^"]+-alpine" \]/);
});

// Compose stops every replaced container before it starts the first new one. Stopped
// together with the api, a storefront waits for the reads the proxy holds, so the api
// is not started until Docker has killed the storefront.
test("5030: a release replaces the api first, alone, and the rest once it is healthy", () => {
  const dir = mkdtempSync(join(tmpdir(), "api-first-"));
  try {
    writeFileSync(
      join(dir, "sudo"),
      `#!/bin/sh\necho "$*" >> ${dir}/calls\ncase "$*" in *" api") exit "\${API_EXIT:-0}";; esac\n`,
      { mode: 0o755 },
    );
    const run = (apiExit, text = migrateAndUpScript()) => {
      const script = text.replace(/^cd .*$/m, `cd ${dir}`);
      writeFileSync(join(dir, "calls"), "");
      // As ds-release runs a step.
      const { status } = spawnSync("bash", ["-euo", "pipefail", "-c", script], {
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          API_EXIT: apiExit,
        },
      });
      return {
        status,
        calls: readFileSync(join(dir, "calls"), "utf8").trim().split("\n"),
      };
    };
    const good = run("0");
    assert.equal(good.status, 0);
    assert.match(
      good.calls[1],
      /^docker compose up -d --wait --wait-timeout \d+ api$/,
    );
    assert.deepEqual(good.calls.slice(2), ["docker compose up -d"]);
    // An api that does not turn healthy stops the release: the storefronts stay.
    const bad = run("1");
    assert.notEqual(bad.status, 0);
    assert.equal(bad.calls.length, 2);
    // A rollback puts the storefronts back even then.
    const rollback = run("1", rollbackUpScript(SHA));
    assert.equal(rollback.status, 0);
    assert.deepEqual(rollback.calls.slice(-2), [
      good.calls[1],
      "docker compose up -d",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const slot = apiUpCommandPlan("main").command;
  assert.deepEqual(slot.slice(-1), ["api"]);
  assert.ok(slot.includes("--wait") && slot.includes("--no-build"));
  assert.ok(!slot.includes("--remove-orphans"));
  assert.ok(upCommandPlan("main").command.includes("--remove-orphans"));
});

// `up --wait` prints nothing while it waits, and the ssh watchdog kills a step that is
// silent past its budget (2 minutes by default): the storefronts would never go back.
test("5030: a rollback outlives the longest silent wait for an api that stays unhealthy", () => {
  const source = read("tools/deploy/prod.mjs");
  const step =
    /rollbackUpScript\(sha\),\s*own,\s*\),\s*(?:\/\/[^\n]*\s*)?\{([^}]*)\}/.exec(
      source,
    );
  assert.ok(step, "the rollback's up step");
  assert.match(step[1], /label: "rollback up"/);
  assert.match(step[1], /stallBudgetMs: STALL_BUDGET_BUILD_MS/);
  const waitMs = API_WAIT_S * 1000;
  assert.ok(
    STALL_BUDGET_BUILD_MS >= waitMs + 60_000,
    "with room for the stop before it",
  );
});
