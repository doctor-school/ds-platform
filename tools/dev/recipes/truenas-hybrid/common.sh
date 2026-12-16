#!/usr/bin/env bash
# DS Platform — "TrueNAS Hybrid" recipe: shared part of snapshot.sh / rollback.sh.
#
# tools/dev/run.mjs sends this file followed by one of those scripts to the box
# in a single stream (`ssh … sudo bash -s`). It runs as root: the copies hold dev
# data, so only root reads them.
#
# stdin is the script itself, so a `docker exec -i` here always gets its own
# redirect; without one it would swallow the rest of the script.
set -euo pipefail
umask 077
export LC_ALL=C

CONTAINER=ds-platform-dev-postgres-1
# The dataset "Daily SSD/dev-postgres": outside the Docker volumes and the repo.
COPY_ROOT=/mnt/dev-stand/postgres
# One directory per database below it.
COPY_DIR="$COPY_ROOT/copies"

die() { echo "dev: $*" >&2; exit 1; }
trap 'exit 1' HUP INT TERM PIPE

# One SQL statement on stdout; $1 is the database.
sql() { docker exec "$CONTAINER" psql -X -qAt -v ON_ERROR_STOP=1 -U ds -d "$1" -c "$2"; }
db_exists() { [ "$(sql postgres "SELECT count(*) FROM pg_database WHERE datname = '$1'")" = 1 ]; }

# The database a copy was taken from, by the archive's own header.
copy_source() {
  docker exec -i "$CONTAINER" pg_restore -l <"$1" | sed -n 's/^; *dbname: //p'
}

# Reads the whole archive and prints "<rows> <tables with rows>". Fails when any
# part of it cannot be read.
copy_rows() {
  docker exec -i "$CONTAINER" pg_restore --data-only -f - <"$1" | awk '
    !data && /^COPY .* FROM stdin;$/ { data = 1; n = 0; next }
    data && $0 == "\\." { data = 0; rows += n; if (n) tables++; next }
    data { n++ }
    END { printf "%d %d\n", rows, tables }'
}
