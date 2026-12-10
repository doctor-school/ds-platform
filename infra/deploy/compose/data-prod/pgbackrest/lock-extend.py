#!/usr/bin/python3 -I
"""DS Platform data-prod — daily Object Lock extension of the offsite buckets (#4281).

The offsite buckets (repo2 IDrive e2 GOVERNANCE, repo3 Onidel COMPLIANCE, both 30 d)
set their default retention once, at upload. pgBackRest needs a backup's objects for
longer — time retention (retention-full, 35 d) keeps the oldest needed weekly full up
to retention-full + the full interval — and anyone holding the bucket key (provider
keys cannot be narrowed to forbid version deletes) can delete an unlocked version.
Once a day, therefore, every version that must survive gets RetainUntilDate = now +
LOCK_DAYS in the bucket's own mode once it has under REFRESH_BELOW_DAYS left: both
modes allow extending, neither allows shortening, and this never shortens. After a
run every such version keeps >= 25 days; the acceptance floor is 20.

Versions that must survive: every current version, and every noncurrent one younger
than KEEP_DAYS = retention-full + FULL_INTERVAL_DAYS + KEEP_MARGIN_DAYS (44 d),
whatever sits on top of it (a newer version, a delete marker) — a marker or overwrite
must not turn a still-needed version deletable. Older noncurrent versions lapse
(pgBackRest's own expire; the 35-day noncurrent lifecycle reaps them).

Anomalies (counted per key, metric, exit 1): a delete marker or a newer version on
top of a version younger than retention-full. pgBackRest's expire removes only
backups and WAL past retention, so it never trips this. Exempt (still kept locked):
what it rewrites in place (REWRITTEN_IN_PLACE: its info files and the in-progress
manifest copy), the recovery bundle's `latest.json` pointer, BBM's key-onboarding
self-test objects at the bucket root (SELFTEST_PREFIXES, #4586), and its clean-up
of a backup that never completed — a resumed or aborted backup's files, and
expire's removal of a set missing from backup.info (pgBackRest 2.60 command/backup
resume, command/expire): a file inside `backup/<stanza>/<label>/` whose set had no
completed `backup.manifest` (written only when a backup ends) before the marker or
newer version covered it.

The algorithm mirrors BBM's lock-refresh.py (sidorovanthon/bbm
infra/backup-offsite/lock-refresh.py + offsite_s3.py), copied, not imported: the
two repos ship separately.

Counted failures (exit 1, never a silent skip): a version without a VersionId
(versioning off), a version locked in a mode other than the bucket's (a manual
case), a refused HEAD or PUT, an unreachable repo.

A repo is processed only while the env holds all four of its names — the rule
pgbackrest-offsite.sh turns it on by — and is reached at the endpoint, bucket,
region and URI style its pgBackRest uses (data.env + pgbackrest.conf `#repoN:`;
repo2's endpoint name is the repo2-tunnel's alias, #4287). Run by cron as root,
which reads the env entrypoint.sh froze (0600).

    lock-extend.py [--repo N] [--dry-run] [--textfile-dir DIR]

Each run prints one `lock-extend: repo=N …` line per repo (summary_line), which
cron-log.sh sends to the container log: the job's freshness and health signal (#3671).
--textfile-dir also writes them as node-exporter textfile gauges (BBM's names;
labels service, host, dest, repo): backup_offsite_lock_refresh_{success,
timestamp_seconds,extended_objects,failed_objects,min_remaining_days,
young_delete_markers,young_overwrites}; the sidecar has no textfile dir mounted
today, so cron does not pass it. No value from the env is ever printed.
"""
import argparse
import datetime as dt
import os
import re
import sys
import tempfile
import time

