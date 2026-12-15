import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// 003 EARS-53 — `infra/dev-stand/idp/provision.sh` step 8: the instance default
// language and the allowed-languages lock, which make Zitadel send the provisioned
// `passwordreset` SMS text instead of a built-in text in another language. The
// script's own bash fragment runs against a fake `api` (no PAT, no network, no
// stand); only the fake `sleep` moves the bash clock, so no test really waits.
const script = readFileSync(
  new URL("../../../../../infra/dev-stand/idp/provision.sh", import.meta.url),
  "utf8",
).replace(/\r/g, "");
const start = script.indexOf('NOTIF_LANG="${IDP_NOTIFICATION_LANGUAGE:-ru}"');
const end = script.indexOf("\n# ── 8.bis.", start);
if (start < 0 || end < 0) throw new Error("step 8 fragment not found");
const step8 = script.slice(start, end);

const bash =
  process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash"; // no-hardcoded-path-ok: fixture requires Git Bash rather than WSL bash on Windows

const PUT_DEFAULT = "PUT /admin/v1/languages/default/ru";
const PUT_LOCK = "PUT /admin/v1/restrictions";
const GET_LOCK = "GET /admin/v1/restrictions";
// The message is localized by Zitadel; only the id is stable.
const NOT_ALLOWED_YET =
  '{"code":9,"message":"Язык по умолчанию должен быть разрешён (COMMAND-L0m2u)"}';
const OTHER_REFUSAL =
  '{"code":9,"message":"The restrictions are not changed (COMMAND-other)"}';

interface Zitadel {
  defaultLanguage?: string;
  allowed?: string[];
  /** The default-language PUT answers 400. */
  defaultPutFails?: boolean;
  /** How many lock PUTs are refused before one is accepted. */
  refusals?: number;
  refusal?: string;
  /** How many reads after an accepted lock PUT still serve the old value. */
  staleReads?: number;
  /** Reads after an accepted lock PUT fail. */
  readBackFails?: boolean;
  env?: Record<string, string>;
}

function provision(opts: Zitadel = {}) {
  const before = JSON.stringify(
    opts.allowed ? { allowedLanguages: opts.allowed } : {},
  );
  // `api` runs in subshells, so its state and the call log live in files.
  const body = `
STATE="$(mktemp -d)"
trap 'cat "$STATE/calls"; rm -rf "$STATE"' EXIT
: > "$STATE/calls"
echo 0 > "$STATE/refused"; echo 0 > "$STATE/stale"
# Once unset, SECONDS is an ordinary variable: only the fake sleep moves it.
unset SECONDS; SECONDS=0
sleep() { SECONDS=$((SECONDS + $1)); echo "SLEEP $1" >> "$STATE/calls"; }
refuse() { echo "API $1 $2 -> HTTP 400: $3" >&2; return 1; }
api() {
  local n
  echo "$1 $2 \${3:-}" >> "$STATE/calls"
  case "$1 $2" in
    "GET /admin/v1/languages") echo '{"languages":["de","en","it","ru"]}' ;;
    "GET /admin/v1/languages/default") echo '{"language":"${opts.defaultLanguage ?? "en"}"}' ;;
    "${PUT_DEFAULT}")
      ${opts.defaultPutFails ? `refuse "$1" "$2" '${OTHER_REFUSAL}'` : "echo '{}'"} ;;
    "${PUT_LOCK}")
      n="$(cat "$STATE/refused")"
      if (( n < ${opts.refusals ?? 0} )); then
        echo $((n + 1)) > "$STATE/refused"
        refuse "$1" "$2" '${opts.refusal ?? NOT_ALLOWED_YET}'
        return 1
      fi
      touch "$STATE/locked"; echo '{}' ;;
    "${GET_LOCK}")
      if [[ ! -e "$STATE/locked" ]]; then echo '${before}'; return 0; fi
      ${opts.readBackFails ? `refuse "$1" "$2" '{"code":14}'; return 1` : ":"}
      n="$(cat "$STATE/stale")"
      if (( n < ${opts.staleReads ?? 0} )); then
        echo $((n + 1)) > "$STATE/stale"; echo '${before}'
      else
        echo '{"allowedLanguages":["ru"]}'
      fi ;;
    *) echo "unexpected API call $1 $2" >&2; return 91 ;;
  esac
}
${step8}
echo "AFTER STEP 8" >> "$STATE/calls"
`;
  const result = spawnSync(bash, ["--noprofile", "--norc", "-s"], {
    input: `set -euo pipefail\n${body}`,
    encoding: "utf8",
    timeout: 60000,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      ...opts.env,
    },
  });
  const calls = result.stdout.split("\n").map((line) => line.trim());
  const count = (call: string) =>
    calls.filter((line) => line === call || line.startsWith(`${call} `)).length;
  return {
    status: result.status,
    stderr: result.stderr,
    calls,
    count,
    continued: calls.includes("AFTER STEP 8"),
  };
}

