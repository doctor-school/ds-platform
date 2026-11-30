#!/usr/bin/env bash
# DS Platform data-prod — the sidecar's start-up gate (#4340). entrypoint.sh writes
# $DS_PGBACKREST_STARTED once its start-up stanza-create / check runs are over, just
# before cron takes PID 1. A pgBackRest run exec'd into the container (the data-secret
# rotation's verdict repo-check.sh, backup.sh from the release's backup step or the
# rotation's first offsite full) calls this first: started earlier, it takes the same
# stanza lock under /tmp/pgbackrest as the start-up and fails with [050].
# The wait lives here, not in a compose healthcheck that `up --wait` honours: an
# unreachable offsite repo can hold the start-up past data-up's --wait-timeout, and an
# offsite outage must never fail data-up. Exit 1 when the start-up never ends.
set -euo pipefail
marker=${DS_PGBACKREST_STARTED:-/tmp/ds-pgbackrest.started}
wait_s=${DS_PGBACKREST_STARTUP_WAIT:-600}
for ((i = 0; i < wait_s; i++)); do
  [[ -e $marker ]] && exit 0
  ((i > 0)) || echo "waiting for the sidecar's start-up (stanza-create) to finish…" >&2
  sleep 1
done
[[ -e $marker ]] && exit 0
echo "startup-wait: the sidecar's start-up did not finish in ${wait_s} s ($marker is absent; see docker compose logs pgbackrest)" >&2
exit 1