LOCK_DAYS = 30
REFRESH_BELOW_DAYS = 25
# The offsite full's interval: weekly (crontab `backup.sh full offsite`, Sunday).
FULL_INTERVAL_DAYS = 7
# The expire may run a day after the full it keeps; 2 covers it with a day to spare.
KEEP_MARGIN_DAYS = 2
# Keys pgBackRest overwrites in normal operation: the info files and their copies on
# every backup/expire/archive-push of a new timeline, and the manifest copy a backup
# saves as it goes (manifest-save-threshold); by basename under the repo path.
REWRITTEN_IN_PLACE = frozenset({"backup.info", "backup.info.copy", "archive.info",
                                "archive.info.copy", "backup.manifest.copy"})
# ds-recovery's weekly copy (RECOVERY.md §2) rewrites only this pointer.
RECOVERY_POINTER = re.compile(r"^recovery-bundle/[^/]+/latest\.json$")
# BBM's key onboarding (sidorovanthon/bbm infra/backup-offsite/{idrive,onidel}/
# onboard.py) writes and deletes these at the bucket root to prove a key's rights;
# BBM's bucket-audit.py skips the same prefixes. Root only: nested lookalikes count.
SELFTEST_PREFIXES = ("onboard-selftest-", "policy-selftest-")
# A backup set's directory, `backup/<stanza>/<label>/` under the repo path: a full
# label, or a full label + `_` + a diff/incr label.
BACKUP_SET = re.compile(r"^backup/[^/]+/\d{8}-\d{6}F(?:_\d{8}-\d{6}[DI])?/")
# repo -> (dest label, the bucket's Object Lock mode; README «offsite repos»).
REPOS = {2: ("idrive", "GOVERNANCE"), 3: ("onidel", "COMPLIANCE")}
ENV_NAMES = ("S3_KEY", "S3_KEY_SECRET", "S3_ENDPOINT", "CIPHER_PASS")
SERVICE, HOST = "ds-pgbackrest", "data-prod"
GONE = ("404", "NoSuchKey", "NoSuchVersion")


class ConfigError(Exception):
    """A setup fault this script names itself; its message carries no env value."""


def read_env(path):
    """The `env` lines entrypoint.sh froze: NAME=value, unquoted, value may hold '='."""
    env = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            if "=" in line and not line.startswith("#"):
                k, v = line.split("=", 1)
                env[k] = v
    return env


def enabled_repos(env):
    return [n for n in REPOS if all(env.get(f"PGBACKREST_REPO{n}_{v}") for v in ENV_NAMES)]


def repo_policy(conf_path, n):
    """bucket / region / uri_style / repo_path / retention_full from `#repoN:` lines."""
    opts = {}
    prefix = f"#repo{n}: repo{n}-"
    with open(conf_path, encoding="utf-8") as f:
        for line in f:
            if line.startswith(prefix) and "=" in line:
                k, v = line[len(prefix):].strip().split("=", 1)
                opts[k] = v
    try:
        policy = {"bucket": opts["s3-bucket"], "region": opts["s3-region"],
                  "uri_style": opts.get("s3-uri-style", "host"),
                  "repo_path": opts["path"].strip("/") + "/"}
        if opts.get("retention-full-type") != "time":
            raise ConfigError(f"{conf_path}: #repo{n}: retention-full-type is not time")
        policy["retention_full"] = int(opts["retention-full"])
        return policy
    except KeyError as e:
        raise ConfigError(f"{conf_path} has no #repo{n}: repo{n}-{e.args[0]}") from None
    except ValueError:
        raise ConfigError(f"{conf_path}: #repo{n}: retention-full is not a day count") from None


def code(e):
    """The S3 error code, else the exception's class name — never its text."""
    resp = getattr(e, "response", None)
    if isinstance(resp, dict):
        err = resp.get("Error", {})
        return err.get("Code") or str(resp.get("ResponseMetadata", {}).get("HTTPStatusCode"))
    return type(e).__name__


