# DS Platform — prod data-layer Postgres 17 image (data-prod, DSO-100 spec §2.2/§3).
#
# Parity with the dev-stand data-layer image (infra/dev-stand/postgres/Dockerfile —
# the SSOT for the pgvector + pg_partman contract): SAME pgvector base + SAME
# pg_partman package, so `vector(...)` (ADR-0003 §3.2, readiness probe) and the
# native monthly audit_ledger partitioning (apps/api/drizzle/0004) work identically
# in prod. Adds pgbackrest so Postgres's archive_command can push WAL to Timeweb S3
# (spec §6.3) — the dev-stand needs no backups, so this layer is prod-only.
#
# Reproducible from git — no manual `docker exec` install step. Built by
# `tools/deploy/postgres-artifact-prepare.mjs` on the approved build host and
# certified before release (tools/deploy/README.md).
#
# The pg_partman 5.5.0 worker could create partitions on PostgreSQL 17.12
# and still exit with a portal error during cleanup (#5055).
# Pin the same pgBackRest as ../pgbackrest/Dockerfile for repository compatibility.
# Locked buckets need pgBackRest >= 2.59.2 (infra/deploy/RECOVERY.md §1.4).
# PostgreSQL 17.12 with pgvector 1.0.0 for new databases (#5345).
# Switching images leaves existing extension catalog versions unchanged.
FROM pgvector/pgvector:pg17-bookworm@sha256:0a878d7e36210c23fc5a08d526a399a0c27726ac33e739e3dbfc78f5dea106ba

ARG PGBACKREST_PACKAGE=2.60.0-1.pgdg12+1

# ca-certificates is REQUIRED alongside pgbackrest: the pgvector/pg17 (bookworm)
# base ships no TLS trust store, so archive_command's pgbackrest cannot verify the
# (publicly-valid GlobalSign) cert on the Timeweb S3 endpoint — WAL archiving fails
# with error 19 "self-signed certificate in certificate chain" (DSO-100 on-box find:
# pg_stat_archiver showed 0 archived / 51 failed with no CA bundle present).
# The last step fails the build unless the pgbackrest on PATH is the pinned version.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       postgresql-17-partman=5.5.1-1.pgdg12+1 \
       "pgbackrest=${PGBACKREST_PACKAGE}" \
       ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && v="$(pgbackrest version)" \
    && { [ "$v" = "pgBackRest ${PGBACKREST_PACKAGE%%-*}" ] \
         || { echo "pgbackrest on PATH is '$v', pinned ${PGBACKREST_PACKAGE}" >&2; exit 1; }; }

# The archive_command (pgbackrest-archive.sh, #4298): repo1's async push needs a spool
# the server's `postgres` user owns. This container's pgBackRest knows repo1 only:
# nothing writes into conf.d. The offsite WAL spools live on the pgbackrest_log
# volume both containers already mount read-write (pgbackrest-archive.sh says why).
COPY pgbackrest-archive.sh /usr/local/bin/pgbackrest-archive.sh
RUN chmod 0755 /usr/local/bin/pgbackrest-archive.sh \
    && mkdir -p /var/spool/pgbackrest \
    && chown postgres:postgres /var/spool/pgbackrest
