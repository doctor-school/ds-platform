# The box tools of restore-zitadel.py under test (tools/deploy/restore-zitadel.test.mjs):
# docker, systemctl and ds-release over ONE state file, $FAKE_STATE, that the calls change
# as the real tools would: a CREATE adds a database, a DROP removes it, so a test asserts
# what is left, not which command ran. A call the state does not know ends in exit 99.
# Reached only through the harness's test hook DS_REHEARSE_FAKE (never on the box).
import json
import os
import re
import sys

STATE = os.environ["FAKE_STATE"]
tool, args = os.path.basename(sys.argv[1]), sys.argv[2:]
with open(STATE, encoding="utf-8") as f:
    st = json.load(f)
databases, containers, fail = st["databases"], st["containers"], st.get("fail")


def out(text="", rc=0, err=""):
    with open(STATE, "w", encoding="utf-8") as f:
        json.dump(st, f)
    sys.stdout.write(text)
    sys.stderr.write(err)
    sys.exit(rc)


def content(value):
    return json.dumps({"recovery": False, "late": 0, "newerSetup": 0, "newest": "n", **value}) + "\n"


def live_sql(database, sql):
    made = re.search(r"CREATE DATABASE (\w+)", sql)
    if made:
        if fail == "create" or made.group(1) in databases:
            out(rc=3, err="ERROR: cannot create\n")
        databases[made.group(1)] = {"comment": None, "connections": 0, "public": True, "content": {}}
        out()
    gone = re.search(r"DROP DATABASE (\w+);", sql)
    if gone:
        if databases[gone.group(1)]["connections"]:
            out(rc=3, err="ERROR: being accessed by other users\n")
        del databases[gone.group(1)]
        out()
    note = re.search(r"COMMENT ON DATABASE (\w+) IS '([^']*)'", sql)
    if note:
        databases[note.group(1)]["comment"] = note.group(2)
        if "REVOKE CONNECT ON DATABASE %s FROM PUBLIC" % note.group(1) in sql and fail != "revoke":
            databases[note.group(1)]["public"] = False
        out()
    if "ANALYZE" in sql or "pg_current_xact_id" in sql:
        out()
    if "eventstore.events2" in sql:
        out(content(databases[database]["content"]))
    size = re.search(r"pg_database_size\('(\w+)'\)", sql)
    if size:
        out("%d\n" % (st["size"] if size.group(1) in databases else 0))
    named = re.search(r"datname = '(\w+)'", sql).group(1)
    held = databases.get(named)
    if "shobj_description" in sql:
        out(json.dumps(["x" + (held["comment"] or "") if held else ""]) + "\n")
    if "pg_stat_activity" in sql:
        out("%d\n" % held["connections"])
    if "aclexplode" in sql:
        out("%d\n" % held["public"])


if tool == "ds-release":
    if args == ["check", "prod"]:
        out(rc=3 if st.get("releaseStep") else 0)
    if args[:2] == ["status", "prod"]:
        out(json.dumps({"release": st["records"].get(args[2]), "unitAlive": None}) + "\n")
if tool == "systemctl":
    if args[0] == "list-units":
        out("".join(u + " loaded active running x\n" for u in st.get("rehearsals", [])))
    if args[0] == "show":
        if st.get("endsNow"):  # the run writes its report and ends as it is asked about
            path = os.environ["DS_REHEARSE_ROOT"] + "/var/lib/ds-platform/zitadel-restore/report.json"
            with open(path, encoding="utf-8") as f:
                report = json.load(f)
            with open(path, "w", encoding="utf-8") as f:
                json.dump({**report, "state": "succeeded"}, f)
            st["units"] = []
        out("active\nrunning\n" if args[-1] in st["units"] else "inactive\ndead\n")
if tool == "docker" and args[:2] == ["compose", "exec"]:
    if "info" in args:
        out(json.dumps([{"name": "ds", "backup": [{"timestamp": {"stop": 1700000000}, "info": {"size": st["size"]}}]}]))
    if "check" in args:
        out(rc=82 if fail == "archive" else 0)
    if "pg_restore" in args:
        dump = sys.stdin.read()
        databases[args[args.index("-d") + 1]]["content"] = json.loads(dump)
        out(rc=1 if fail == "load" else 0)
    if "psql" in args:
        live_sql(args[args.index("-d") + 1], sys.stdin.read())
if tool == "docker" and args[0] == "run":
    name = args[args.index("--name") + 1]
    st.setdefault("runs", {})[name] = args
    if "-d" in args:
        containers.append(name)
        out(rc=1 if fail == "copy" else 0)
    out(rc=40 if fail == "restore" else 0)
if tool == "docker" and args[0] == "exec":
    if "pg_dump" in args:
        dumped = {**st["copy"], "events": 0} if fail == "compare" else st["copy"]
        out(json.dumps(dumped), rc=1 if fail == "dump" else 0)
    if "-c" in args:
        out("f\n")
    out(content(st["copy"]))
if tool == "docker" and args[0] == "logs":
    out("" if fail == "target" else "LOG:  recovery stopping before commit of transaction 9, time x\n")
if tool == "docker" and args[0] == "rm":
    if args[-1] in containers:
        containers.remove(args[-1])
    out()
out(rc=99, err="fake: unexpected call %s %s\n" % (tool, args))