def make_client(env, n, policy):
    import boto3
    from botocore.config import Config

    base = dict(signature_version="s3v4", s3={"addressing_style": policy["uri_style"]},
                retries={"max_attempts": 5})
    try:
        # botocore >= 1.36 sends CRC32 checksums that Ceph RGW refuses on retention
        # calls; bookworm's 1.29 has no such option and sends Content-MD5 already.
        cfg = Config(request_checksum_calculation="when_required",
                     response_checksum_validation="when_required", **base)
    except TypeError:
        cfg = Config(**base)
    return boto3.client(
        "s3",
        endpoint_url=f"https://{env[f'PGBACKREST_REPO{n}_S3_ENDPOINT']}",
        region_name=policy["region"],
        aws_access_key_id=env[f"PGBACKREST_REPO{n}_S3_KEY"],
        aws_secret_access_key=env[f"PGBACKREST_REPO{n}_S3_KEY_SECRET"],
        config=cfg,
    )


def bbm_selftest(key):
    return "/" not in key and key.startswith(SELFTEST_PREFIXES)


def rewritten_in_place(key, repo_path):
    if RECOVERY_POINTER.match(key):
        return True
    return key.startswith(repo_path) and key.rsplit("/", 1)[-1] in REWRITTEN_IN_PLACE


def versions_to_keep(c, bucket, now, retention_full, repo_path):
    """(versions to keep locked, keys with a young delete marker, keys young-overwritten).

    Every page. A noncurrent version without a LastModified counts as young — a
    missing date errs on the side of keeping the lock and naming the key.
    """
    versions, marked, stamps = [], set(), {}
    for page in c.get_paginator("list_object_versions").paginate(Bucket=bucket):
        versions += page.get("Versions", [])
        for d in page.get("DeleteMarkers", []):
            if d.get("IsLatest"):
                marked.add(d["Key"])
            stamps.setdefault(d["Key"], []).append(d.get("LastModified"))
    manifests = {}
    for v in versions:
        stamps.setdefault(v["Key"], []).append(v.get("LastModified"))
        label = backup_label(v["Key"], repo_path)
        if label and v["Key"] == f"{label}backup.manifest" and v.get("LastModified"):
            manifests.setdefault(label, []).append(v["LastModified"])
    keep_cut = now - dt.timedelta(days=retention_full + FULL_INTERVAL_DAYS + KEEP_MARGIN_DAYS)
    young_cut = now - dt.timedelta(days=retention_full)
    keep, deleted, overwritten = [], set(), set()
    for v in versions:
        if v.get("IsLatest"):
            keep.append(v)
            continue
        modified = v.get("LastModified")
        if modified and modified <= keep_cut:
            continue
        keep.append(v)
        if (modified and modified <= young_cut or rewritten_in_place(v["Key"], repo_path)
                or bbm_selftest(v["Key"])):
            continue
        label = backup_label(v["Key"], repo_path)
        if label and not completed_before(manifests.get(label, []),
                                          covered_at(stamps[v["Key"]], modified)):
            continue  # pgBackRest's own clean-up of a backup that never completed
        (deleted if v["Key"] in marked else overwritten).add(v["Key"])
    return keep, sorted(deleted), sorted(overwritten)


def backup_label(key, repo_path):
    """`<repo>/backup/<stanza>/<label>/` for a key inside a backup set, else None."""
    m = BACKUP_SET.match(key[len(repo_path):]) if key.startswith(repo_path) else None
    return f"{repo_path}{m.group(0)}" if m else None


def covered_at(stamps, modified):
    """When the version was covered: the next newer entry (version or marker) of its
    key; None when its own date or that entry's is unknown."""
    if not modified:
        return None
    later = [t for t in stamps if t and t > modified]
    return min(later) if later else None


def completed_before(manifest_stamps, at):
    """Whether the backup set had a completed backup.manifest (pgBackRest writes it
    only when the backup ends) before `at`. An unknown `at` counts any manifest."""
    return any(at is None or t < at for t in manifest_stamps)


def remaining_days(until, now):
    return (until - now).total_seconds() / 86400 if until else 0.0


