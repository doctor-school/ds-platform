# DS Platform — Postgres 17 data-layer image (dev, stage and CI).
#
# Extends the upstream pgvector image (ADR-0003 §2.6 / §3.2 — first-class
# `vector(...)`) with pg_partman (ADR-0003 §2.6 / §2.7) so the native monthly
# RANGE partitions on `audit_ledger` (#367) can be auto-created and retained by
# the #136 retention follow-up. Both extensions MUST coexist.
#
# Production has a separately certified Dockerfile in infra/deploy/compose/data-prod.
# On PostgreSQL 17.12, the 5.5.0 worker could create partitions but exit with
# "cannot drop portal" during cleanup. Keep the worker fix in 5.5.1 (#5054).
# PostgreSQL 17.12 with pgvector 1.0.0 for new databases (#5345).
# Switching images leaves existing extension catalog versions unchanged.
FROM pgvector/pgvector:pg17-bookworm@sha256:0a878d7e36210c23fc5a08d526a399a0c27726ac33e739e3dbfc78f5dea106ba

# pg_partman from PGDG (apt.postgresql.org is already configured in the
# pgvector/postgres base — `/etc/apt/sources.list.d/pgdg.list`). PGDG keeps
# earlier builds in the bookworm-pgdg index alongside the newest one.
RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql-17-partman=5.5.1-1.pgdg12+1 \
    && rm -rf /var/lib/apt/lists/*