function expectFatal(run: ReturnType<typeof provision>, cause: string) {
  expect(run.status).toBe(1);
  expect(run.stderr).toMatch(/^FATAL: /m);
  expect(run.stderr).toContain(cause);
  expect(run.stderr).not.toContain("locked allowed languages");
  expect(run.continued).toBe(false);
}

describe("provision.sh step 8: notification language lock", () => {
  it("EARS-53: an instance that accepts the lock at once is locked without a wait", () => {
    const run = provision();
    expect(run.status).toBe(0);
    expect(run.calls).toContain(
      `${PUT_LOCK} {"allowedLanguages":{"list":["ru"]}}`,
    );
    expect(run.count("SLEEP")).toBe(0);
    expect(run.stderr).toContain("locked allowed languages -> [ru]");
    expect(run.stderr).not.toContain("waited");
    expect(run.continued).toBe(true);
  });

  it("EARS-53: the lock is retried while Zitadel does not see the new default language yet", () => {
    const run = provision({ refusals: 2 });
    expect(run.status).toBe(0);
    expect(run.count(PUT_LOCK)).toBe(3);
    expect(run.count("SLEEP 1")).toBe(2);
    expect(run.stderr).toContain("locked allowed languages -> [ru]");
    expect(run.stderr).toContain("waited 2s");
    expect(run.stderr).not.toContain("HTTP 400");
    expect(run.continued).toBe(true);
  });

  it("EARS-53: a lock refused until the deadline fails the run", () => {
    const run = provision({ refusals: 1000 });
    expectFatal(run, "COMMAND-L0m2u");
    expect(run.count("SLEEP 1")).toBe(30);
  });

  it("EARS-53: any other refusal of the lock fails the run without a retry", () => {
    const run = provision({ refusals: 1000, refusal: OTHER_REFUSAL });
    expectFatal(run, "COMMAND-other");
    expect(run.count(PUT_LOCK)).toBe(1);
    expect(run.count("SLEEP")).toBe(0);
  });

  it("EARS-53: a refused default-language change fails the run before the lock", () => {
    const run = provision({ defaultPutFails: true });
    expectFatal(run, "default language");
    expect(run.count(PUT_LOCK)).toBe(0);
  });

  it("EARS-53: an accepted lock is re-read until the read model serves it", () => {
    const run = provision({ refusals: 1, staleReads: 2 });
    expect(run.status).toBe(0);
    expect(run.count(PUT_LOCK)).toBe(2);
    expect(run.count(GET_LOCK)).toBe(4);
    expect(run.stderr).toContain("waited 3s");
    expect(run.continued).toBe(true);
  });

  it("EARS-53: refusals and read-back share one 30 s bound", () => {
    const run = provision({
      refusals: 10,
      staleReads: 1000,
      allowed: ["en", "ru"],
    });
    expectFatal(run, '["en","ru"]');
    expect(run.count("SLEEP 1")).toBe(30);
  });

  it("EARS-53: an unreadable lock fails the run", () => {
    expectFatal(provision({ readBackFails: true }), "read");
  });

  it("EARS-53: an instance already locked is left alone", () => {
    const run = provision({ defaultLanguage: "ru", allowed: ["ru"] });
    expect(run.status).toBe(0);
    expect(run.calls.filter((line) => line.startsWith("PUT"))).toEqual([]);
    expect(run.count(GET_LOCK)).toBe(1);
    expect(run.count("SLEEP")).toBe(0);
    expect(run.stderr).toContain("allowed languages already locked to [ru]");
  });

  it("EARS-53: IDP_RESTRICT_LANGUAGES=0 leaves the restrictions untouched", () => {
    const run = provision({ env: { IDP_RESTRICT_LANGUAGES: "0" } });
    expect(run.status).toBe(0);
    expect(run.count(PUT_DEFAULT)).toBe(1);
    expect(run.count(PUT_LOCK) + run.count(GET_LOCK)).toBe(0);
    expect(run.continued).toBe(true);
  });
});