def refresh(c, bucket, mode, dry_run, now, policy):
    """A dict of the run's counts, min_remaining_days and problems for one bucket."""
    threshold = now + dt.timedelta(days=REFRESH_BELOW_DAYS)
    new_until = now + dt.timedelta(days=LOCK_DAYS)
    days = policy["retention_full"]
    keep, deleted, overwritten = versions_to_keep(c, bucket, now, days, policy["repo_path"])
    extended = failed = 0
    min_left = None
    problems = [f"{k}: delete marker over a version younger than {days} days — not "
                "pgBackRest's expire; the version stays locked, find who deleted it"
                for k in deleted]
    problems += [f"{k}: overwritten while younger than {days} days — pgBackRest never "
                 "rewrites it; the old version stays locked, find who wrote it"
                 for k in overwritten]
    for v in keep:
        key, vid = v["Key"], v.get("VersionId")
        if not vid or vid == "null":
            failed += 1
            problems.append(f"{key}: no VersionId — versioning is off, nothing to lock")
            continue
        try:
            h = c.head_object(Bucket=bucket, Key=key, VersionId=vid)
        except Exception as e:  # noqa: BLE001 — every refusal is a counted failure
            if code(e) in GONE:
                continue  # replaced or expired between LIST and HEAD
            failed += 1
            problems.append(f"{key}: HEAD failed ({code(e)})")
            continue
        obj_mode, until = h.get("ObjectLockMode"), h.get("ObjectLockRetainUntilDate")
        if obj_mode and obj_mode != mode:
            failed += 1
            problems.append(f"{key}: retention {obj_mode}, bucket {mode} — left as is, a manual case")
            left = remaining_days(until, now)
        elif until and until >= threshold:
            left = remaining_days(until, now)
        elif dry_run:
            extended += 1
            left = LOCK_DAYS
        else:
            try:
                c.put_object_retention(Bucket=bucket, Key=key, VersionId=vid,
                                       Retention={"Mode": mode, "RetainUntilDate": new_until})
                extended += 1
                left = LOCK_DAYS
            except Exception as e:  # noqa: BLE001
                failed += 1
                problems.append(f"{key}: put_object_retention refused ({code(e)})")
                left = remaining_days(until, now)
        min_left = left if min_left is None else min(min_left, left)
    return {"versions": len(keep), "extended": extended, "failed": failed,
            "young_delete_markers": len(deleted), "young_overwrites": len(overwritten),
            "min_left": 0.0 if min_left is None else min_left, "problems": problems}


def metrics_file(n):
    return f"backup_offsite_lockrefresh_{SERVICE}_repo{n}.prom"


