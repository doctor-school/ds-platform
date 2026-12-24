#!/usr/bin/env node
// DS Platform — dev-stand DX launcher (portable, cross-platform).
//
// Backs the `pnpm dev:*` scripts (setup-design §9). Reads the personal
// `.env.local`, picks a transport, and drives `docker compose` against the
// dev-stand. The same `.env.local` is the single secret source for compose
// interpolation (POSTGRES_PASSWORD, MINIO_ROOT_PASSWORD, IDP_SECRET_KEY, …) —
// both recipes feed it to `docker compose` so the stack comes up with real
// secrets, never empty (GH #70). Two recipes are supported from one launcher:
//
//   - SSH recipe   (DEV_SSH_HOST set)  — syncs infra/dev-stand/ to the remote
//                                        box, ships .env.local there as the
//                                        compose `.env`, and runs `docker
//                                        compose` over the native ssh client.
//   - host-only    (DEV_SSH_HOST empty)— runs `docker compose` on the local
//                                        Docker daemon, passing the parsed
//                                        `.env.local` through the subprocess
//                                        environment for interpolation.
//
// Recipe-specific snapshot/rollback logic lives in tools/dev/recipes/<recipe>/
// and is streamed to the box over ssh — the portable launcher stays
// recipe-agnostic (setup-design §9.1).

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..");
const STAND_DIR = join(REPO_ROOT, "infra", "dev-stand");
const RECIPE_DIR = join(HERE, "recipes", "truenas-hybrid");

const COMMANDS = [
  "up",
  "down",
  "logs",
  "restart",
  "psql",
  "snapshot",
  "rollback",
  "reset-db",
  "status",
  "config",
  "db-branch",
  "db-drop",
];

function fail(msg) {
  console.error(`dev: ${msg}`);
  process.exit(1);
}

function usage() {
  console.error(
    [
      "Usage: node tools/dev/run.mjs <command> [args]   (via `pnpm dev:<command>`)",
      "",
      "  up                 start the dev-stand (detached)",
      "  down               stop the dev-stand (volumes preserved)",
      "  logs [service]     follow logs (all services, or one)",
      "  restart [service]  restart all services, or one",
      "  psql [db]          open a psql shell (default: the shared ds_dev)",
      "  snapshot <desc>    copy the database DATABASE_URL names (recipe-specific)",
      "  rollback <name>    put that one database back to a copy; closes its connections,",
      "                     leaves every other database alone (recipe-specific)",
      "  reset-db           drop + recreate the database volume, then start",
      "  status             list dev-stand containers",
      "  config             validate compose + secret interpolation (no up)",
      "  db-branch <N|slug> create ds_dev_<n> + migrate it; prints the DATABASE_URL to export (#428)",
      "  db-drop <N|slug>   drop the ds_dev_<n> branch database (refuses the shared ds_dev)",
      "",
      "  db-branch and db-drop accept --help / -h (prints their own usage, exits 0,",
      "  touches no database).",
    ].join("\n"),
  );
  process.exit(2);
}

// --- env -------------------------------------------------------------------

/** The one reader of `.env.local`, shared with cloud.mjs. */
export function parseEnv(text) {
  const env = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
  return env;
}

function loadEnv() {
  const candidates = [
    process.env.DS_PLATFORM_ENV_FILE,
    join(homedir(), ".ds-platform", ".env.local"),
    join(STAND_DIR, ".env.local"),
  ].filter(Boolean);
  const file = candidates.find((p) => existsSync(p));
  if (!file) {
    fail(
      `no .env.local found. Looked in:\n  ${candidates.join("\n  ")}\n` +
        "Copy infra/dev-stand/.env.example to ~/.ds-platform/.env.local and fill it in.",
    );
  }
  return { file, env: parseEnv(readFileSync(file, "utf8")) };
}

