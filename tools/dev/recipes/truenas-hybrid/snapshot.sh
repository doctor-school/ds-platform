#!/usr/bin/env bash
# DS Platform — "TrueNAS Hybrid" recipe: copy one dev database (`dev:snapshot`).
#
# Sent to the box after common.sh. A `pg_dump` by the container's own tools; the
# database stays in use meanwhile. The copy gets its final name only after it was
# read back in full and found to hold rows.
#
# The timestamp is generated here, on the Linux side, so the launcher stays free
# of host-shell date-substitution quirks (setup-design §9.2).

# Retention, applied after each successful copy. `pnpm drizzle:migrate` and every
# local @ds/api test run take a copy; measured 2026-12-16: ds_dev 10 MB, branch
# databases 2-21 MB, so 20 copies are about 200 MB for ds_dev.
KEEP_PER_DATABASE=20
# Copies of a database that was dropped go this long after its last one.
KEEP_DROPPED_DAYS=14

prune() {
  local dir name
  find "$COPY_DIR/$DB" -maxdepth 1 -type f -name '*.dump' -printf '%T@ %p\n' |
    sort -rn | tail -n +$((KEEP_PER_DATABASE + 1)) | cut -d' ' -f2- |
    while IFS= read -r name; do rm -f -- "$name"; done
  for dir in "$COPY_DIR"/*/; do
    name=$(basename "$dir")
    if [ -z "$(find "$dir" -type f -mtime "-$KEEP_DROPPED_DAYS" -print -quit)" ]; then
      # Only an answered "0" removes: a failed query must not.
      [ "$(sql postgres "SELECT count(*) FROM pg_database WHERE datname = '$name'")" != 0 ] ||
        rm -rf -- "${COPY_DIR:?}/$name"
    fi
  done
}

main() {
  DB="${1:?usage: snapshot.sh <database> <description>}"
  local desc="${2:?usage: snapshot.sh <database> <description>}"
  local filled name partial counts rows tables

  db_exists "$DB" || die "database $DB does not exist on the stand; nothing was copied"

  # A database `dev:db:branch` has just created has no row in any table: it has
  # nothing to lose and must stay migratable. Extension-owned tables count too,
  # they are empty in a new database.
  filled=$(sql "$DB" "
    WITH t AS MATERIALIZED (
      SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'r' AND c.relpersistence <> 't'
        AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema')
    SELECT count(*) FROM t WHERE (xpath('/row/e/text()', query_to_xml(
      format('SELECT EXISTS (SELECT 1 FROM %I.%I) AS e', nspname, relname), false, true, '')))[1]::text = 'true'")
  if [ "$filled" = 0 ]; then
    echo "dev:snapshot: $DB holds no rows in any table (a new database); no copy needed, none made"
    return 0
  fi

  mountpoint -q "$COPY_ROOT" || die "$COPY_ROOT is not mounted on the box; nothing was copied"
  mkdir -p "$COPY_DIR/$DB"
  name="$desc-$(date -u +%Y%m%dT%H%M%S%3NZ)"
  partial=$(mktemp "$COPY_DIR/$DB/.partial-XXXXXXXX")
  # shellcheck disable=SC2064 # expanded now: `partial` is local
  trap "rm -f -- '$partial'" EXIT

  docker exec "$CONTAINER" pg_dump -Fc --lock-wait-timeout=60s -U ds -d "$DB" >"$partial" ||
    die "pg_dump of $DB failed; no copy was kept"
  counts=$(copy_rows "$partial") || die "the copy of $DB cannot be read back; it was removed"
  read -r rows tables <<<"$counts"
  [ "$rows" -gt 0 ] || die "the copy of $DB holds no rows while the database has $filled filled table(s); it was removed"
  mv -n -- "$partial" "$COPY_DIR/$DB/$name.dump"
  [ ! -e "$partial" ] || die "a copy named $name already exists; the new one was removed"

  echo "dev:snapshot: $DB copied: $rows rows in $tables tables, $(stat -c %s "$COPY_DIR/$DB/$name.dump") bytes"
  echo "dev:snapshot: restore it, with the same DATABASE_URL, by: pnpm dev:rollback $name"
  prune || echo "dev:snapshot: the copy is kept, but old copies were not removed" >&2
}

main "$@"
exit
