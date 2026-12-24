# data-prod compose

`compose.yml` is the persistence plane for the 003 slice (pre-pilot deploy slice
spec §2.2, §3, §6.3), apply-ready (DSO-100). Its content is **JSON**: JSON is valid
YAML, so `docker compose -f compose.yml` reads it unchanged, and
`tools/deploy/postgres-guard.mjs` parses it with `JSON.parse` — the prod release
driver runs `prod.mjs --local` from a bare codeload tree with no node_modules
(#3157). JSON carries no comments, so the rationale lives here. Prettier ignores
the file (`.prettierignore`) so it is never rewritten as YAML.

## Host and ports

PRIVATE host: published ports bind to the VPC interface ONLY, never `0.0.0.0`.
Set `VPC_IP` to data-prod's private address (`var.data_prod_private_ip`, default
`192.168.0.10`) before `up` (the `infra/deploy/README.md` apply step, or a `.env`
beside the compose file):

```bash
VPC_IP=192.168.0.10 docker compose -f compose.yml up -d
```

Both `postgres` (5432) and `redis` (6379) publish on `${VPC_IP}` only.

A release does this itself: its `data-env` writes `.env` here and its `data-up` raises
the persistence plane, then GlitchTip (`glitchtip/compose.yml`, project
`ds-glitchtip`, with this same `.env` passed as `--env-file`; `infra/deploy/README.md`
→ GlitchTip). A hand-made `glitchtip/.env` does not survive the next ship.

## Secrets

Via `/etc/ds-platform/data.env`, never committed: `POSTGRES_PASSWORD`, the
pgbackrest S3 credentials (`PGBACKREST_REPO1_S3_KEY` / `_KEY_SECRET` — the access
key of the restricted S3 user, never the Terraform output, which is the account's
main key: `infra/deploy/README.md` → «Apply order» step 6),
bucket/endpoint/region, and the repo cipher passphrase
(`PGBACKREST_REPO1_CIPHER_PASS`). `postgres` reads it for `POSTGRES_PASSWORD` and
the `PGBACKREST_*` values its `archive_command` needs for WAL egress; `pgbackrest`
reads the `PGBACKREST_*` values.

Custody of `PGBACKREST_REPO1_CIPHER_PASS` (without it every backup is unreadable):
[`../../RECOVERY.md`](../../RECOVERY.md).

## Services

- **postgres** — a pgvector + pg_partman + pgbackrest build (`postgres/Dockerfile`):
  `pgvector/pgvector:pg17-bookworm` by digest + `postgresql-17-partman` (parity with the
  dev-stand data-layer image, `infra/dev-stand/postgres/Dockerfile`) + pgbackrest,
  every version pinned. Built by `tools/deploy/postgres-artifact-prepare.mjs` on the
  approved build host and certified before release, no registry
  (`tools/deploy/README.md`). The pgvector requirement (ADR-0003) is the decisive reason
  for self-hosted PostgreSQL over Managed PG (spec §3); pg_partman backs the
  `audit_ledger` partitioning migration (`apps/api/drizzle/0004`); pgbackrest is
  embedded so `archive_command` can push WAL. Mounts: `init.sql` creates `vector`
  and `partman` on a FRESH cluster (Zitadel creates its own `zitadel` database via
  the admin credentials on first boot — no init here, dev-stand parity);
  `pgsocket` is shared with the pgbackrest sidecar.
