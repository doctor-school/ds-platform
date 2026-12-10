"""Test driver for infra/deploy/compose/data-prod/pgbackrest/lock-extend.py (#4281).

Loads the script as a module, swaps its S3 client factory for an in-memory bucket per
repo, runs its main() with the given argv and writes what happened as JSON.

    python3 -I pgbackrest-lock-extend-fake.py <script> <scenario.json> <result.json> -- <argv…>

scenario.json: {"repo2": {"versions": [...], "markers": [...]}, "repo3": {...}}; a
version is {"Key", "VersionId", "mode", "until_days", "head_error", "put_error"}
(until_days relative to now, null = no retention), plus "IsLatest" (default true) and
"age_days" (LastModified, days before now); a marker is {"Key", "VersionId",
"age_days"}. result.json: {"exit", "puts",
"clients"} — puts as {"repo", "Key", "VersionId", "Mode", "days"}, clients as the
arguments each factory call got, secrets included, for the test to compare, plus
"stdout": what had reached the script's stdout at that call when it is a file (#4568).
scenario "broken_stdout": true runs main() with fd 1 and fd 2 on a pipe whose reader is
gone — cron-log.sh's pipe once its reader has died (#4568).
"""
import datetime as dt
import importlib.util
import json
import os
import stat
import sys


class FakeError(Exception):
    """Shaped like botocore's ClientError: a response with an error code."""

    def __init__(self, code):
        super().__init__(f"An error occurred ({code})")
        self.response = {"Error": {"Code": code}}


class Paginator:
    def __init__(self, bucket):
        self.bucket = bucket

    def paginate(self, Bucket):  # noqa: N803 — boto3's argument names
        assert Bucket == self.bucket.name, Bucket
        vs = self.bucket.versions
        # Two pages, so the script must follow the paginator.
        half = len(vs) // 2
        yield {"Versions": [self.bucket.listing(v) for v in vs[:half]],
               "DeleteMarkers": [self.bucket.listing(m) for m in self.bucket.markers]}
        yield {"Versions": [self.bucket.listing(v) for v in vs[half:]]}


class Bucket:
    def __init__(self, repo, name, spec, now, puts):
        self.repo, self.name, self.now, self.puts = repo, name, now, puts
        self.versions = spec.get("versions", [])
        self.markers = spec.get("markers", [])

    def listing(self, v):
        out = {"Key": v["Key"], "IsLatest": v.get("IsLatest", True),
               "LastModified": self.now - dt.timedelta(days=v.get("age_days", 1))}
        if "VersionId" in v:
            out["VersionId"] = v["VersionId"]
        return out

    def get_paginator(self, name):
        assert name == "list_object_versions", name
        return Paginator(self)

    def _find(self, key, vid):
        for v in self.versions:
            if v["Key"] == key and v.get("VersionId") == vid:
                return v
        raise FakeError("NoSuchVersion")

    def head_object(self, Bucket, Key, VersionId):  # noqa: N803
        assert Bucket == self.name, Bucket
        v = self._find(Key, VersionId)
        if v.get("head_error"):
            raise FakeError(v["head_error"])
        out = {}
        if v.get("mode"):
            out["ObjectLockMode"] = v["mode"]
        if v.get("until_days") is not None:
            out["ObjectLockRetainUntilDate"] = self.now + dt.timedelta(days=v["until_days"])
        return out

    def put_object_retention(self, Bucket, Key, VersionId, Retention):  # noqa: N803
        assert Bucket == self.name, Bucket
        v = self._find(Key, VersionId)
        if v.get("put_error"):
            raise FakeError(v["put_error"])
        days = (Retention["RetainUntilDate"] - self.now).total_seconds() / 86400
        self.puts.append({"repo": self.repo, "Key": Key, "VersionId": VersionId,
                          "Mode": Retention["Mode"], "days": round(days, 3)})


def written_stdout():
    """What reached fd 1 so far (not what still sits in the script's buffer), if a file."""
    if not stat.S_ISREG(os.fstat(1).st_mode):
        return None
    with open(os.dup(1), "rb") as f:
        f.seek(0)
        return f.read().decode("utf-8", "replace")


def main():
    script, scenario_path, result_path = sys.argv[1:4]
    argv = sys.argv[5:] if sys.argv[4:5] == ["--"] else sys.argv[4:]
    spec = importlib.util.spec_from_file_location("lock_extend", script)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    with open(scenario_path, encoding="utf-8") as f:
        scenario = json.load(f)
    now = dt.datetime.now(dt.timezone.utc)
    puts, clients = [], []

    def make_client(env, n, policy):
        clients.append({"repo": n, "endpoint": env.get(f"PGBACKREST_REPO{n}_S3_ENDPOINT"),
                        "policy": policy, "stdout": written_stdout()})
        if scenario.get(f"repo{n}", {}).get("client_error"):
            raise FakeError(scenario[f"repo{n}"]["client_error"])
        return Bucket(n, policy["bucket"], scenario.get(f"repo{n}", {}), now, puts)

    m.make_client = make_client
    if scenario.get("broken_stdout"):
        r, w = os.pipe()
        os.close(r)
        os.dup2(w, 1)
        os.dup2(w, 2)
        os.close(w)
    try:
        code = m.main(argv)
    except SystemExit as e:
        code = e.code
    with open(result_path, "w", encoding="utf-8") as f:
        json.dump({"exit": code, "puts": puts, "clients": clients}, f)


if __name__ == "__main__":
    main()
