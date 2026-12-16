#!/usr/bin/env bash
# DS Platform — "TrueNAS Hybrid" recipe: put one dev database back to a copy
# (`dev:rollback`).
#
# Sent to the box after common.sh. The copy is restored into a new database next
# to the target; only a complete restore takes the target's name, in one
# transaction. Until then the target is unchanged and stays in use. The container
# and the other databases are not touched.

main() {
  DB="${1:?usage: rollback.sh <database> <copy-name>}"
  local name="${2:?usage: rollback.sh <database> <copy-name>}"
  local file="$COPY_DIR/$DB/$name.dump" source other toc owner grants counts stamp old rename attempt closed

  if [ ! -f "$file" ]; then
    for other in "$COPY_DIR"/*/"$name.dump"; do
      [ ! -f "$other" ] ||
        die "copy $name is of the database $(basename "$(dirname "$other")"), not of $DB; nothing was changed"
    done
    echo "dev: no copy $name of $DB; nothing was changed. Copies of $DB, newest first:" >&2
    { ls -1t "$COPY_DIR/$DB" 2>/dev/null || true; } | sed 's/\.dump$//; s/^/  /' >&2
    exit 1
  fi
  source=$(copy_source "$file") || die "copy $name cannot be read; nothing was changed"
  [ "$source" = "$DB" ] || die "copy $name is of the database $source, not of $DB; nothing was changed"
  counts=$(copy_rows "$file") || die "copy $name cannot be read to its end; nothing was changed"

  # The owner, grants and settings of the database itself: pg_restore leaves them
  # out when the target has another name, so they are applied with the rename.
  toc=$(docker exec -i "$CONTAINER" pg_restore -C -l <"$file")
  owner=$(sed -nE 's/^[0-9]+; [0-9]+ [0-9]+ DATABASE - .* ([^ ]+)$/\1/p' <<<"$toc")
  [ -n "$owner" ] || die "copy $name does not name the owner of $DB; nothing was changed"
  grants=$(grep -E '^[0-9]+; [0-9]+ [0-9]+ ((ACL|COMMENT|SECURITY LABEL) - DATABASE|DATABASE PROPERTIES -) ' <<<"$toc" || true)
  if [ -n "$grants" ]; then
    # -C always prints CREATE DATABASE and a \connect first, and a \connect per
    # section: keep what follows the first one, without psql's backslash commands.
    # shellcheck disable=SC2016 # expanded by the container's bash
    grants=$(docker exec -i "$CONTAINER" bash -c 'pg_restore -C -L <(printf "%s\n" "$1") -f -' _ "$grants" <"$file" |
      sed -e '1,/^\\connect /d' -e '/^\\/d') ||
      die "the grants of $DB in copy $name cannot be read; nothing was changed"
  fi

  # Names stay under Postgres' 63 characters.
  stamp="$(date -u +%Y%m%d%H%M%S)_$$"
  NEW="${DB:0:30}_rb_${stamp}_new"
  old="${DB:0:30}_rb_${stamp}_old"
  trap 'sql postgres "DROP DATABASE IF EXISTS \"$NEW\"" || echo "dev: left behind, drop it by hand: $NEW" >&2' EXIT
  sql postgres "CREATE DATABASE \"$NEW\" TEMPLATE template0 OWNER \"$owner\""
  # Batched commits: one per object took 15 s for an empty schema.
  docker exec -i "$CONTAINER" pg_restore --exit-on-error --transaction-size=500 -U ds -d "$NEW" <"$file" ||
    die "the restore failed; $DB is unchanged"

  # ALTER DATABASE … RENAME needs the target free of connections. They are closed
  # only now; a client that reconnects in between makes the transaction fail whole.
  rename=""
  ! db_exists "$DB" || rename="ALTER DATABASE \"$DB\" RENAME TO \"$old\";"
  for attempt in 1 2 3 4 5; do
    if closed=$(docker exec -i "$CONTAINER" psql -X -qAt -v ON_ERROR_STOP=1 -U ds -d postgres <<SQL
BEGIN;
SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = '$DB';
$rename
ALTER DATABASE "$NEW" RENAME TO "$DB";
\o /dev/null
$grants
COMMIT;
SQL
    ); then break; fi
    [ "$attempt" -lt 5 ] || die "the restored copy could not take the place of $DB (see the errors above); $DB is unchanged"
    sleep 1
  done
  trap - EXIT

  echo "dev:rollback: $DB is back to $name: ${counts% *} rows in ${counts#* } tables; $closed connection(s) to it were closed"
  [ -z "$rename" ] || sql postgres "DROP DATABASE \"$old\" WITH (FORCE)" ||
    echo "dev:rollback: the replaced state is still there, drop it by hand: $old" >&2
}

main "$@"
exit