// Resolve the active recipe config from .env.local. Memoised — the first
// command that needs it triggers the (possibly failing) env load.
let cfgCache = null;
function cfg() {
  if (cfgCache) return cfgCache;
  const { file: envFile, env } = loadEnv();
  const sshHost = (env.DEV_SSH_HOST || "").trim();
  const remoteDir = (env.DEV_REMOTE_DIR || "~/ds-platform-dev-stand").trim();
  // remoteDir is interpolated unquoted into a remote `rm -rf` — the leading `~`
  // must stay unquoted to expand, so it cannot be naively shell-quoted.
  // Constrain it hard instead: a `/`- or `~/`-rooted path of safe characters
  // only, no `..`, no spaces, no shell metacharacters.
  if (
    sshHost &&
    (!/^~?\/[A-Za-z0-9._/-]+$/.test(remoteDir) || remoteDir.includes(".."))
  ) {
    fail(
      'DEV_REMOTE_DIR must be a plain absolute or ~/ path — no spaces, no "..", ' +
        `no shell metacharacters: "${remoteDir}"`,
    );
  }
  const overrideFile = (
    env.DEV_COMPOSE_OVERRIDE ||
    join(homedir(), ".ds-platform", "compose.override.yml")
  ).trim();
  cfgCache = {
    sshHost,
    remoteDir,
    useSudo: /^(1|true|yes)$/i.test((env.DEV_DOCKER_SUDO || "").trim()),
    overrideFile,
    hasOverride: existsSync(overrideFile),
    // The resolved `.env.local` path (transport + secrets) and its parsed map.
    // SSH recipe ships the file verbatim as the remote compose `.env`; host-only
    // passes the parsed map through the `docker compose` subprocess env (GH #70).
    envFile,
    serviceEnv: env,
  };
  return cfgCache;
}

// --- shell helpers ---------------------------------------------------------

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", ...opts });
  if (r.error) fail(`could not spawn ${cmd}: ${r.error.message}`);
  return r.status ?? 1;
}

// Single-quote a value for a POSIX remote shell.
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

const composeFileFlags = () =>
  cfg().hasOverride
    ? "-f compose.core.yml -f compose.override.yml"
    : "-f compose.core.yml";