def write_metrics(textfile_dir, n, metrics):
    """Atomic .prom (tmp in the same dir + os.replace): the collector never reads half."""
    lab = f'service="{SERVICE}",host="{HOST}",dest="{REPOS[n][0]}",repo="repo{n}"'
    body = "".join(f"# TYPE {k} gauge\n{k}{{{lab}}} {val}\n" for k, val in metrics.items())
    os.makedirs(textfile_dir, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=textfile_dir, prefix=".lock-extend-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(body)
        os.chmod(tmp, 0o644)  # Alloy reads as its own user
        os.replace(tmp, os.path.join(textfile_dir, metrics_file(n)))
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


SUMMARY_FIELDS = ("versions", "extended", "failed", "young_delete_markers",
                  "young_overwrites")


def say(line, stream=None):
    """Write one line out now: cron-log.sh pipes stdout and stderr to the container log
    (#4646), and Python block-buffers a pipe, so an unflushed line waits for the run's end
    and is lost if it never comes (#4568). Once the pipe's reader is gone the write
    fails; a lost line must not stop the extension, so the stream goes to /dev/null —
    no later line, nor the exit-time flush, fails again."""
    stream = stream or sys.stdout
    try:
        print(line, file=stream, flush=True)
    except OSError:
        try:
            null = os.open(os.devnull, os.O_WRONLY)
            os.dup2(null, stream.fileno())
            os.close(null)
        except (OSError, ValueError):
            pass


def summary_line(n, mode, dry_run, success, r):
    """The one line per repo per run that reaches the container log (crontab) — the
    job's freshness and health signal; its format is pinned by a test. A repo that
    failed before counting shows `na`; under --dry-run `extended` is what would be."""
    fields = [f"repo={n}", f"mode={mode}", f"dry_run={int(dry_run)}", f"success={success}"]
    fields += [f"{k}={r[k] if r else 'na'}" for k in SUMMARY_FIELDS]
    fields.append(f"min_remaining_days={r['min_left']:.2f}" if r else "min_remaining_days=na")
    return "lock-extend: " + " ".join(fields)


def run_repo(env, n, conf, dry_run):
    """(ok, metrics) for one repo; prints its summary and problems."""
    name = f"repo{n}"
    mode = REPOS[n][1]
    problems, m, r = [], {}, None
    try:
        policy = repo_policy(conf, n)
        c = make_client(env, n, policy)
        r = refresh(c, policy["bucket"], mode, dry_run, dt.datetime.now(dt.timezone.utc), policy)
        problems = r["problems"]
        m["backup_offsite_lock_refresh_extended_objects"] = r["extended"]
        m["backup_offsite_lock_refresh_failed_objects"] = r["failed"]
        m["backup_offsite_lock_refresh_young_delete_markers"] = r["young_delete_markers"]
        m["backup_offsite_lock_refresh_young_overwrites"] = r["young_overwrites"]
        m["backup_offsite_lock_refresh_min_remaining_days"] = round(r["min_left"], 2)
    except ConfigError as e:
        problems.append(f"failed: {e}")
    except Exception as e:  # noqa: BLE001 — any fault must reach the exit code and metric
        problems.append(f"failed: {code(e)}")
    for p in problems[:50]:
        say(f"{name}: PROBLEM — {p}", sys.stderr)
    if len(problems) > 50:
        say(f"{name}: … and {len(problems) - 50} more", sys.stderr)
    m["backup_offsite_lock_refresh_success"] = 0 if problems else 1
    say(summary_line(n, mode, dry_run, m["backup_offsite_lock_refresh_success"], r))
    m["backup_offsite_lock_refresh_timestamp_seconds"] = int(time.time())
    return not problems, m


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--env-file", default=os.environ.get(
        "DS_PGBACKREST_ENV_FILE", "/etc/pgbackrest/pgbackrest.env"))
    p.add_argument("--conf", default="/etc/pgbackrest/pgbackrest.conf")
    p.add_argument("--repo", type=int, choices=sorted(REPOS), help="only this offsite repo")
    p.add_argument("--textfile-dir", help="Alloy's textfile collector dir (metrics off without it)")
    p.add_argument("--dry-run", action="store_true", help="count what would be extended, change nothing")
    a = p.parse_args(argv)
    try:
        env = read_env(a.env_file)
    except OSError as e:
        say(f"lock-extend: cannot read the env file ({type(e).__name__})", sys.stderr)
        return 1
    on = enabled_repos(env)
    ok = True
    for n in [a.repo] if a.repo else sorted(REPOS):
        if n not in on:
            say(f"lock-extend: repo={n} off (data.env lacks one of its four names)")
            if a.textfile_dir and not a.dry_run:
                try:
                    os.unlink(os.path.join(a.textfile_dir, metrics_file(n)))
                except FileNotFoundError:
                    pass
            continue
        good, m = run_repo(env, n, a.conf, a.dry_run)
        ok = ok and good
        if a.textfile_dir and not a.dry_run:
            write_metrics(a.textfile_dir, n, m)
    return 0 if ok else 1


if __name__ == "__main__":
    for _stream in (sys.stdout, sys.stderr):
        try:
            _stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass
    sys.exit(main())
