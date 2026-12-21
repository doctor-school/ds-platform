#!/usr/bin/env python3
# restore-zitadel.py — the state of the `zitadel` database at a past moment, restored
# into a NEW database `zitadel_r<N>` of the same cluster on ds-data-prod (Issue #4932;
# tech spec apps/docs/content/specs/tech/2026-10-16-release-pipeline-off-workstation-en.md
# §5 «Data-prod verbs.» → `zitadel-restore`; runbook infra/deploy/RECOVERY.md §3.8).
#
# The restore is the throw-away one of rehearse-migration.py, whose helpers this file
# loads from beside itself, with a time target added. Installed root-owned as
# /usr/local/lib/ds-platform/restore-zitadel.py (ds-deploy-entrypoint DATA_INSTALL).
# It never writes to `ds_prod`, `zitadel` or any database that already exists.
#
#   start <sha> <N> <target>      checks everything that can refuse, records the plan;
#                                 the entrypoint then starts the durable ds-release unit
#                                 ds-prod-<sha12>-zitadel-restore, which a release refuses
#                                 to run beside. One JSON answer: `ready` (start the
#                                 unit), or `running` / `succeeded` for the same request
#                                 again (attach)
#   run <sha>                     the unit's body: restore, check, dump, load, compare
#   status <sha>                  the report: running, succeeded, failed or absent; `open`
#                                 while the ended run still holds the ds-release record,
#                                 which refuses the release of another SHA until `finish`
#   abort <sha>                   the unit was not started: closes the plan as failed
#   drop <sha> <N>                removes a database `run` created: on the pattern, with
#                                 its mark, with no connection. That Zitadel does not use
#                                 it is checked on ds-api-prod (zitadel_relay)
#
# <N> names the database zitadel_r<N>; <target> is UTC, `20261221t081759510000z` (the
# microseconds last): the words the entrypoint's request grammar admits. Answers hold
# states, fixed reasons and yes/no checks, never a count or a row: they end in a public
# workflow log.
# Exit codes: 0 the answer · 1 one fixed reason of REASONS on stdout · 2 a bad argument.
import contextlib
import datetime
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import time

try:
    import fcntl
except ImportError:  # the tests on a Windows workstation
    fcntl = None

HERE = os.path.dirname(os.path.realpath(__file__))
_spec = importlib.util.spec_from_file_location("rehearse_migration", os.path.join(HERE, "rehearse-migration.py"))
rm = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rm)
Stop, docker, run, tool, ROOT = rm.Stop, rm.docker, rm.run, rm.tool, rm.ROOT

STATE_DIR = ROOT + "/var/lib/ds-platform/zitadel-restore"
SCRATCH = STATE_DIR + "/scratch"
REPORT = STATE_DIR + "/report.json"
LOCK = ROOT + "/run/ds-platform/ds-rehearsal.lock"
COPY = "ds-zitadel-restore-copy"
RESTORE = "ds-zitadel-restore-pgbackrest"
SOURCE = "zitadel"
MARK = "ds-zitadel-restore"
STEP = "zitadel-restore"

NUMBER_RE = re.compile(r"[1-9][0-9]{0,3}")
TARGET_RE = re.compile(r"(20[0-9]{6}t[0-9]{6})([0-9]{6})z")
# The setup steps only a Zitadel newer than 4.17.3 has run: a copy that holds one was
# taken after the upgrade began. Both are needed, 82 runs before 79 (#4898).
NEWER_SETUP = ("79_backfill", "82_current_states_in_tx_order")

