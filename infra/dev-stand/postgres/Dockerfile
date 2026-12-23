# DS Platform — Postgres 17 data-layer image (SSOT for dev-stand AND prod).
#
# Extends the upstream pgvector image (ADR-0003 §2.6 / §3.2 — first-class
# `vector(...)`) with pg_partman (ADR-0003 §2.6 / §2.7) so the native monthly
# RANGE partitions on `audit_ledger` (#367) can be auto-created and retained by
# the #136 retention follow-up. Both extensions MUST coexist.
#
# Dev, stage and CI build this image. The certified production image adds
# pgBackRest to the same base and partman build (infra/deploy/compose/data-prod).
#
# Reproducible from git — no manual `docker exec` install step (the #369 AC).
#
# Keep the base and pg_partman together (#4976). PGDG rebuild +2 requires
# postgresql-17 >> 17.12, satisfied by Debian 17.12-1.pgdg12+1.
FROM pgvector/pgvector:pg17-bookworm@sha256:0a878d7e36210c23fc5a08d526a399a0c27726ac33e739e3dbfc78f5dea106ba

# pg_partman from PGDG (apt.postgresql.org is already configured in the
# pgvector/postgres base — `/etc/apt/sources.list.d/pgdg.list`). PGDG keeps
# earlier builds in the bookworm-pgdg index alongside the newest one.
RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql-17-partman=5.5.0-1.pgdg12+2 \
    && rm -rf /var/lib/apt/lists/*