// Push infra/dev-stand/ (+ the personal override) to the remote box so the
// compose file and its bind-mounted config dirs exist on the daemon side, then
// provision the compose `.env` from the local secret source. Only `dev:up`,
// `dev:reset-db` and `dev:config` call this — the commands that (re)start or
// validate the stack. The tarball is unpacked into a staging dir and swapped in
// only once it is fully extracted, so a mid-transfer failure leaves the live dir
// (and any running container's :ro bind mounts) untouched.
//
// The tarball packs git-tracked infra/dev-stand/ only — `.env` is gitignored and
// absent there — so the swap would otherwise leave the remote with no `.env` and
// every `${SECRET}` interpolating to empty (a broken stack). We re-provision the
// `.env` from `.env.local` after the swap: docker compose auto-loads it from the
// project dir, so the same single local secret file drives the remote stack.
function syncToRemote() {
  const { sshHost, remoteDir, hasOverride, overrideFile, envFile } = cfg();
  const tar = spawnSync("tar", ["-czf", "-", "-C", STAND_DIR, "."], {
    stdio: ["inherit", "pipe", "inherit"],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (tar.error) fail(`could not spawn tar: ${tar.error.message}`);
  if (tar.status !== 0) fail("packing infra/dev-stand/ failed");

  const stage = `${remoteDir}.stage`;
  const unpack =
    `rm -rf ${stage} && mkdir -p ${stage} && tar -xzf - -C ${stage} && ` +
    `rm -rf ${remoteDir} && mv ${stage} ${remoteDir}`;
  const push = spawnSync("ssh", [sshHost, unpack], {
    input: tar.stdout,
    stdio: ["pipe", "inherit", "inherit"],
  });
  if (push.error) fail(`could not spawn ssh: ${push.error.message}`);
  if (push.status !== 0)
    fail("syncing infra/dev-stand/ to the remote box failed");

  // Ship the local `.env.local` verbatim as the remote compose `.env`. Verbatim
  // (raw bytes, not a re-serialised parse) preserves quoting and comments, and
  // keeps the whole file — secrets, ports and transport keys — as one source of
  // truth on the trusted box. DOCKER_HOST/DEV_* keys in it are inert: compose
  // reads `.env` for interpolation only, not for the daemon connection. Write to
  // a temp then `mv` so an interrupted transfer never leaves a half-written
  // `.env` for the next `compose` to read (the bind-mount swap above is atomic
  // for the same reason).
  const envPush = spawnSync(
    "ssh",
    [
      sshHost,
      `cat > ${remoteDir}/.env.tmp && mv ${remoteDir}/.env.tmp ${remoteDir}/.env`,
    ],
    {
      input: readFileSync(envFile),
      stdio: ["pipe", "inherit", "inherit"],
    },
  );
  if (envPush.error) fail(`could not spawn ssh: ${envPush.error.message}`);
  if (envPush.status !== 0) fail("provisioning the remote compose .env failed");

  if (hasOverride) {
    const ov = spawnSync(
      "ssh",
      [sshHost, `cat > ${remoteDir}/compose.override.yml`],
      {
        input: readFileSync(overrideFile),
        stdio: ["pipe", "inherit", "inherit"],
      },
    );
    if (ov.status !== 0)
      fail("syncing compose.override.yml to the remote box failed");
  }
}

// Run a `docker compose <sub...>` invocation against the active recipe. The
// SSH recipe runs against the already-synced remote dir (see syncToRemote —
// only up/reset-db re-sync); if it is missing, `cd` fails with a clear error.
export function compose(sub, { tty = false } = {}) {
  const { sshHost, remoteDir, useSudo, hasOverride, overrideFile, serviceEnv } =
    cfg();
  if (sshHost) {
    // Quote every arg for the remote POSIX shell — multi-word args (a psql -c
    // SQL statement, a snapshot description) must arrive as ONE argv element,
    // not be word-split by ssh's implicit shell (#428).
    const remote = `cd ${remoteDir} && ${useSudo ? "sudo " : ""}docker compose ${composeFileFlags()} ${sub.map(shq).join(" ")}`;
    return run("ssh", tty ? ["-t", sshHost, remote] : [sshHost, remote]);
  }
  const flags = hasOverride
    ? ["-f", "compose.core.yml", "-f", overrideFile]
    : ["-f", "compose.core.yml"];
  // Host-only has no remote `.env` to auto-load, so feed the parsed `.env.local`
  // through the subprocess env for compose interpolation (and a recipe-set
  // DOCKER_HOST, which here legitimately retargets the local docker client).
  // Skip blank values so a commented-out template key (e.g. DOCKER_HOST=) does
  // not clobber a real one already exported in the caller's shell.
  const composeEnv = { ...process.env };
  for (const [k, v] of Object.entries(serviceEnv))
    if (v !== "") composeEnv[k] = v;
  return run("docker", ["compose", ...flags, ...sub], {
    cwd: STAND_DIR,
    env: composeEnv,
  });
}

/** A recipe script with the recipe's shared part in front, as sent to the box. */
export function recipeScript(name) {
  return ["common.sh", name]
    .map((f) => readFileSync(join(RECIPE_DIR, f), "utf8"))
    .join("\n");
}

// Stream a recipe script to the remote box and run it there as root: the
// database copies are readable by root only.
function runRecipeScript(name, scriptArgs) {
  const { sshHost } = cfg();
  const quoted = scriptArgs.map(shq).join(" ");
  const r = spawnSync("ssh", [sshHost, `sudo bash -s -- ${quoted}`], {
    input: recipeScript(name),
    stdio: ["pipe", "inherit", "inherit"],
  });
  if (r.error) fail(`could not spawn ssh: ${r.error.message}`);
  return r.status ?? 1;
}

// --- per-branch DB seams (#428, unit-tested in tools/lint/guard-tests) ------

/** `--help` / `-h`, the only option these subcommands accept (#1139). */
export function isHelpFlag(arg) {
  return arg === "--help" || arg === "-h";
}

/**
 * Derive the branch database name from an issue number or slug: lowercase,
 * dashes folded to underscores, must reduce to [a-z0-9_]+ — anything else is
 * refused (the value is interpolated into SQL identifiers).
 *
 * A LEADING DASH is refused before the fold (#1139): dashes fold to
 * underscores, so `--help` used to reduce to a valid `__help` and silently
 * created + migrated `ds_dev___help` (and, via db-drop, was droppable). An
 * option is never a branch slug — refuse the whole leading-dash class rather
 * than special-casing the two help spellings.
 */
export function branchDbName(input) {
  const raw = String(input ?? "").trim();
  if (raw.startsWith("-")) {
    throw new Error(
      `db-branch: "${raw}" looks like an option, not a branch name — ` +
        "branch arguments must not start with a dash (try `--help`)",
    );
  }
  const folded = raw.toLowerCase().replace(/-/g, "_");
  if (!/^[a-z0-9_]+$/.test(folded)) {
    throw new Error(
      `db-branch: "${input}" does not reduce to [a-z0-9_]+ — use the issue number or a plain slug`,
    );
  }
  // A full ds_dev_<x> name passes through (natural when copy-pasting the
  // db-branch output back into db-drop); the bare shared name "ds_dev" is NOT
  // in that shape and would derive ds_dev_ds_dev — structurally undroppable.
  return /^ds_dev_[a-z0-9_]+$/.test(folded) ? folded : `ds_dev_${folded}`;
}

/** Swap ONLY the database path of the recipe's DATABASE_URL. */
export function branchDatabaseUrl(baseUrl, dbName) {
  const url = new URL(baseUrl); // throws on garbage — intended
  url.pathname = `/${dbName}`;
  return url.toString();
}

/**
 * Drop-safety gate: only the ds_dev_* branch namespace is droppable; the
 * shared ds_dev itself (and anything else — postgres, zitadel, …) is refused.
 */
export function assertDroppableDbName(name) {
  if (!/^ds_dev_[a-z0-9_]+$/.test(name)) {
    throw new Error(
      `db-drop: "${name}" is outside the droppable ds_dev_<branch> namespace — refusing`,
    );
  }
}

// --- database copies (#4863) -----------------------------------------------

function assertDatabaseUrlSet(databaseUrl) {
  if (!(databaseUrl || "").trim())
    throw new Error(
      "DATABASE_URL is not set — it names the database to copy or restore. " +
        "Export the value from your .env.local, or the one `pnpm dev:db:branch` printed.",
    );
}

/**
 * The database `dev:snapshot` / `dev:rollback` act on: the one `databaseUrl`
 * (the caller's DATABASE_URL, the same value the migration uses) names. The
 * copies are made inside the stand's container, so a URL of another server is
 * refused: it would copy a namesake of the database about to be migrated.
 */
export function copyTarget(databaseUrl, standUrl) {
  assertDatabaseUrlSet(databaseUrl);
  const parse = (value, what) => {
    try {
      return new URL(value);
    } catch {
      throw new Error(`${what} is not a valid URL`); // the value holds a password
    }
  };
  const url = parse(databaseUrl, "DATABASE_URL");
  const stand = parse(standUrl, "DATABASE_URL in your .env.local");
  if (url.host !== stand.host)
    throw new Error(
      `DATABASE_URL points at ${url.host}, but the stand in your .env.local is ${stand.host} — ` +
        "only databases of the stand are copied. For a throwaway Postgres elsewhere run `drizzle:migrate:ci`.",
    );
  const db = url.pathname.slice(1);
  if (
    !/^[a-z0-9_]{1,63}$/.test(db) ||
    ["postgres", "template0", "template1"].includes(db)
  )
    throw new Error(`DATABASE_URL names "${db}", which is not a dev database`);
  return db;
}

// snapshot.sh names a copy `<description>-<timestamp>`.
const COPY_DESCRIPTION_MAX = 80;
const COPY_NAME_MAX = COPY_DESCRIPTION_MAX + "-20261216T130551919Z".length;

// One plain file name, safe in any shell.
function assertPlainName(name, max) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.length > max)
    throw new Error(
      `"${name}" is not a valid name — letters, digits, ".", "_" and "-" only, up to ${max}`,
    );
}