UNFINISHED = "the restore did not finish"
REASONS = (
    "a release step is running",
    "a rehearsal is running",
    "a restore is running",
    "an attempt of another step is open",
    "the database exists already",
    "the database does not exist",
    "the database was not made by this verb",
    "the database has connections",
    "the target is in the future",
    "the target is older than the oldest backup",
    "insufficient headroom (disk)",
    "insufficient headroom (memory)",
    "archive check failed",
    "the restore failed",
    "the copy did not start",
    "copy exited before promotion",
    "copy did not promote in time",
    "copy did not stop at the target",
    "copy holds events after the target",
    "copy holds a newer Zitadel setup",
    "copy holds no Zitadel events",
    "the dump failed",
    "the database could not be created",
    "the load failed",
    "the loaded database differs from the copy",
    "the CONNECT restriction is missing",
    "the database could not be removed",
    "the read timed out",
    "the read failed",
    UNFINISHED,
)


# --- pure functions ------------------------------------------------------------------

def database_name(number):
    if not NUMBER_RE.fullmatch(number):
        raise Stop(2, "bad database number (want 1 to 9999)")
    return SOURCE + "_r" + number


def parse_target(text):
    """`20261221t081759510000z` -> (PostgreSQL's form, epoch seconds)."""
    m = TARGET_RE.fullmatch(text)
    try:
        at = datetime.datetime.strptime(m.group(1), "%Y%m%dt%H%M%S")
    except (AttributeError, ValueError):
        raise Stop(2, "bad target (want 20261221t081759510000z)")
    epoch = at.replace(tzinfo=datetime.timezone.utc).timestamp() + int(m.group(2)) / 1e6
    return "%s.%s+00" % (at.strftime("%Y-%m-%d %H:%M:%S"), m.group(2)), epoch


def backups(info):
    """(the oldest backup's stop time, the largest backup's size) of `pgbackrest info`."""
    try:
        all_ = next(s for s in info if s.get("name") == "ds")["backup"]
        return min(int(b["timestamp"]["stop"]) for b in all_), max(int(b["info"]["size"]) for b in all_)
    except (StopIteration, KeyError, TypeError, ValueError):
        raise Stop(1, "the read failed")


def target_reason(epoch, now, oldest):
    if epoch >= now:
        return "the target is in the future"
    if epoch <= oldest:
        return "the target is older than the oldest backup"
    return None


def disk_required(cluster, zitadel):
    """The copy as the rehearsal counts it, plus the dump, the new database and the WAL
    its load writes, each at most the size of `zitadel`."""
    return rm.headroom_required(cluster) + 3 * zitadel


def copy_reason(state, log):
    """Why the promoted copy is not the state before the target, or None."""
    if not re.search(r"recovery stopping (before|after) (commit|abort) of transaction", log):
        return "copy did not stop at the target"
    if state["recovery"] is not False or not state["events"]:
        return "copy holds no Zitadel events"
    if state["late"]:
        return "copy holds events after the target"
    if state["newerSetup"]:
        return "copy holds a newer Zitadel setup"
    return None


def state_sql(target):
    """What is compared between the copy and the loaded database. `target` has passed
    parse_target. The LIKE on the payload is the check of the #4898 recovery rehearsal."""
    newer = " OR ".join("payload::text LIKE '%" + s + "%'" for s in NEWER_SETUP)
    return (
        "SELECT json_build_object('recovery', pg_is_in_recovery(), 'events', count(*),"
        " 'newest', max(created_at)::text,"
        " 'late', count(*) FILTER (WHERE created_at >= '" + target + "'),"
        " 'newerSetup', count(*) FILTER (WHERE " + newer + "),"
        " 'relations', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace"
        " WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'))"
        " FROM eventstore.events2;\n"
    )


def same_state(copy, loaded):
    return all(copy[k] == loaded[k] for k in ("events", "newest", "relations"))


# --- the box -------------------------------------------------------------------------

LIVE = tool("docker") + ["compose", "exec", "-T", "-e", "PGCLIENTENCODING=UTF8", "postgres"]
# The load builds its indexes in backends of the live server, whose setting would give each
# 512 MB beside the traffic of the api.
LIVE_LOAD = tool("docker") + ["compose", "exec", "-T", "-e", "PGOPTIONS=-c maintenance_work_mem=64MB"
                              " -c max_parallel_maintenance_workers=0", "postgres"]
