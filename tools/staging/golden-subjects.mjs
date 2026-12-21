/**
 * Carries the golden accounts' current IdP subjects to everything on the box that
 * stores them (#4914): `ds_golden`, every slot database, the sessions, and last the
 * tool-owned subjects file.
 *
 * A golden account that is deleted and created again keeps its username and password
 * but gets a new Zitadel id. `users.id` stays, so the seeded data stays attached; only
 * `users.zitadel_sub` moves.
 *
 * The subjects file is the marker of a finished alignment: it is written after every
 * database agreed. A run that died anywhere before that leaves a file that differs from
 * the IdP, and the next converge of any slot starts this again; a database already
 * aligned then has nothing to change.
 */
import {
  GOLDEN_IDP_ACCOUNTS,
  IdpError,
  parseGoldenSubjectsEnv,
  renderGoldenSubjectsEnv,
} from "./idp.mjs";

/** `ds_golden` and the slot databases; never `ds_golden_prev` / `_next` or `zitadel`. */
const SUBJECT_DATABASE_RE = /^ds_(golden|main|pr_[1-9]\d*)$/;

/** Every slot's index and `main`'s 0: a removed subject is dead in all of them. */
const REDIS_DATABASES = 16;

export const LIST_DATABASES_STATEMENT = "SELECT datname FROM pg_database ORDER BY datname";

const LIVE_ACCOUNTS = GOLDEN_IDP_ACCOUNTS.filter((account) => account.idpAccountExpected);

function wantedValues(subjects) {
  const rows = LIVE_ACCOUNTS.map(({ username, subjectEnvVar }) => {
    const subject = subjects?.[subjectEnvVar];
    if (!/^[A-Za-z0-9_-]+$/.test(subject ?? "")) {
      throw new IdpError(`${subjectEnvVar} is not a usable subject id`);
    }
    return `('${username}', '${subject}')`;
  });
  return `(VALUES ${rows.join(", ")}) AS wanted (email, sub)`;
}

const MATCH = "u.email = wanted.email::citext AND u.zitadel_sub <> wanted.sub";

/** The subjects a database still holds that the IdP no longer has, one per line. */
export function staleSubjectsStatement(subjects) {
  return `SELECT u.zitadel_sub FROM users u JOIN ${wantedValues(subjects)} ON ${MATCH}`;
}

/**
 * One implicit transaction (`psql -c`). `deactivated_at` is cleared because the slot's
 * own account sync closes the row when it sees the old account removed. The sign-in
 * records of the old subject point at sessions the IdP removed with it.
 */
export function moveSubjectsStatement(subjects) {
  const wanted = wantedValues(subjects);
  return [
    `DELETE FROM sign_in_host_records r USING users u, ${wanted} WHERE ${MATCH} AND r.subject = u.zitadel_sub`,
    `UPDATE users u SET zitadel_sub = wanted.sub, deactivated_at = NULL, updated_at = now() FROM ${wanted} WHERE ${MATCH}`,
  ].join("; ");
}

/**
 * `redis-cli` arguments that drop every api session of one subject, in every logical
 * database (the key layout of `apps/api/src/auth/session/session-store.redis.ts`).
 */
export function dropSessionsArgs(subject) {
  const script = [
    "local dropped = 0",
    "for db = 0, tonumber(ARGV[2]) - 1 do",
    "redis.call('SELECT', db)",
    "local index = 'ds:session:sub:' .. ARGV[1]",
    "for _, sid in ipairs(redis.call('SMEMBERS', index)) do",
    "dropped = dropped + redis.call('DEL', 'ds:session:' .. sid)",
    "end",
    "redis.call('DEL', index)",
    "end",
    "return dropped",
  ].join(" ");
  return ["EVAL", script, "0", subject, String(REDIS_DATABASES)];
}

function sameSubjects(fileText, subjects) {
  let stored;
  try {
    stored = parseGoldenSubjectsEnv(fileText);
  } catch {
    // Absent or incomplete: the last alignment is not proven, so run it.
    return false;
  }
  return Object.entries(stored).every(([name, value]) => subjects[name] === value);
}

/**
 * Effects: `readFile()` (the subjects file, "" when absent), `writeFile(text)`,
 * `query(database, statement)` → stdout, `redis(args)`.
 *
 * One database that fails does not keep the others stale: all are tried, then the run
 * fails naming it, with the file not written.
 */
export async function alignGoldenSubjects({
  subjects,
  readFile,
  writeFile,
  query,
  redis,
  log = () => {},
}) {
  if (sameSubjects(await readFile(), subjects)) return { aligned: false };

  const listDatabases = async () =>
    (await query("postgres", LIST_DATABASES_STATEMENT))
      .split(/\r?\n/)
      .map((name) => name.trim())
      .filter((name) => SUBJECT_DATABASE_RE.test(name));

  const failed = [];
  for (const database of await listDatabases()) {
    try {
      const stale = (await query(database, staleSubjectsStatement(subjects)))
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      if (!stale.length) continue;
      // Before the update: once the row has moved, nothing names the old subject.
      for (const subject of stale) await redis(dropSessionsArgs(subject));
      await query(database, moveSubjectsStatement(subjects));
      log(`  ↳ ${database}: ${stale.length} golden subject(s) moved to the current IdP accounts`);
    } catch (err) {
      failed.push({ database, message: err?.message ?? String(err) });
    }
  }
  if (failed.length) {
    // A preview taken down meanwhile has no database left to align.
    const present = new Set(await listDatabases());
    const real = failed.filter(({ database }) => present.has(database));
    if (real.length) {
      throw new IdpError(
        `the golden subjects are not aligned in ${real
          .map(({ database, message }) => `${database} (${message})`)
          .join(", ")} — the next converge of any slot finishes it`,
      );
    }
  }
  await writeFile(renderGoldenSubjectsEnv(subjects));
  return { aligned: true };
}
