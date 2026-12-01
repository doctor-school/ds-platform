#!/usr/bin/env bash
# DS Platform data-prod — the sidecar's start-up gate (#4340, #4347). entrypoint.sh
# writes two markers: $DS_PGBACKREST_REPO1_STARTED once its repo1 stanza-create / check
# are over, then $DS_PGBACKREST_STARTED once every offsite repo's stanza-create is over
# too, just before cron takes PID 1. A pgBackRest run exec'd into the container calls
# this first: started earlier, it takes the same stanza lock under /tmp/pgbackrest as
# the start-up and fails with [050].
#
# Usage: startup-wait.sh [repo1]
# - no argument: wait for the whole start-up — the data-secret rotation's verdict
#   repo-check.sh and `backup.sh … offsite …` (the rotation's first offsite full), which
#   take an offsite repo's lock too;
# - `repo1`: wait for repo1's start-up only — `backup.sh full|incr` (the release's
#   backup step) takes repo1's lock alone, so an offsite stanza-create hanging on an
#   unreachable provider never holds a repo1 backup back. The whole-start-up marker
#   satisfies it as well: it is written after repo1's.
# The wait lives here, not in a compose healthcheck that `up --wait` honours: an
# unreachable offsite repo can hold the start-up past data-up's --wait-timeout, and an
# offsite outage must never fail data-up. Exit 1 when the start-up never ends.
set -euo pipefail
case ${1:-} in
  '') markers=("${DS_PGBACKREST_STARTED:-/tmp/ds-pgbackrest.started}") what="start-up" ;;
  repo1)
    markers=("${DS_PGBACKREST_REPO1_STARTED:-/tmp/ds-pgbackrest.repo1-started}"
      "${DS_PGBACKREST_STARTED:-/tmp/ds-pgbackrest.started}")
    what="repo1 start-up"
    ;;
  *) echo "usage: startup-wait.sh [repo1]" >&2; exit 2 ;;
esac
wait_s=${DS_PGBACKREST_STARTUP_WAIT:-600}
started() {
  local m
  for m in "${markers[@]}"; do [[ -e $m ]] && return 0; done
  return 1
}
for ((i = 0; i < wait_s; i++)); do
  started && exit 0
  ((i > 0)) || echo "waiting for the sidecar's ${what} (stanza-create) to finish…" >&2
  sleep 1
done
started && exit 0
echo "startup-wait: the sidecar's ${what} did not finish in ${wait_s} s (${markers[0]} is absent; see docker compose logs pgbackrest)" >&2
exit 1