IN_COPY = tool("docker") + ["exec", "-i", "-e", "PGCLIENTENCODING=UTF8", COPY]


def psql(prefix, database, sql, *, timeout=60, reason="the read failed"):
    done = run(prefix + ["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "ds", "-d", database, "-f", "-"],
               stdin=sql.encode("utf-8"), timeout=timeout, cwd=rm.COMPOSE)
    if done.returncode != 0:
        raise Stop(1, reason)
    return done.stdout.decode("utf-8", "replace").strip()


def psql_json(prefix, database, sql, *, timeout=60):
    try:
        return json.loads(psql(prefix, database, sql, timeout=timeout))
    except ValueError:
        raise Stop(1, "the read failed")


@contextlib.contextmanager
def exclusive():
    """The rehearsal's own lock, held for the whole run: a rehearsal cannot start
    meanwhile, and one that already runs (its unit holds no lock) is seen as a unit."""
    os.makedirs(os.path.dirname(LOCK), mode=0o755, exist_ok=True)
    with open(LOCK, "a") as f:
        if fcntl:
            try:
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                raise Stop(1, "a rehearsal is running")
        if rm.other_unit_active("0" * 40):
            raise Stop(1, "a rehearsal is running")
        yield


def no_release_step():
    if run(tool(ROOT + "/usr/local/bin/ds-release") + ["check", "prod"], timeout=30).returncode != 0:
        raise Stop(1, "a release step is running")


def unit_running(sha):
    done = run(tool("systemctl") + ["show", "-p", "ActiveState", "-p", "SubState", "--value",
                                    "ds-prod-%s-%s.service" % (sha[:12], STEP)], timeout=30)
    # A finished ds-release unit stays `active` / `exited`.
    words = done.stdout.decode("utf-8", "replace").split()
    return bool(words) and (words[0] in ("activating", "deactivating") or words == ["active", "running"])


def open_steps(sha):
    """The step names of the SHA's open ds-release attempt, the newest last; none when it
    has no open one. A step joins the attempt that is open, whoever opened it."""
    done = run(tool(ROOT + "/usr/local/bin/ds-release") + ["status", "prod", sha], timeout=30)
    try:
        record = json.loads(done.stdout.decode("utf-8"))["release"]
        return [s["name"] for s in record["steps"]] if record and record["state"] == "running" else []
    except (KeyError, TypeError, ValueError):
        raise Stop(1, "the read failed")


def attempt_open(sha):
    """Whether the open attempt is still this verb's: `finish` closes that one only,
    never the record of a release or a redeploy of the same SHA."""
    return open_steps(sha)[-1:] == [STEP]


def read_report():
    try:
        with open(REPORT, encoding="utf-8") as f:
            value = json.load(f)
        return value if isinstance(value, dict) else None
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        raise Stop(1, "the read failed")


def write_report(value):
    os.makedirs(STATE_DIR, mode=0o700, exist_ok=True)
    fd = os.open(REPORT + ".next", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(json.dumps(value, separators=(",", ":")) + "\n")
    os.replace(REPORT + ".next", REPORT)


def answer(value):
    keys = ("sha", "database", "target", "state", "reason", "step", "checks", "restoreExit", "copyExit", "open")
    sys.stdout.write(json.dumps({k: value[k] for k in keys if value.get(k) is not None},
                                separators=(",", ":")) + "\n")


def remove_leftovers():
    for name in (COPY, RESTORE):
        with contextlib.suppress(Stop):
            docker("rm", "-f", "-v", name, timeout=60)
    shutil.rmtree(SCRATCH, ignore_errors=True)


def database_mark(name):
    """None when `name` does not exist, else its comment ('' without one)."""
    found = psql_json(LIVE, "postgres", "SELECT json_build_array(coalesce((SELECT 'x' ||"
                      " coalesce(shobj_description(oid, 'pg_database'), '') FROM pg_database WHERE datname = '"
                      + name + "'), ''));\n")[0]
    return found[1:] if found else None


def cmd_start(sha, number, stamp):
    name = database_name(number)
    target, epoch = parse_target(stamp)
    last = read_report()
    if last and last["state"] == "running" and unit_running(last["sha"]):
        if (last["sha"], last["database"], last["target"]) != (sha, name, target):
            raise Stop(1, "a restore is running")
        return answer(last)
    if last and last["state"] == "succeeded" and (last["sha"], last["database"], last["target"]) == (sha, name, target):
        return answer(last)
    no_release_step()
    # Its failed step would refuse this restore's `finish … succeeded` for good.
    if set(open_steps(sha)) - {STEP}:
        raise Stop(1, "an attempt of another step is open")
    with exclusive():
        remove_leftovers()
        if database_mark(name) is not None:
            raise Stop(1, "the database exists already")
        done = run(rm.SIDECAR + ["info", "--output=json"], timeout=60, cwd=rm.COMPOSE)
        if done.returncode != 0:
            raise Stop(1, "the read failed")
        try:
            oldest, cluster = backups(json.loads(done.stdout.decode("utf-8")))
        except ValueError:
            raise Stop(1, "the read failed")
        size = psql_json(LIVE, "postgres", "SELECT pg_database_size('" + SOURCE + "');\n")
        os.makedirs(rm.REHEARSAL_DIR, mode=0o700, exist_ok=True)  # what free_bytes measures
        reason = target_reason(epoch, time.time(), oldest)
        if not reason and rm.free_bytes() < disk_required(cluster, size):
            reason = "insufficient headroom (disk)"
        if not reason and rm.mem_available() < rm.GIB:
            reason = "insufficient headroom (memory)"
        if reason:
            raise Stop(1, reason)
        write_report({"sha": sha, "database": name, "target": target, "state": "running"})
    return answer({"sha": sha, "database": name, "target": target, "state": "ready"})


def restore_copy(plan, facts):
    with open(rm.STATE_FILE, encoding="utf-8") as f:
        images = json.load(f)["images"]
    # A time target is reached only when a commit after it is replayed; without one
    # PostgreSQL ends recovery with an error. On a quiet cluster this empty transaction
    # is that commit. The check then archives the segment that holds it.
    psql(LIVE, "postgres", "SELECT pg_current_xact_id();\n")
    done = run(rm.sidecar(1) + ["check"], timeout=rm.CHECK_TIMEOUT[1], cwd=rm.COMPOSE)
    if done.returncode != 0:
        raise Stop(1, "archive check failed")
    pgdata = SCRATCH + "/pgdata"
    os.makedirs(pgdata, mode=0o700)
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        os.chown(pgdata, 999, 999)  # postgres in both images
    mounts = ["--env-file", rm.repo_env(SCRATCH), "-v", rm.PGBACKREST_CONF + ":/etc/pgbackrest/pgbackrest.conf:ro",
              "-v", pgdata + ":/var/lib/postgresql/data"]
    facts["step"] = "restore"
    done = docker("run", "--rm", "--name", RESTORE, *rm.CAPS, *mounts, "--user", "postgres",
                  "--entrypoint", "pgbackrest", images["pgbackrest"], "--stanza=ds", "--log-level-file=off",
                  "--type=time", "--target=" + plan["target"], "--target-action=promote",
                  "--archive-mode=off", "restore", timeout=600)
    facts["restoreExit"] = done.returncode
    if done.returncode != 0:
        raise Stop(1, "the restore failed")
    facts["step"] = "recover"
    # The settings of the rehearsal's copy (rehearse-migration.py cmd_run says why).
    done = docker("run", "-d", "--name", COPY, *rm.CAPS, *mounts, images["postgres"], "postgres",
                  "-c", "listen_addresses=", "-c", "archive_mode=off", "-c", "hot_standby=off",
                  "-c", "shared_buffers=128MB", "-c", "max_connections=10", timeout=60)
    if done.returncode != 0:
        raise Stop(1, "the copy did not start")
    deadline = time.monotonic() + 600
    while time.monotonic() < deadline:
        done = run(IN_COPY + ["psql", "-X", "-qAt", "-U", "ds", "-d", SOURCE, "-c", "SELECT pg_is_in_recovery()"],
                   timeout=30)
        if done.returncode == 0 and done.stdout.decode("utf-8", "replace").strip() == "f":
            break
        state = docker("inspect", "-f", "{{.State.Running}} {{.State.ExitCode}}", COPY, timeout=30)
        words = state.stdout.decode("utf-8", "replace").split()
        if words[:1] != ["true"]:
            facts["copyExit"] = int(words[1]) if len(words) == 2 and words[1].isdigit() else None
            raise Stop(1, "copy exited before promotion")
        time.sleep(1)
    else:
        raise Stop(1, "copy did not promote in time")
    facts["step"] = "check the copy"
    logs = docker("logs", COPY, timeout=60)
    copy = psql_json(IN_COPY, SOURCE, state_sql(plan["target"]), timeout=300)
    reason = copy_reason(copy, (logs.stdout + logs.stderr).decode("utf-8", "replace"))
    if reason:
        raise Stop(1, reason)
    return copy


def pipe(argv, *, reason, timeout, stdin=None, stdout=None):
    """A dump or a load through a file, never through this process's memory."""
    try:
        done = subprocess.run(argv, stdin=stdin or subprocess.DEVNULL, stdout=stdout or subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, timeout=timeout, cwd=rm.COMPOSE)
    except (OSError, subprocess.TimeoutExpired):
        raise Stop(1, reason)
    if done.returncode != 0:
        raise Stop(1, reason)


def load(plan, copy, dump, facts):
    name = plan["database"]
    facts["step"] = "create the database"
    # CREATE DATABASE itself refuses a name that exists; only past it is the database
    # this run's own to remove.
    psql(LIVE, "postgres", "CREATE DATABASE " + name + " TEMPLATE template0;\n", timeout=120,
         reason="the database could not be created")
    facts["created"] = True
    # What pg-boundary/agent-ro-boundary.sql gives `zitadel`, before any row arrives.
    psql(LIVE, "postgres", "COMMENT ON DATABASE %s IS '%s %s %s';\n" % (name, MARK, plan["sha"][:12], plan["target"])
         + "REVOKE CONNECT ON DATABASE " + name + " FROM PUBLIC;\nGRANT CONNECT ON DATABASE " + name + " TO ds;\n")
    facts["step"] = "load"
    with open(dump, "rb") as f:
        pipe(LIVE_LOAD + ["pg_restore", "-U", "ds", "--exit-on-error", "-d", name],
             stdin=f, reason="the load failed", timeout=1800)
    psql(LIVE, name, "ANALYZE;\n", timeout=600, reason="the load failed")
    facts["step"] = "compare"
    if not same_state(copy, psql_json(LIVE, name, state_sql(plan["target"]), timeout=300)):
        raise Stop(1, "the loaded database differs from the copy")
    public = psql_json(LIVE, "postgres", "SELECT count(*) FROM pg_database d, aclexplode(coalesce(d.datacl,"
                       " acldefault('d', d.datdba))) a WHERE d.datname = '" + name
                       + "' AND a.grantee = 0 AND a.privilege_type = 'CONNECT';\n")
    if public != 0:
        raise Stop(1, "the CONNECT restriction is missing")


def cmd_run(sha):
    plan = read_report()
    if not plan or plan["sha"] != sha or plan["state"] != "running":
        raise Stop(2, "no planned restore of this SHA")
    facts = {"step": "archive check"}
    result = {"state": "failed", "reason": UNFINISHED}
    try:
        with exclusive():
            remove_leftovers()
            os.makedirs(SCRATCH, mode=0o700)
            copy = restore_copy(plan, facts)
            facts["step"] = "dump"
            dump = SCRATCH + "/zitadel.dump"
            with os.fdopen(os.open(dump, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
                pipe(tool("docker") + ["exec", COPY, "pg_dump", "-U", "ds", "-Fc", SOURCE],
                     stdout=f, reason="the dump failed", timeout=900)
            docker("rm", "-f", "-v", COPY, timeout=60)  # its memory and disk are not needed any more
            shutil.rmtree(SCRATCH + "/pgdata", ignore_errors=True)
            load(plan, copy, dump, facts)
            result = {"state": "succeeded", "checks": {
                "recoveryEnded": True, "targetReached": True, "olderSetupOnly": True,
                "eventsEqual": True, "connectRestricted": True}}
            facts = {}
    except Stop as e:
        result["reason"] = e.reason if e.reason in REASONS else "the read failed"
    except (OSError, KeyError, ValueError):
        result["reason"] = "the read failed"
    finally:
        remove_leftovers()
        if result["state"] == "failed" and facts.pop("created", False):
            try:
                psql(LIVE, "postgres", "DROP DATABASE " + plan["database"] + ";\n", timeout=120)
            except Stop:
                facts["step"] = "remove the unfinished database (zitadel-drop does it)"
        write_report({**{k: plan[k] for k in ("sha", "database", "target")}, **facts, **result})
    print("%s: %s %s" % (MARK, result["state"], result.get("reason", "")), flush=True)
    return 0 if result["state"] == "succeeded" else 1


def cmd_status(sha):
    last = read_report()
    if not last or last["sha"] != sha:  # its database was dropped, or there was none
        last = {"sha": sha, "state": "absent"}
    if last["state"] == "running" and not unit_running(sha):
        last = read_report()  # it may have ended between the two reads
        if last["state"] == "running":
            last = close_plan(sha)
    return answer(last if last["state"] == "running" else {**last, "open": attempt_open(sha)})


def close_plan(sha):
    """The plan's unit is not there (never started, killed, a reboot): its containers
    and files go; a database it left keeps its mark, for `drop`."""
    last = read_report()
    if last and last["sha"] == sha and last["state"] == "running" and not unit_running(sha):
        remove_leftovers()
        last = {**{k: last[k] for k in ("sha", "database", "target")}, "state": "failed", "reason": UNFINISHED}
        write_report(last)
    return last


def cmd_abort(sha):
    return answer(close_plan(sha) or {"sha": sha, "state": "absent"})


def cmd_drop(sha, number):
    name = database_name(number)
    no_release_step()
    with exclusive():
        mark = database_mark(name)
        if mark is None:
            raise Stop(1, "the database does not exist")
        if not mark.startswith(MARK + " "):
            raise Stop(1, "the database was not made by this verb")
        if psql_json(LIVE, "postgres", "SELECT count(*) FROM pg_stat_activity WHERE datname = '" + name + "';\n") != 0:
            raise Stop(1, "the database has connections")
        # No FORCE: a connection opened since the count makes PostgreSQL refuse.
        psql(LIVE, "postgres", "DROP DATABASE " + name + ";\n", timeout=120, reason="the database could not be removed")
        last = read_report()
        if last and last["database"] == name:
            os.unlink(REPORT)
    return answer({"sha": sha, "database": name, "state": "removed"})


def main(argv):
    commands = {"start": (cmd_start, 4), "run": (cmd_run, 2), "status": (cmd_status, 2),
                "abort": (cmd_abort, 2), "drop": (cmd_drop, 3)}
    try:
        command, length = commands.get(argv[0] if argv else "", (None, 0))
        if not command or len(argv) != length or not rm.SHA_RE.fullmatch(argv[1]):
            raise Stop(2, "usage: restore-zitadel.py start <sha> <N> <target> | run | status | abort <sha> | drop <sha> <N>")
        return command(*argv[1:]) or 0
    except Stop as e:
        sys.stdout.write((e.reason if e.code == 2 or e.reason in REASONS else "the read failed") + "\n")
        return e.code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
