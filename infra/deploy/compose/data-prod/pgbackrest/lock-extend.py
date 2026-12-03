#!/usr/bin/python3 -I
"""DS Platform data-prod — daily Object Lock extension of the offsite buckets (#4281).

The offsite buckets (repo2 IDrive e2 GOVERNANCE, repo3 Onidel COMPLIANCE, both 30 d)
set their default retention once, at upload. pgBackRest keeps a backup's objects for
up to 35 days (retention-full, pgbackrest.conf) and its info files are rewritten in
place, so after 30 days a current version would be unlocked and anyone holding the
bucket key (provider keys cannot be narrowed to forbid version deletes) could delete
it. Once a day, therefore, every CURRENT version whose retain-until is under
REFRESH_BELOW_DAYS gets RetainUntilDate = now + LOCK_DAYS in the bucket's own mode:
both modes allow extending, neither allows shortening, and this never shortens.
After a run every current version keeps >= 25 days; the acceptance floor is 20.

The algorithm mirrors BBM's lock-refresh.py (sidorovanthon/bbm
infra/backup-offsite/lock-refresh.py + offsite_s3.py), copied, not imported: the
two repos ship separately.

Delete-markers: pgBackRest's expire deletes only backups past retention-full (35 d,
`#repoN:` policy), so a version under a marker older than that + YOUNG_MARGIN_DAYS is
its expire and is left to lapse (the 35-day noncurrent lifecycle reaps it). A younger
version under a marker means someone holding the key deleted a fresh object: it keeps
being extended like a current one, and each such marker is an anomaly (counted,
metric, exit 1) — otherwise a marker would turn the version deletable within 30 d.
Counted failures (exit 1, never a silent skip): a version without a VersionId
(versioning off), a version locked in a mode other than the bucket's (a manual
case), a refused HEAD or PUT, an unreachable repo.

A repo is processed only while the env holds all four of its names — the rule
pgbackrest-offsite.sh turns it on by — and is reached at the endpoint, bucket,
region and URI style its pgBackRest uses (data.env + pgbackrest.conf `#repoN:`;
repo2's endpoint name is the repo2-tunnel's alias, #4287). Run by cron as root,
which reads the env entrypoint.sh froze (0600) and writes the textfile metrics.

    lock-extend.py [--repo N] [--dry-run] [--textfile-dir /var/lib/alloy/textfile]

Metrics (gauges, BBM's names; labels service, host, dest, repo):
backup_offsite_lock_refresh_{success,timestamp_seconds,extended_objects,
failed_objects,min_remaining_days,young_delete_markers}. No value from the env is ever printed.
"""
import argparse
import datetime as dt
import os
import sys
import tempfile
import time

LOCK_DAYS = 30
REFRESH_BELOW_DAYS = 25
# A version under a delete-marker younger than retention-full + this was not deleted
# by pgBackRest's expire (the margin covers the expire running after the cron day).
YOUNG_MARGIN_DAYS = 2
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
    """bucket / region / uri_style / retention_full from pgbackrest.conf's `#repoN:` lines."""
    opts = {}
    prefix = f"#repo{n}: repo{n}-"
    with open(conf_path, encoding="utf-8") as f:
        for line in f:
            if line.startswith(prefix) and "=" in line:
                k, v = line[len(prefix):].strip().split("=", 1)
                opts[k] = v
    try:
        policy = {"bucket": opts["s3-bucket"], "region": opts["s3-region"],
                  "uri_style": opts.get("s3-uri-style", "host")}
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


def versions_to_keep(c, bucket, now, young_days):
    """(current versions, versions under a young delete-marker, keys of those markers).

    Every page. A version under a marker counts as young unless its LastModified says
    it is older than young_days — a missing date errs on the side of keeping the lock.
    """
    versions, marked = [], set()
    for page in c.get_paginator("list_object_versions").paginate(Bucket=bucket):
        versions += page.get("Versions", [])
        marked |= {d["Key"] for d in page.get("DeleteMarkers", []) if d.get("IsLatest")}
    cutoff = now - dt.timedelta(days=young_days)
    current = [v for v in versions if v.get("IsLatest")]
    under = [v for v in versions if not v.get("IsLatest") and v["Key"] in marked
             and not (v.get("LastModified") and v["LastModified"] <= cutoff)]
    return current, under, sorted({v["Key"] for v in under})


def remaining_days(until, now):
    return (until - now).total_seconds() / 86400 if until else 0.0


def refresh(c, bucket, mode, dry_run, now, retention_full):
    """(current versions, extended, failed, young markers, min_remaining_days, problems)."""
    threshold = now + dt.timedelta(days=REFRESH_BELOW_DAYS)
    new_until = now + dt.timedelta(days=LOCK_DAYS)
    young_days = retention_full + YOUNG_MARGIN_DAYS
    current, under, young = versions_to_keep(c, bucket, now, young_days)
    extended = failed = 0
    min_left = None
    problems = [f"{k}: delete marker over a version younger than {young_days} days — "
                "not pgBackRest's expire; its versions stay locked, find who deleted it"
                for k in young]
    for v in current + under:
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
    return (len(current), extended, failed, len(young),
            (0.0 if min_left is None else min_left), problems)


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


def run_repo(env, n, conf, dry_run):
    """(ok, metrics) for one repo; prints its summary and problems."""
    name = f"repo{n}"
    mode = REPOS[n][1]
    problems, m = [], {}
    try:
        policy = repo_policy(conf, n)
        c = make_client(env, n, policy)
        total, extended, failed, young, min_left, problems = refresh(
            c, policy["bucket"], mode, dry_run, dt.datetime.now(dt.timezone.utc),
            policy["retention_full"])
        print(f"{name}: current versions {total}, {'would extend' if dry_run else 'extended'} "
              f"{extended}, failed {failed}, young delete markers {young}, "
              f"min remaining {min_left:.1f} days ({mode})")
        m["backup_offsite_lock_refresh_extended_objects"] = extended
        m["backup_offsite_lock_refresh_failed_objects"] = failed
        m["backup_offsite_lock_refresh_young_delete_markers"] = young
        m["backup_offsite_lock_refresh_min_remaining_days"] = round(min_left, 2)
    except ConfigError as e:
        problems.append(f"failed: {e}")
    except Exception as e:  # noqa: BLE001 — any fault must reach the exit code and metric
        problems.append(f"failed: {code(e)}")
    for p in problems[:50]:
        print(f"{name}: PROBLEM — {p}", file=sys.stderr)
    if len(problems) > 50:
        print(f"{name}: … and {len(problems) - 50} more", file=sys.stderr)
    m["backup_offsite_lock_refresh_success"] = 0 if problems else 1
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
        print(f"lock-extend: cannot read the env file ({type(e).__name__})", file=sys.stderr)
        return 1
    on = enabled_repos(env)
    ok = True
    for n in [a.repo] if a.repo else sorted(REPOS):
        if n not in on:
            print(f"repo{n}: off (data.env lacks one of its four names)")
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
