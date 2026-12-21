/**
 * Carries the golden accounts' current IdP subjects to everything on the box that
 * stores them (#4914): `ds_golden`, every slot database, the sessions, and last the
 * tool-owned subjects file.
 *
 * A golden account that is deleted and created again keeps its username and password
 * but gets a new Zitadel id. `users.id` stays, so the seeded data stays attached; only
 * `users.zitadel_sub` moves.
 *
 * The databases themselves say whether anything is left to do: every converge of any slot
 * asks each of them, twice. The subjects file is only an output. A converge of an older
 * branch writes it too and aligns nothing, so it proves nothing.
 */
import {
  GOLDEN_IDP_ACCOUNTS,
  GOLDEN_SUBJECT_ENV_VARS,
  IdpError,
  renderGoldenSubjectsEnv,
} from "./idp.mjs";

/** `ds_golden` and the slot databases; never `ds_golden_prev` / `_next`, `ds_stage` or `zitadel`. */
const SUBJECT_DATABASE_RE = /^ds_(golden|main|pr_[1-9]\d*)$/;

/** Every slot's index and `main`'s 0: a removed subject is dead in all of them. */
const REDIS_DATABASES = 16;

export const LIST_DATABASES_STATEMENT = "SELECT datname FROM pg_database ORDER BY datname";

/** `ds_golden` is older than its slots: the table arrives there only with a slot's migrate. */
export const SIGN_IN_RECORDS_STATEMENT =
  "SELECT to_regclass('public.sign_in_host_records') IS NOT NULL";

const LIVE_ACCOUNTS = GOLDEN_IDP_ACCOUNTS.filter((account) => account.idpAccountExpected);

function wantedValues(subjects) {
  // An account the IdP does not confirm right now has no subject to move to.
  const known = LIVE_ACCOUNTS.filter(({ subjectEnvVar }) => subjects?.[subjectEnvVar] !== undefined);
  if (!known.length) throw new IdpError("the IdP confirms none of the golden accounts");
  const rows = known.map(({ username, subjectEnvVar }) => {
    const subject = subjects[subjectEnvVar];
    if (!/^[A-Za-z0-9_-]+$/.test(subject)) {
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
export function moveSubjectsStatement(subjects, { signInRecords }) {
  const wanted = wantedValues(subjects);
  return [
    signInRecords &&
      `DELETE FROM sign_in_host_records r USING users u, ${wanted} WHERE ${MATCH} AND r.subject = u.zitadel_sub`,
    `UPDATE users u SET zitadel_sub = wanted.sub, deactivated_at = NULL, updated_at = now() FROM ${wanted} WHERE ${MATCH}`,
  ]
    .filter(Boolean)
    .join("; ");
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

const lines = (text) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * Effects: `readSubjects()` → the subjects the IdP confirms now (`readCurrentSubjects`),
 * `readFile()` (the subjects file, "" when absent), `writeFile(text)`,
 * `query(database, statement)` → stdout, `redis(args)`.
 *
 * One database that fails does not keep the others stale: all are tried, the failed ones
 * once more (a parallel clone ends the sessions on its template), then the run fails
 * naming what is left. Returns the names of the databases that were moved.
 */
export async function alignGoldenSubjects({
  readSubjects,
  readFile,
  writeFile,
  query,
  redis,
  log = () => {},
}) {
  let subjects = await readSubjects();
  const staleIn = async (database) => lines(await query(database, staleSubjectsStatement(subjects)));

  const moved = [];
  const align = async (database) => {
    if (!(await staleIn(database)).length) return;
    // Asked again right before the move: this run may be the late one, and a database
    // that is already current must never go back to a removed subject.
    subjects = await readSubjects();
    const stale = await staleIn(database);
    if (!stale.length) return;
    // Before the update: once the row has moved, nothing names the old subject.
    for (const subject of stale) await redis(dropSessionsArgs(subject));
    const signInRecords = (await query(database, SIGN_IN_RECORDS_STATEMENT)).trim() === "t";
    await query(database, moveSubjectsStatement(subjects, { signInRecords }));
    moved.push(database);
    log(`  ↳ ${database}: ${stale.length} golden subject(s) moved to the current IdP accounts`);
  };

  let failed = [];
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    // Listed each time: a preview taken down meanwhile has no database left to align.
    const databases = lines(await query("postgres", LIST_DATABASES_STATEMENT))
      .filter((name) => SUBJECT_DATABASE_RE.test(name))
      .filter((name) => attempt === 1 || failed.some(({ database }) => database === name));
    failed = [];
    for (const database of databases) {
      try {
        await align(database);
      } catch (err) {
        failed.push({ database, message: err?.message ?? String(err) });
      }
    }
    if (!failed.length) break;
  }
  if (failed.length) {
    throw new IdpError(
      `the golden subjects are not aligned in ${failed
        .map(({ database, message }) => `${database} (${message})`)
        .join(", ")} — the next converge of any slot finishes it`,
    );
  }

  const unconfirmed = GOLDEN_SUBJECT_ENV_VARS.filter((name) => !subjects[name]);
  if (unconfirmed.length) {
    log(`  ⚠ not at the IdP right now, left to the converge replacing it: ${unconfirmed.join(", ")}`);
    return { moved };
  }
  const text = renderGoldenSubjectsEnv(subjects);
  if ((await readFile()).trim() !== text.trim()) await writeFile(text);
  return { moved };
}
