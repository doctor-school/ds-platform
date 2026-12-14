#!/usr/bin/env node
// tools/team-chat/timer/install.mjs — installs the hourly timer on the stage box
// that starts the desk workflow of doctor-school/ds-team-desk (#4726; design
// apps/docs/content/specs/tech/2026-12-10-team-chat-desk-and-public-release-channel-design-en.md
// §4.3; procedure: tools/team-chat/README.md → «The hourly timer»).
//
//   pnpm team-chat:timer --token-file ~/.ds-platform/team-desk-dispatch.token
//                          first install or token rotation: token + script + units
//   pnpm team-chat:timer   refresh the script and the units; the box keeps its token
//
// Repeatable. Each run ends by starting the service once, so an install that
// returns 0 has started one desk run. The token travels on ssh's stdin, as every
// secret `tools/staging/slot.mjs` writes to the box does; it is never an argument
// and never printed. Box: `ds-stage-1`, or `DS_STAGE_SSH`.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { isMain } from "../../deploy/lib/is-main.mjs";
import { STALL_BUDGET_BUILD_MS, sshScript } from "../../deploy/lib/remote.mjs";
import { STAGE_1, remoteWriteScript } from "../../staging/slot.mjs";

const UNIT = "ds-team-desk-dispatch";
export const SCRIPT_PATH = `/usr/local/bin/${UNIT}`;
export const TOKEN_PATH = "/etc/ds-platform/team-desk-dispatch.token";
const UNIT_DIR = "/etc/systemd/system";
const USAGE = "usage: pnpm team-chat:timer [--token-file <file>]";

/** `{ tokenFile }`; the refusal does not echo arguments, one could be a token. */
export function parseArgs(argv) {
  if (argv.length === 0) return { tokenFile: null };
  if (argv.length === 2 && argv[0] === "--token-file" && argv[1]) {
    return { tokenFile: argv[1] };
  }
  throw new Error(USAGE);
}

/** The token in `path` (`~/` expanded: PowerShell does not); the value is never echoed. */
export function readToken(path) {
  if (/(github_pat|gh[a-z])_/.test(path)) {
    throw new Error(
      "--token-file takes a path; the value given looks like a token (not shown)",
    );
  }
  const full = path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
  const token = readFileSync(full, "utf8").trim();
  if (!/^github_pat_[A-Za-z0-9_]+$/.test(token)) {
    throw new Error(
      `${path} does not hold exactly one fine-grained GitHub token (github_pat_…)`,
    );
  }
  return token;
}

function source(name) {
  return readFileSync(new URL(`./${name}`, import.meta.url), "utf8").replaceAll(
    "\r\n",
    "\n",
  );
}

/** The bash script the box runs; `token: null` keeps the token already there. */
export function installScript({ token }) {
  const timer = `${UNIT}.timer`;
  const service = `${UNIT}.service`;
  return [
    token === null
      ? `sudo test -s ${TOKEN_PATH} || { echo "no token on the box yet: run with --token-file" >&2; exit 1; }`
      : remoteWriteScript(TOKEN_PATH, `${token}\n`, 0o600),
    remoteWriteScript(SCRIPT_PATH, source(UNIT), 0o755),
    remoteWriteScript(`${UNIT_DIR}/${service}`, source(service), 0o644),
    remoteWriteScript(`${UNIT_DIR}/${timer}`, source(timer), 0o644),
    "sudo systemctl daemon-reload",
    `sudo systemctl enable ${timer}`,
    `sudo systemctl restart ${timer}`,
    `sudo systemctl start ${service} || { sudo journalctl -u ${service} -n 10 --no-pager -o cat >&2; exit 1; }`,
    `sudo journalctl -u ${service} -n 3 --no-pager -o cat`,
    `systemctl list-timers ${timer} --no-pager`,
    "",
  ].join("\n");
}

async function main() {
  const { tokenFile } = parseArgs(process.argv.slice(2));
  const token = tokenFile === null ? null : readToken(tokenFile);
  await sshScript(STAGE_1, installScript({ token }), {
    label: "install the desk timer",
    // The first start may retry for minutes without output.
    stallBudgetMs: STALL_BUDGET_BUILD_MS,
    probeHint: `  Verify by hand: ssh ${STAGE_1} systemctl status ${UNIT}.service ${UNIT}.timer`,
  });
}

if (isMain(import.meta.url)) {
  main().catch((e) => {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  });
}
