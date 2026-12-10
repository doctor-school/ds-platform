#!/usr/bin/env bash
# DS Platform data-prod — runs one cron job with its output in the container log (#4646).
#
#   cron-log.sh <job> <command> [<arg>...]
#
# Alloy ships PID 1's stdout and stderr to Loki; a job's file under /var/log reached
# nobody without the break-glass key. So the job's stdout goes to PID 1's stdout and its
# stderr to PID 1's stderr, every line prefixed `<job>: ` for the Loki query (runbook
# prod-incident-response.md §4 «Loki»); a line the job already prefixed passes as it is.
# The exit status is the job's. Cron runs this as root, which may open /proc/1/fd/*.
set -uo pipefail
job=$1
shift
out=${DS_CRON_LOG_STDOUT:-/proc/1/fd/1}
err=${DS_CRON_LOG_STDERR:-/proc/1/fd/2}
tag() {
  local line
  while IFS= read -r line || [[ -n $line ]]; do
    if [[ $line == "$job: "* ]]; then printf '%s\n' "$line"; else printf '%s: %s\n' "$job" "$line"; fi
  done
}
# The job's stderr goes through the inner tag to $err, its stdout (fd 3) through the
# outer one to $out; pipefail returns the job's status.
{ "$@" 2>&1 1>&3 3>&- | tag >>"$err"; } 3>&1 | tag >>"$out"