- **redis** — `public.ecr.aws/docker/library/redis:7.4.12-alpine` pinned to the
  official linux/amd64 manifest digest, with AOF (`--appendonly yes`, ADR-0003 §8).
  The release fetches a missing image before restarting PostgreSQL and starts
  Redis from the local image. A registry refusal therefore stops the step before
  the database restart (#5039).
- **pgbackrest** — a small build: `postgres:17.12-bookworm` by digest (uid-999
  parity + libpq/gosu) + pgbackrest (the same pinned version as postgres) + cron,
  prepared and certified with the postgres image. Daily full at 02:30 MSK (`TZ=Europe/Moscow`, so
  it fires in the maintenance window) + incremental every 6 h; `retention-full=7`;
  repo cipher AES-256-CBC; continuous WAL archive (postgres `archive_command`,
  `postgres/pgbackrest-archive.sh`: repo1 only, then a copy into one spool per enabled
  offsite repo that cron's `wal-offsite-push.sh` drains — RECOVERY.md §1.4, #4298).
  The entrypoint writes each enabled offsite repo's own config, runs `stanza-create`
  (idempotent), then cron in the foreground (spec §6.3). It mounts `pgdata` read-only to read PGDATA files during backup and
  connects to postgres through the shared socket.
- **repo2-tunnel** (#4287) — repo2's way to IDrive e2, which refuses this box's RU
  egress address: the pgbackrest image (its `openssh-client`) running
  `repo2-tunnel/tunnel.sh`, an SSH local forward to IDrive's endpoint through the relay
  host (pinned host key `repo2-tunnel/known_hosts`), key read-only from
  `/etc/ds-platform/repo2-tunnel/`. It carries the alias
  `s3.ap-southeast-2.idrivee2.com` on its own network `repo2-tunnel`, shared with
  `pgbackrest` alone (`postgres` never talks to an offsite repo). It publishes no port
  and uses no host network. Nothing depends on it, and it starts only once its key
  exists (`infra/deploy/README.md` → «repo2 through the tunnel»). It has its own
  compose profile, `repo2-tunnel`: an `up -d` that names no service (above) leaves it
  out, and a command that names it (the release's `data-up` does) starts it.

## Guard contract

`postgres-guard.mjs` checks the raw file strictly: exact short-form volume strings;
`extends`, `tmpfs` and `volumes_from` are refused. Changes to compose image
inputs (including Redis) or either PostgreSQL
build context change the v2 source hash and require artifact certification.
Runtime-only exclusions are listed in `tools/deploy/README.md`.

## The agent_ro boundary (`pg-boundary/`)

`pg-boundary/pg_hba.conf` and `pg-boundary/agent-ro-boundary.sql` are not image
inputs: `pg_boundary` of `infra/deploy/bin/ds-deploy-entrypoint` streams them into
the running `postgres` on both postgres paths — the data-prod `converge` every
release, and the `data-up` unit right after its `up --wait` has postgres healthy
(there a postgres not running fails the unit, and so does any boundary failure) —
release-pipeline spec A1 «Network and database boundary — both», «Activation order,
enforced by the box». They live outside `postgres/` so a boundary change does not
move the source hash above and does not recreate the database containers.

A converge or `data-up` unit that refuses with «the live pg_hba.conf is not the image
default the tree reproduces» prints the diff of the effective lines (the unit's in its
journal). Reconcile it in a tree PR that changes the baseline in
`pg-boundary/pg_hba.conf`; never hand-edit the live
file once the tree owns it (its first line carries `tree-owned (#4400)`), since the
next converge overwrites it.

### What the server log leaves out (`pg-boundary/log-without-values.sql`)

The same `pg_boundary` runs this file before its reload and then reads the three
cluster-wide settings back; a release that cannot apply them fails (#4865). It needs no
restart.

| Scope                                                                      | Setting                                                                                | The log drops                                         |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| every database (`ALTER SYSTEM`, over `postgres/postgresql.conf`)           | `log_error_verbosity`, `log_parameter_max_length`, `log_parameter_max_length_on_error` | `DETAIL`, `HINT`, `QUERY`, `CONTEXT`; bind parameters |
| database `glitchtip`, role `agent_ro` (`pnpm prod:sql`); new sessions only | `log_min_error_statement`, `log_min_duration_statement`                                | the statement text; a slow statement entirely         |
| the sessions of `pnpm prod:case` and of the stage `observe`                | the same two, as `NO_STATEMENT_LOG` of the entrypoint                                  | the same                                              |

The log keeps the error message with the constraint name and, for every other session,
the statement text with `$1` placeholders and the duration of a slow statement. A value
that Postgres puts into the error message itself (`invalid input syntax for type uuid:
"…"`) is still logged: no setting removes it without dropping the error. So is a value
written into the statement text by any other session, for example by hand in `psql` as
`ds`, when the statement fails or takes over 500 ms.

**What diagnosis loses.** The client still receives every field that Postgres sends to
it. These it writes only to the server log, so now they are nowhere:

- why a password login failed (no such role, wrong password, the `pg_hba.conf` line);
- the queries of a deadlock (the client gets the process ids and locks, not the queries);
- the command line of a failed `archive_command` (its exit code stays).

`prod:sql` statements no longer appear either: the log has their error without the text,
and nothing about a slow one.

**To get it back for one diagnosis**, as `ds` on ds-data-prod. The log then carries
people's data again and goes to Loki, so keep it short:

```sql
ALTER SYSTEM SET log_error_verbosity = default;                 -- DETAIL and the rest
ALTER ROLE agent_ro RESET log_min_error_statement;              -- failing prod:sql text
ALTER ROLE agent_ro RESET log_min_duration_statement;           -- slow prod:sql text
ALTER DATABASE glitchtip RESET log_min_error_statement;         -- the same for GlitchTip
ALTER DATABASE glitchtip RESET log_min_duration_statement;
SELECT pg_reload_conf();                                        -- for ALTER SYSTEM
```

Run only the lines you need, one by one: `ALTER SYSTEM` refuses a transaction. Feeding
`log-without-values.sql` to `psql -f -` and reloading puts all of it back; so does the
next release.

**To undo a setting for good**, deleting its line is not enough, because the server keeps
the value. Change the line to `ALTER SYSTEM RESET <name>;`, `ALTER DATABASE glitchtip
RESET <name>;` or `ALTER ROLE agent_ro RESET <name>;`; for the first kind also change the
read-back `LOG_READBACK_SQL` of the entrypoint.
