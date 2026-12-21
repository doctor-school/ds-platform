# shellcheck shell=bash
# The ssh calls `deploy-prod.yml` makes before it polls (#4099): sourced by its steps
# «Deliver the certified PostgreSQL artifact …» and «Start the release driver», which
# provide PROD_SSH_USER, PROD_SSH_HOST and the key files in $RUNNER_TEMP/prod-ssh.

# The pauses between the attempts of one call: 5 attempts, about 2 minutes of waiting.
PROD_SSH_ATTEMPTS=5
prod_ssh_pause() { sleep "$((10 * $1))"; }

# prod_ssh <command>: stdin and both outputs are the caller's. A dead connection is
# noticed after 2 minutes, so a call never hangs on it.
prod_ssh() {
  ssh -i "$RUNNER_TEMP/prod-ssh/key" \
    -o UserKnownHostsFile="$RUNNER_TEMP/prod-ssh/known_hosts" \
    -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=20 \
    -o ServerAliveInterval=15 -o ServerAliveCountMax=8 \
    "$PROD_SSH_USER@$PROD_SSH_HOST" "$1"
}

# prod_ssh_never_connected <ssh output>: an rc-255 call ended before a session existed,
# so its command cannot have reached the box. Only the client's own messages of that
# phase count; any other text (a reset, a closed connection, none) proves nothing.
prod_ssh_never_connected() {
  grep -Eq '^(ssh: connect to host |ssh: Could not resolve hostname |kex_exchange_identification: |Connection timed out during banner exchange|Host key verification failed\.|[^ ]+: Permission denied \()' <<<"$1"
}

# prod_ssh_send <command> <file>: the call with <file> on stdin, made again only while no
# connection was made. Any other result, a broken connection included, is the caller's.
prod_ssh_send() {
  local n=0 rc err=$RUNNER_TEMP/ssh-send.err
  while :; do
    n=$((n + 1)) rc=0
    prod_ssh "$1" <"$2" 2>"$err" || rc=$?
    cat "$err" >&2
    if [ "$rc" -ne 255 ] || [ "$n" -ge "$PROD_SSH_ATTEMPTS" ] ||
      ! prod_ssh_never_connected "$(cat "$err")"; then
      return "$rc"
    fi
    echo "ssh: no connection to the box (attempt $n of $PROD_SSH_ATTEMPTS), trying again"
    prod_ssh_pause "$n"
  done
}