/** The `<desc>` of `dev:snapshot`: short enough for its copy to be restored by name. */
export function assertCopyDescription(desc) {
  assertPlainName(desc, COPY_DESCRIPTION_MAX);
}

/** The full copy name `dev:rollback` takes. */
export function assertCopyName(name) {
  assertPlainName(name, COPY_NAME_MAX);
}

// Run a check, turning its throw into a one-line error.
function orFail(check) {
  try {
    return check();
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

const standCopyTarget = () =>
  orFail(() =>
    copyTarget(process.env.DATABASE_URL, cfg().serviceEnv.DATABASE_URL),
  );

// --- commands --------------------------------------------------------------

// Run one SQL statement against a database in the stand's postgres container,
// non-interactively (`exec -T` keeps the tty out of the way on both
// transports). ON_ERROR_STOP makes psql's exit code the verdict. Identifiers
// interpolated into `sql` must come from branchDbName's [a-z0-9_]+ contract.
function psqlExec(db, sql) {
  return compose([
    "exec",
    "-T",
    "postgres",
    "psql",
    "-U",
    "ds",
    "-d",
    db,
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    sql,
  ]);
}

// Resolve the branch DB name, turning branchDbName's throw into a one-line
// `dev: …` error + exit 1 instead of an uncaught stack trace (#1139).
function resolveBranchDb(input) {
  try {
    return branchDbName(input);
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

function cmdDbBranch(input) {
  if (isHelpFlag(input)) {
    console.log(
      [
        "Usage: pnpm dev:db:branch <issue-N|slug>",
        "",
        "Create (idempotently) and migrate the per-branch database ds_dev_<n> in the",
        "shared stand Postgres, then print the DATABASE_URL to export for this",
        "session's api (#428). The argument is an issue number or a plain slug; it",
        "must reduce to [a-z0-9_]+ and must not start with a dash.",
        "",
        "  --help, -h   show this help and exit (creates nothing)",
        "",
        "Tear a branch database down with `pnpm dev:db:drop <issue-N|slug>`.",
      ].join("\n"),
    );
    return 0;
  }
  if (!input) fail("usage: pnpm dev:db:branch <issue-N|slug>");
  const db = resolveBranchDb(input);
  const baseUrl = (cfg().serviceEnv.DATABASE_URL || "").trim();
  if (!baseUrl)
    fail(
      "db-branch: DATABASE_URL is not set in your .env.local — the branch URL is derived from it.",
    );
  const url = branchDatabaseUrl(baseUrl, db);

  // Idempotent create. CREATE DATABASE supports neither transactions nor
  // IF NOT EXISTS, so let the duplicate error signal reuse: `psql` prints
  // `ERROR: database "…" already exists` and exits 1 — any OTHER error would
  // also fail the immediately-following migrate, which is the real gate.
  const create = psqlExec("postgres", `CREATE DATABASE ${db} OWNER ds`);
  if (create !== 0) {
    console.warn(
      `db-branch: CREATE DATABASE ${db} exited non-zero — "already exists" above means reuse (fine); ` +
        "anything else will fail the migrate below.",
    );
  }

  // Migrate through the sanctioned wrapper with the branch DATABASE_URL: it
  // copies this database first when it is being reused and already holds rows.
  console.log(`db-branch: migrating ${db} …`);
  const mig = run("pnpm", ["--filter", "@ds/api", "run", "drizzle:migrate"], {
    cwd: REPO_ROOT,
    env: { ...process.env, DATABASE_URL: url },
    // Windows resolves pnpm via its .cmd shim — spawnSync needs a shell for it.
    shell: process.platform === "win32",
  });
  if (mig !== 0) fail(`db-branch: migration failed against ${db}`);

  console.log("");
  console.log("db-branch: ready. Boot this session's api with:");
  console.log(`DATABASE_URL=${url}`);
  return 0;
}

function cmdDbDrop(input) {
  if (isHelpFlag(input)) {
    console.log(
      [
        "Usage: pnpm dev:db:drop <issue-N|slug>",
        "",
        "Drop the per-branch database ds_dev_<n> (terminating its connections",
        "first). Only the ds_dev_<branch> namespace is droppable — the shared",
        "ds_dev and every other database are refused (#428). The argument is an",
        "issue number or a plain slug and must not start with a dash.",
        "",
        "  --help, -h   show this help and exit (drops nothing)",
      ].join("\n"),
    );
    return 0;
  }
  if (!input) fail("usage: pnpm dev:db:drop <issue-N|slug>");
  const db = resolveBranchDb(input);
  assertDroppableDbName(db);
  const term = psqlExec(
    "postgres",
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${db}' AND pid <> pg_backend_pid()`,
  );
  if (term !== 0) fail(`db-drop: could not terminate connections to ${db}`);
  const drop = psqlExec("postgres", `DROP DATABASE IF EXISTS ${db}`);
  if (drop !== 0) fail(`db-drop: DROP DATABASE ${db} failed`);
  console.log(`db-drop: ${db} dropped.`);
  return 0;
}

function cmdSnapshot(desc) {
  if (!desc) fail("usage: pnpm dev:snapshot <description>");
  orFail(() => {
    assertCopyDescription(desc);
    assertDatabaseUrlSet(process.env.DATABASE_URL);
  });
  if (!cfg().sshHost) {
    console.warn(
      "dev:snapshot: host-only recipe makes no database copies — skipping (setup-design §9.1).",
    );
    return 0;
  }
  return runRecipeScript("snapshot.sh", [standCopyTarget(), desc]);
}

function cmdRollback(name) {
  if (!name) fail("usage: pnpm dev:rollback <copy-name>");
  orFail(() => {
    assertCopyName(name);
    assertDatabaseUrlSet(process.env.DATABASE_URL);
  });
  if (!cfg().sshHost)
    fail(
      "dev:rollback: host-only recipe makes no database copies — nothing to restore (setup-design §9.1).",
    );
  return runRecipeScript("rollback.sh", [standCopyTarget(), name]);
}

// Release-pipeline spec A1 «Activation order, enforced by the box» (#4400): the
// data box's converge installs the tree pg_hba.conf and runs the boundary SQL,
// agent_ro LOGIN only with its activation marker. The stand is an activated box
// by definition (synthetic data, the lead's `read-sql` loop), so `dev:up` applies
// the same two files with LOGIN — the stand cannot drift from the box. Its only
// difference: agent_ro's databases are the stand's (ds_dev and the branch DBs of
// branchDbName), not ds_prod.
const DATA_PROD_PG = join(
  REPO_ROOT,
  "infra/deploy/compose/data-prod/pg-boundary",
);
const AGENT_RO_BOUNDARY_SQL = join(DATA_PROD_PG, "agent-ro-boundary.sql");
const PROD_AGENT_RO_DB = "/^(?!ds_prod$)";
const STAND_AGENT_RO_DB = "/^(?!ds_dev(_[a-z0-9_]+)?$)";

/** The data box's pg_hba.conf with agent_ro's local database set to the stand's. */
export function standPgHba(
  tree = readFileSync(join(DATA_PROD_PG, "pg_hba.conf"), "utf8"),
) {
  if (tree.split(PROD_AGENT_RO_DB).length !== 2)
    throw new Error(`pg_hba.conf must name ${PROD_AGENT_RO_DB} exactly once`);
  return tree.replace(PROD_AGENT_RO_DB, STAND_AGENT_RO_DB);
}

/**
 * The in-container script that installs `hba` as the stand's pg_hba.conf the way
 * the data box's converge does: an image-generated file is replaced only while
 * its lines equal the new file's baseline (agent_ro's lines aside); a file that
 * does not parse is put back before any reload.
 */
export function standPgHbaScript(hba) {
  const b64 = Buffer.from(hba, "utf8").toString("base64");
  return [
    "set -e",
    "f=/var/lib/postgresql/data/pg_hba.conf",
    `norm() { awk '{ sub(/#.*/, "") } NF { $1 = $1; if ($3 != "agent_ro") print }'; }`,
    `printf %s '${b64}' | base64 -d > "$f.new"`,
    `if ! head -n 1 "$f" | grep -q 'tree-owned (#4400)' && [ "$(norm < "$f")" != "$(norm < "$f.new")" ]; then`,
    `  rm -f "$f.new"; echo "dev:up: the stand pg_hba.conf is not the image default the tree reproduces; left unchanged" >&2; exit 1`,
    "fi",
    `cp -p "$f" "$f.prev"; chown postgres:postgres "$f.new"; chmod 0600 "$f.new"; mv "$f.new" "$f"`,
    `e=$(psql -X -qAt -U ds -d postgres -c "SELECT count(*) FROM pg_hba_file_rules WHERE error IS NOT NULL")`,
    `if [ "$e" != 0 ]; then mv "$f.prev" "$f"; echo "dev:up: the pg_hba.conf does not parse ($e); the previous one is back" >&2; exit 1; fi`,
    `psql -X -qAt -U ds -d postgres -c "SELECT pg_reload_conf()" >/dev/null`,
  ].join("\n");
}

/** The boundary SQL with its activation word; anything but LOGIN/NOLOGIN throws. */
export function agentRoBoundarySql(login) {
  if (login !== "LOGIN" && login !== "NOLOGIN")
    throw new Error(`agent_ro login must be LOGIN or NOLOGIN, not ${login}`);
  return readFileSync(AGENT_RO_BOUNDARY_SQL, "utf8").replaceAll(
    "@LOGIN@",
    login,
  );
}

function cmdUp() {
  if (cfg().sshHost) syncToRemote();
  const up = compose(["up", "-d"]);
  if (up !== 0) return up;
  // `up -d` returns before postgres accepts connections.
  const ready = compose([
    "exec",
    "-T",
    "postgres",
    "sh",
    "-c",
    "for i in $(seq 60); do pg_isready -U ds -q && exit 0; sleep 1; done; exit 1",
  ]);
  if (ready !== 0) fail("dev:up: postgres did not accept connections in 60 s");
  const hba = compose([
    "exec",
    "-T",
    "postgres",
    "sh",
    "-c",
    standPgHbaScript(standPgHba()),
  ]);
  if (hba !== 0) fail("dev:up: the stand pg_hba.conf was not installed");
  const boundary = psqlExec("ds_dev", agentRoBoundarySql("LOGIN"));
  if (boundary !== 0)
    fail("dev:up: the agent_ro boundary SQL failed (see psql above)");
  console.log(
    "dev:up: pg_hba.conf installed and reloaded; zitadel CONNECT revoked from PUBLIC; agent_ro LOGIN where migration 0082 created it.",
  );
  return 0;
}

function cmdResetDb() {
  console.warn("dev:reset-db: dropping the dev database volume.");
  if (cfg().sshHost) syncToRemote();
  compose(["down", "-v"]);
  const code = compose(["up", "-d"]);
  console.warn(
    "dev:reset-db: schema migrate + seed are wired once apps/api lands (setup-design §11 OQ-4).",
  );
  return code;
}

// Compose vars referenced without a default — `${VAR}`, not `${VAR:-x}` /
// `${VAR-x}` / `${VAR:?x}` — are the required ones. Parsed from the contract so
// the list tracks compose.core.yml automatically (no hardcoded secret names).
function requiredComposeVars() {
  const text = readFileSync(join(STAND_DIR, "compose.core.yml"), "utf8");
  const required = new Set();
  for (const m of text.matchAll(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)([:-]?[-?][^}]*)?\}/g,
  )) {
    if (!m[2]) required.add(m[1]); // no `:-default` / `:?err` suffix → required
  }
  return [...required];
}

// Dry-validate the resolved compose config without starting anything. Ships the
// contract + `.env` first, like `up`, so the SSH recipe validates the real
// remote inputs. `config --quiet` catches schema and `${VAR}` *syntax* errors —
// but docker compose substitutes a *blank* for a missing/empty required var and
// still exits 0, so a secretless stack would pass it. We assert the required
// vars resolve non-empty up front to catch exactly the empty-secret failure this
// command exists to surface (#70: empty POSTGRES_PASSWORD / IDP_SECRET_KEY).
function cmdConfig() {
  const { sshHost, serviceEnv } = cfg();
  const missing = requiredComposeVars().filter(
    (k) => !(serviceEnv[k] || "").trim(),
  );
  if (missing.length)
    fail(
      `compose .env is missing required value(s): ${missing.join(", ")} — ` +
        "fill them in your .env.local (see infra/dev-stand/.env.example).",
    );
  if (sshHost) syncToRemote();
  const code = compose(["config", "--quiet"]);
  if (code === 0)
    console.log(
      "dev:config: compose config valid — required variables resolved.",
    );
  return code;
}

function dispatch(cmd, rest) {
  switch (cmd) {
    case "up":
      return cmdUp();
    case "down":
      return compose(["down"]);
    case "status":
      return compose(["ps"]);
    case "logs":
      return compose(["logs", "-f", ...rest]);
    case "restart":
      return compose(["restart", ...rest]);
    case "psql":
      return compose(
        ["exec", "postgres", "psql", "-U", "ds", "-d", rest[0] || "ds_dev"],
        { tty: true },
      );
    case "snapshot":
      return cmdSnapshot(rest[0]);
    case "rollback":
      return cmdRollback(rest[0]);
    case "reset-db":
      return cmdResetDb();
    case "config":
      return cmdConfig();
    case "db-branch":
      return cmdDbBranch(rest[0]);
    case "db-drop":
      return cmdDbDrop(rest[0]);
    default:
      return usage();
  }
}

// Run only as the entry point — the #428 pure seams (branchDbName,
// branchDatabaseUrl, assertDroppableDbName) are importable from the guard-test
// harness without firing the CLI (mirrors task-worktree.mjs / pr-preflight.mjs).
const INVOKED = process.argv[1] ? resolve(process.argv[1]) : "";
const SELF = resolve(fileURLToPath(import.meta.url));
if (INVOKED === SELF) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || !COMMANDS.includes(cmd)) usage();
  process.exit(dispatch(cmd, rest));
}
