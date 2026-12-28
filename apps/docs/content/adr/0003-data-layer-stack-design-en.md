---
title: "DS Platform — Data Layer design [EN]"
description: "1. Primary DB: PostgreSQL 17, self-hosted in Docker on a dedicated data-layer VPS. pgBackRest repo1 → Timeweb Object Storage + offsite repo2/repo3..."
lang: en
---

> **EN (this)** · **RU:** [`0003-data-layer-stack-design-ru.md`](./0003-data-layer-stack-design-ru.md)

# DS Platform — Data Layer design

**Date:** 2026-05-13
**Author:** Tech Lead
**Related to:** Plane DSO-27 (`bb877d3b-e922-4d8d-8e7b-9b33b4c941ee`), milestone DSO-24
**Inherits:** ADR-0001 (Identity/Auth/RBAC, hybrid RBAC, IPolicyEngine interface), ADR-0002 (Backend core: NestJS+TS, Zod, REST, BullMQ on Redis, Centrifugo, Timeweb storage/CDN, outbox pattern with consumer-side idempotency)
**Inputs:** `outputs/2026-05-12-ds-platform-tech-requirements-digest.md` §3/§4/§8.3/§9.1/§9.3/§9.6, `outputs/2026-05-12-tech-stack-brainstorm-prep.md`, `knowledge-base/documents/ds-platform-components/01-backend.md`
**Output:** `apps/docs/content/adr/0003-data-layer-stack-en.md` + inputs for DSO-28..31

---

## 0. TL;DR

1. **Primary DB:** PostgreSQL 17, self-hosted in Docker on a dedicated data-layer VPS. pgBackRest repo1 → Timeweb Object Storage (daily full, 6-hourly incremental, continuous WAL) + offsite repo2 (IDrive e2) / repo3 (Onidel) in BBM-owned Object Lock buckets; cipher passphrases in the custodians' recovery bundle. Declarative partitioning by month for high-volume tables (`ledger`, `audit_log`, `events_log`) from v1 to avoid a retroactive repaint.
2. **ORM + Migrations + retained-row lifecycle:** Drizzle ORM (TS schema = SSOT) + drizzle-kit. No application-owned Postgres row is physically deleted; every supported removal or expiry uses explicit lifecycle `status` + nullable `deleted_at`, while immutable/append-only rows stay retained. pgvector is first-class via the `vector(...)` type. Complex migrations (concurrent index, partitioning) — raw SQL inside drizzle-kit-generated files.
3. **Policy engine (RBAC):** Cerbos in embedded mode on v1 (`@cerbos/embedded`). Policies in `policies/*.yaml`, version-controlled, `cerbos compile --tests` in CI. `IPolicyEngine` from ADR-0002 — thin wrapper. Fast-path: in-process fine-grained checks for ≥99% read requests; Cerbos is invoked for high-stakes mutations and admin endpoints.
4. **Full-text search:** PostgreSQL FTS (tsvector + Russian stemmer) + `pg_trgm` for fuzzy + GIN indexes. Single store instead of a separate search service.
5. **Vector DB:** pgvector in the main Postgres, HNSW index. Same DB, same backups, same deploy.
6. **Cache:** single Redis 7+ instance, keyspace namespacing (`session:`, `idem:`, `rl:`, `bull:`, `cache:`, `jwks:`, `intro:`). AOF everysec + RDB hourly. maxmemory 2GB v1, allkeys-lru.
7. **Cluster shape v1:** one data-layer VPS on Timeweb, two Docker containers (Postgres + Redis), a dedicated Docker network, access only from the API VPS via the Timeweb private network.
8. **What is NOT decided and why it is OK for v1:** OLAP store (deferred — outbox pattern from ADR-0002 decouples emit from destination), 6.2TB legacy archive (deferred — depends on legal/author agreements), retention duration (deferred — partitioning already chosen, retention is a knob), expand-contract migrations (deferred — v1 deployments in low-traffic windows), Cerbos standalone PDP (deferred — hot-reload not critical on v1).

---

## 1. Scope and non-goals

### In scope DSO-27

- Primary DB class and concrete engine (Postgres 17).
- Managed vs self-hosted on Timeweb (self-hosted).
- Postgres version (17).
- ORM/query-builder (Drizzle).
- Migration tool (drizzle-kit) + strategy.
- Universal retained-row lifecycle contract for every application-owned Postgres row.
- Partitioning schema for high-volume tables.
- Policy engine (Cerbos embedded) + integration with IPolicyEngine from ADR-0002.
- Full-text search engine (PG FTS).
- Vector DB (pgvector).
- Cache layout (single Redis + namespacing).
- Cluster topology v1 (data-layer VPS, Docker, networking).
- Backup + restore strategy (pgBackRest repo1 at Timeweb + offsite repo2/repo3, key custody, restore proof).

### Out of scope DSO-27 (delegated)

- **OLAP store** (ClickHouse / TimescaleDB) — ADR-0004 when trigger fires.
- **6.2TB legacy archive** — separate task after legal review.
- **Retention duration** (2/5/10 years) — separate product/compliance decision.
- **Expand-contract migrations** (pgroll) — separate task when v2 zero-downtime requirement arises.
- **Cerbos standalone PDP migration** — when v2 hot-reload requirement arises.
- **Object storage details** (Timeweb S3-compat) — fixed in ADR-0002 §8.
- **DPO / right-to-erasure flow implementation** — DSO-26 architectural requirement; concrete implementation — separate product task.
- **Tenant isolation (DS Clinic multi-tenant)** — choice between row-level scoping and schema-per-tenant — open question §6 OQ-D6, resolved when the first clinic appears.

---

## 2. Primary DB

### 2.1. DB class

**Decision:** relational, single-engine, single-node v1.

**Candidate comparison:**

| Candidate                            | Verdict     | Reason                                                                                                                                                                                                  |
| ------------------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PostgreSQL 17**                    | ✅ Selected | JSON, FK, FTS, declarative partitioning, pgvector, logical replication, AI-friendly, managed available in RF if needed                                                                                  |
| MySQL 8 / MariaDB                    | Rejected    | Weaker JSON, worse FTS, no pgvector equivalent, Postgres ecosystem broader for AI                                                                                                                       |
| CockroachDB / Yugabyte / TiDB        | Rejected    | No managed offering in RF; self-hosting a distributed cluster is unrealistic for a team of 1–2; CockroachDB Inc — US sanctions exposure; distributed performance overhead unjustified at 200→200k users |
| MongoDB / document DB                | Rejected    | Append-only ledger requires transactions and joins; the document model would reinvent relational structure                                                                                              |
| EventStoreDB / event sourcing native | Rejected    | Niche in RF, AI writes it worse, ops complex. Append-only ledger can be implemented on top of Postgres                                                                                                  |

### 2.2. Managed vs self-hosted

**Decision:** self-hosted PostgreSQL 17 in Docker on a dedicated data-layer VPS on Timeweb.

**Arguments for self-hosted:**

1. The team already self-hosts Plane, Zitadel, GlitchTip on Timeweb — Postgres is incremental, not a new discipline.
2. Extensions without provider negotiations (pgvector, `pg_cron`, logical replication, any custom for DSO-30 AI-pipeline). Managed providers typically restrict extensions to an allowlist.
3. 152-FZ — fewer data processors; managed = Timeweb becomes a processor, requiring a separate DPA + audit.
4. Cost: managed Postgres tier with replica on Timeweb 5–15k ₽/month; VPS already paid. At v1 the saved 60–180k ₽/year is real for the startup phase.
5. v1 scale is tiny (200 users); reliability premium of managed (auto-backup, auto-failover) is overkill for a 99.0% SLO.
6. No vendor lock-in: migrating between Timeweb / Selectel / on-prem — `pg_dump | psql` or PITR restore.

**What we give up:**

- Backup discipline is on us (~6–10 hours setup, ~2 hours/quarter maintenance).
- Major version upgrade once a year — 4–8 hours of our time.
- v2 HA requirement (99.5%) is harder — Patroni + etcd 3-node cluster vs managed checkbox.

**Mitigation:**

- pgbackrest config as code in the repo, restore-drill automated weekly.
- Major upgrade — separate planned window once every 1–1.5 years.
- v2 HA — separate ADR (trigger: 99.5% + concurrent ≥10k).

### 2.3. Version

**Decision:** PostgreSQL 17 (pin minor in Docker tag, e.g. `17.4-bookworm`).

**Arguments for 17 (vs 16):**

1. **Logical replication failover** for replication slots and the `pg_createsubscriber` tool — relevant for future ClickHouse fan-out (v2/v3 DWH).
2. **Incremental backups in pg_basebackup** — simplifies backup strategy.
3. **Memory-efficient vacuum** — significant for 150M ledger records/month.
4. **JSON_TABLE + SQL/JSON path** — better for `events_log` queries with JSONB payload.
5. Extension compatibility — pgvector, pgbackrest, pg_cron, pg_partman — all compatible with 17 as of 2026-05.

**Arguments against 18:**

- Released Sep 2025, ~8 months in production as of 2026-05 — early adopter risk for a single team, patch releases still stabilizing. No feature premium.

### 2.4. Backup + restore — canonical topology (single source of truth)

This section is the **single source of truth** for the backup strategy; `engineering-readiness §4` forward-refs here instead of duplicating. The operational runbook — key custody, recovery bundle, restore — is `infra/deploy/RECOVERY.md`; adding or rotating a repo is `infra/deploy/README.md` («Adding or rotating an offsite pgBackRest repo», «repo2 through the tunnel»); the policy itself is `infra/deploy/compose/data-prod/pgbackrest/pgbackrest.conf` + `crontab`.

**Decision:** pgBackRest with three independent encrypted repositories — **repo1** at Timeweb Object Storage (primary, RF) and two **offsite** repos at foreign providers in BBM-owned Object Lock buckets, **repo2** (IDrive e2 SG2) and **repo3** (Onidel Sydney) — each with its own cipher passphrase. The passphrases live only in the data box's `data.env` and in the custodians' age-encrypted **recovery bundle**. Restore is proven by an automated drill.

**Topology:**

| Repo                | Location                                                                                                                                 | Schedule (MSK)                                                                                              | Retention                        | Immutability                                  | Purpose                                                             |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------- | --------------------------------------------- | ------------------------------------------------------------------- |
| **repo1**           | Timeweb Object Storage (RF, S3-compat; bucket in `infra/deploy/terraform/s3.tf`)                                                         | full daily 02:30; incremental every 6 h (00/06/12/18); asynchronous WAL archiving (`archive_timeout` 5 min) | 7 fulls                          | versioning + Object Lock `COMPLIANCE`, 8 days | PITR; RTO ≤2 h, RPO ≤15 min                                         |
| **repo2** (offsite) | IDrive e2 SG2, bucket `bbm-ds-pgbackrest`; reached through an SSH forward via the BBM relay host, since IDrive drops RU source addresses | full Sunday 04:30; incremental Mon–Sat 04:30; WAL pusher every minute                                       | 35 days (by time)                | Object Lock `GOVERNANCE`, 30 days             | provider- and jurisdiction-level disaster isolation                 |
| **repo3** (offsite) | Onidel Sydney (Ceph RGW), bucket `bbm-ds-pgbackrest`                                                                                     | as repo2                                                                                                    | 35 days (by time)                | Object Lock `COMPLIANCE`, 30 days             | provider- and jurisdiction-level disaster isolation                 |
| **Recovery bundle** | `recovery-bundle/<box>/` in repo1's bucket and in each offsite bucket that is on                                                         | weekly `recovery-bundle`; daily `recovery-check`                                                            | 90 days (repo1 bucket lifecycle) | as the bucket it lives in                     | custody of every irreplaceable key, the cipher passphrases included |

repo3 runs since 2026-11-30; repo2's mechanism is merged and it is turned on under #4328. An offsite repo N is on only while `data.env` holds all four of its names (`PGBACKREST_REPON_S3_KEY` / `_S3_KEY_SECRET` / `_S3_ENDPOINT` / `_CIPHER_PASS`).

**Why this shape:**

- **Same-provider backup gives no disaster isolation** — a Timeweb bankruptcy or regulatory block would take both primary and backup. The offsite repos sit at two foreign providers, so the outage or loss of one still leaves an offsite copy.
- **Abroad, but keys never with the ciphertext.** The owner decision of 2026-11-04 allows encrypted backups abroad at the owner's risk on one binding condition: a decryption key is **never** stored at the foreign provider, **never** in the same account as the ciphertext and **never** inside the bundle or bucket it unlocks. Without its key the ciphertext is an unreadable block of files, not personal data.
- **Object Lock on every bucket**, so a compromised box key cannot erase history. 35 days of offsite fulls mean every backup an `expire` deletes is older than the 30-day lock, so `expire` never meets a locked object.
- **An offsite outage never stalls repo1.** `pgbackrest.conf` configures repo1 alone, with asynchronous archiving. PostgreSQL's `archive_command` pushes each WAL segment to repo1 and only then copies it into one spool per offsite repo that is on; the sidecar's `wal-offsite-push.sh` pushes each spool with a synchronous `archive-push` under that repo's own config (#4298). pgBackRest's native multi-repo push is not used: in 2.60 one failing repo stops pushing to every repo. Past the spool cap (512 segments = 8 GiB per repo) the oldest segments are dropped and named in a gap marker, and PITR on that repo restarts from its next backup. Proven by `pgbackrest-offsite-proof.yml`.
- **Ownership.** The offsite buckets and accounts — versioning, Object Lock, lifecycle — are owned by the BBM infrastructure repository; the DS box only writes to them, with a per-repo S3 key. BBM monitoring (alert group `s3-backups-ds`) watches backup freshness.

**Key custody:**

- Each repo has its own AES-256-CBC passphrase, `PGBACKREST_REPO{1,2,3}_CIPHER_PASS` in `data.env` on ds-data-prod; it cannot change after `stanza-create`. The offsite passphrases are generated on the box and never exist at that repo's provider or in its account.
- **Recovery bundle** (`infra/deploy/RECOVERY.md` §2): Actions `recovery-custody.yml` runs `recovery-bundle` weekly — each prod box streams its `/etc/ds-platform/*.env` into `age`, encrypted to at least two custodian recipients (`infra/deploy/recovery/custodians.txt`), either identity alone opening it — and `recovery-check` daily, which compares the live key fingerprints with the latest manifest (`MATCH` / `MISMATCH` / `STALE` / `MISSING`). The same ciphertext goes to repo1's bucket and to each offsite bucket that is on, so a restore without Timeweb starts from an offsite copy. No box, CI job or agent holds an identity; each custodian test-decrypts quarterly.
- No Vault, key VM or HSM sits in the backup path. Open custody gap: both current identities are the owner's until a second custodian joins (#3953).

**Crypto-shred keys (ADR-0009 §5)** live in ADR-0009's key store, outside every database backup:

| Key                             | Custody                                                                                                    | Retention                                | Purpose                                      |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------- | -------------------------------------------- |
| **General per-subject DEK**     | ADR-0009 §5 key store; Postgres `subject_keys` retains only an opaque key reference                        | until erasure                            | crypto-shred at erasure (ADR-0009 §2.5 + §5) |
| **Per-audit-row retention DEK** | ADR-0009 §5 key store; Postgres `audit_retention_keys` retains only reference + expiry + zeroization state | row's legal term (5y for `audit_ledger`) | crypto-shred at term; key tombstone retained |

The general per-subject DEK encrypts non-exempt sensitive fields; destroying it makes them unreadable across every database backup. Identifying audit fields use an isolated per-row retention DEK and cannot be decrypted by the general key.

**Restore proof (`infra/deploy/RECOVERY.md` §3):**

- Automated isolated restore drill — Actions `prod-observe.yml`, verb `rehearse-restore`: restores the latest repo1 backup into a throw-away copy on ds-data-prod (restored PD stays in RF) and asserts that a WAL segment forced after the backup was replayed from the archive. Together with a custodian's bundle-equals-live comparison it proves that the bundle's passphrase opens the repository.
- Restore from an offsite repo alone (RECOVERY §3.6): the same procedure under a repo-N-only config, starting from that repo's bundle copy. The same path, through a PITR restore, runs in `pgbackrest-offsite-proof.yml`.
- Restore after the repository was tampered with (RECOVERY §4.1), and the full host-loss path (RECOVERY §4).
- The fresh-host DR drill, the quarterly drill and backup alerts are tracked in #3671.

**Erasure SLA compatibility:** destroying the general per-subject key in the ADR-0009 §5 key store makes non-exempt encrypted PD unreadable **immediately** in the live DB and every database backup; the stale opaque reference cannot resurrect a destroyed key. An `audit_ledger` legal exception uses a separate per-row retention key, readable only through the compliance path until its term and destroyed then. All domain, evidence, and key-tombstone rows remain under §3.6. Compliant with the 152-FZ art. 14 30-day clock for non-exempt PD without defeating mandatory audit retention.

**RTO/RPO targets:**

- v1: RTO ≤2 hours (manual restore), RPO ≤15 min (WAL gap).
- v2 (after HA trigger): RTO ≤5 min (Patroni failover or managed HA), RPO ≤5 min.
- v3: RTO ≤1 min, RPO ≤30 sec — requires synchronous replication, separate ADR.

### 2.5. Partitioning

**Decision:** declarative partitioning by month from v1 for high-volume tables.

**Partitioned tables:**

| Table              | Partition by                  | Reason                                                                                                                                                                     |
| ------------------ | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ledger`           | `RANGE (created_at)`, monthly | Append-only evidentiary history, potential growth to v3; partition pruning speeds up user-history queries; partitions are never retention-dropped                          |
| `audit_log`        | `RANGE (created_at)`, monthly | ADR-0001 §1 audit-log requirement, append-only                                                                                                                             |
| `events_log`       | `RANGE (created_at)`, monthly | Most volatile stream (presence, view ticks, gameplay events); monthly partition = operationally convenient window                                                          |
| `message_log`      | `RANGE (sent_at)`, monthly    | Log of the e-mail/SMS/push messages sent to a person (ADR-0016 design §2.22); partitions are never dropped, account erasure keeps the rows and nulls `provider_message_id` |
| `ai_pipeline_jobs` | `RANGE (created_at)`, monthly | Archived job records + references to artefacts in object storage                                                                                                           |

**Not partitioned in v1:** `users`, `courses`, `lessons`, `progress` — small, heavily FK-linked, partition overhead does not pay off until >10M rows in the table.

**Partition management:**

- `pg_partman` (as a Postgres extension) — automatic creation of new partitions. The **drop mask remains disabled** under the retained-row invariant; observability drives capacity and index planning, not row or partition deletion.
- Partition creation — `pg_partman` BGW + premake = 2–3 months ahead.
- `pg_cron` kept for other recurring tasks.

**Retention — closed 2026-05-18 (DSO-63 #6): see ADR-0009 §2.6 + PD-lifecycle design spec §3.**

Retention matrix per table — in `packages/db/src/schema/pd/retention.ts` (TS object, CI-validated). Every PD-bearing table has: legal basis, retention period, erasure mechanism, audit exception, owner. Retention is a lifecycle/value-erasure decision, never a physical-row decision: data-bearing `DROP PARTITION` is forbidden for every application-owned stream (§3.6).

- `audit_log` retention — readable encrypted PD for **5y** (152-FZ + НК РФ + medical compliance), then crypto-shred the PD while retaining the non-PD hash-chain row (ADR-0009 §2.4). Follow-up #383 owns term crypto-shred and the regression guard that keeps `partman.part_config.retention` unset for `audit_ledger`; it must not drop its partitions.
- `events_log`, `message_log`, `ai_pipeline_jobs` retention — defined in the retention matrix.
- Observability from v1: alerts on the size of each partitioned table (Loki + Grafana from engineering-readiness spec) — kept as a backup safety net.

### 2.6. Extensions

**Enabled in v1:**

- `pgvector` — vector search.
- `pg_trgm` — fuzzy search (LIKE with trigrams).
- `pg_partman` — partition management.
- `pg_cron` — scheduled SQL jobs.
- `pg_stat_statements` — observability (slow queries).
- `pgaudit` — under consideration if ADR-0001 audit requirements cannot be met at the app level.

**Russian FTS dictionary** — built into Postgres (`russian` text search configuration), enabled without additional installation.

**Image — `pgvector` + `pg_partman` baked in (#369).** The data layer does not run a plain upstream tag: `infra/dev-stand/postgres/Dockerfile` extends `pgvector/pgvector:pg17` with `postgresql-17-partman`, and this single Dockerfile is the image source for **both** the dev-stand (compose builds it) and prod (the deploy pipeline builds + pushes it to the registry — engineering-readiness data-layer plan), so both extensions are present in every environment. `pg_cron` / `pg_stat_statements` are added to the same image when their consumers land.

### 2.7. Append-only ledger pattern

**Decision:** on top of a regular Postgres table, not a separate event-store engine.

**`ledger` contract:**

- PK = UUID v7 (timestamp-ordered, better for indexes than UUID v4).
- `event_id` UNIQUE — anti-fraud dedup at DB level (idempotent ingest for mobile offline sync — digest §5; see ADR-0005 mobile sync).
- `created_at` NOT NULL, partition key.
- `INSERT`-only. UPDATE and DELETE prohibited via DB trigger + ORM-layer guard. Corrections are compensating records.
- Integrity hash chain (optional v2): each record stores `prev_hash` = hash(prev row); daily cron verifies chain integrity. On v1 — append-only + UNIQUE event_id is sufficient.

**`audit_log` / `audit_ledger` follows the same rules** — same constraints, different columns.

**`audit_ledger` (the auth-audit ledger, §6) as built:** the table is natively `PARTITION BY RANGE (created_at)` into monthly partitions (`audit_ledger_yYYYY_mMM`) plus a `DEFAULT` partition — the never-lose-an-audit-write safety net for any timestamp outside the pre-created range. Native declarative partitioning forces the partition key into **every** unique/primary-key constraint, so the PK is composite `(id, created_at)` and the `event_id` unique is composite `(event_id, created_at)`. `event_id` uniqueness is therefore **scoped within a monthly partition** rather than global: the dedup guarantee is "no two rows share the same `event_id` AND `created_at`", which is exactly an idempotent re-ingest that carries the original event timestamp. The residual gap is a re-ingest that lands in a different partition than the original (a month-boundary retry, or a replay whose `created_at` is regenerated) — a tolerated, low-probability duplicate audit row. The ledger is an evidentiary append log, not a correctness-critical dedup key, so this is acceptable for v1; a globally-unique `event_id` would need either a non-partitioned table (loses the partition-pruning and maintenance story) or a UUIDv7 partition key co-derived from `event_id` (deferred with the rest of the v2 UUIDv7 work, DSO-30). The append-only trigger is attached to the partitioned parent and cascades to every partition (PG17 BEFORE ROW). Partition DDL is hand-managed in the drizzle migration (drizzle does not model `PARTITION BY`, §3.4); the pre-created 2026-2027 months are a fixed buffer adopted by `pg_partman` rather than recreated. **Partition auto-creation now ships on v1** (#136): migration `0004_audit_ledger_partman.sql` installs `pg_partman` in a dedicated `partman` schema and registers the parent via `partman.create_parent` (control `created_at`, monthly RANGE, premake 3, `automatic_maintenance := on`, `infinite_time_partitions := true`); `p_default_table := false` and `p_start_partition := '2028-01-01'` so the manual buffer + `audit_ledger_default` are preserved and the partman-managed chain begins at the buffer's upper bound. The BGW (`shared_preload_libraries = 'pg_partman_bgw'`, GUCs per-env) runs `run_maintenance` to keep ~3 months of empty partitions ahead of the live edge — no external cron. The prerequisite was closed first: the data-layer image ships `pg_partman` (#369; `infra/dev-stand/postgres/Dockerfile`, dev-stand + prod). What remains **deferred to #383** is term crypto-shred plus a regression guard for the retained-row contract in the ADR-0009 retention matrix. No drop-mask may delete `audit_ledger` partitions, and `partman.part_config.retention` remains intentionally unset.

---

## 3. ORM + Migrations

### 3.1. Decision

- **ORM/query-builder:** Drizzle ORM
- **Migration tool:** drizzle-kit

### 3.2. Why Drizzle

| Criterion            | Drizzle                                           | Prisma                                                     | TypeORM                                                |
| -------------------- | ------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------ |
| Partitioning support | ✅ Native (can write `pgTable` with partition-by) | △ Via `migration.sql` raw escape                           | △ Via `@Entity` with limitations                       |
| pgvector             | ✅ First-class `vector(...)` type                 | △ Preview flag + workarounds                               | ❌ None                                                |
| Doc-as-SSOT          | ✅ TS schema = single source                      | △ Separate `.prisma` DSL + codegen to TS                   | △ Decorators inside classes                            |
| Runtime overhead     | ✅ Zero (just SQL builder + drivers)              | ❌ Query Engine binary +30MB                               | ✅ Zero                                                |
| AI-friendly          | △ Minimal API, AI writes it after 2–3 examples    | ✅ Huge dataset, but AI often writes outdated 2.x patterns | ❌ AI often writes 0.2 legacy that doesn't work in 0.3 |
| NestJS integration   | ✅ Native via providers                           | ✅ Via `nestjs-prisma`                                     | ✅ Via `@nestjs/typeorm`                               |
| Maturity             | △ Stable since 2024, active development           | ✅ Mature, 5+ years in production                          | △ In maintenance mode 0.3                              |

**Key point:** our schema is not CRUD-heavy but ledger + audit + events with monthly partitions. Prisma breaks on this via `migration.sql` raw escape — losing the declarative gain. Drizzle's SQL-first approach wins.

### 3.3. Schema organization

- `packages/db/src/schema/` — TS files per domain (`users.ts`, `courses.ts`, `ledger.ts`, ...). Master location per ADR-0003 §4.
- Each file exports `pgTable` definitions, indexes, foreign keys.
- One `packages/db/src/schema/index.ts` re-exports everything.
- Drizzle inferred types: `type User = typeof users.$inferSelect`, `type NewUser = typeof users.$inferInsert`.
- Zod schemas for request/response (from ADR-0002) — separate, do not duplicate Drizzle schemas, but generated via `drizzle-zod` where possible.

### 3.4. Migrations workflow

- `drizzle-kit generate:pg` — diff between TS schema and `__drizzle_migrations` meta-table → SQL file in `apps/api/drizzle/`.
- SQL files committed to the repo, human-editable (for concurrent index, partition management, RLS).
- `drizzle-kit migrate` (or `drizzle-orm migrator`) applies in numeric order.
- In CI — migration dry-run against staging DB before merge to `main`.
- Production deployment — migration runs as a separate job step BEFORE API redeploy; rollback strategy — backward-compatible migrations (new columns `NOT NULL DEFAULT` + nullable cleanup in the next release).

### 3.5. Known limitations and mitigation

- **drizzle-kit does not perform expand-contract automatically.** Mitigation v1: deployments in low-traffic windows (200 users — tolerable); destructive migrations manually split into 2 releases (add new column / backfill / drop old).
- **OQ-D4 (open question):** when v2 zero-downtime is required — consider pgroll on top of drizzle-kit for destructive migrations.

### 3.6. Postgres retained-row lifecycle contract

The following rules are normative for every application-owned Postgres row, including domain entities, relationships and operational records. A removable/expiring row has lifecycle `status` + nullable `deleted_at`; an immutable/append-only row explicitly declares that removal is unsupported.

1. **No physical deletion.** Application services, admin workflows, automated retention jobs, repositories and data migrations must not physically delete application-owned rows. `DELETE`, `TRUNCATE`, data-bearing `DROP TABLE` / `DROP PARTITION`, and equivalent cascade paths are forbidden. Removal or expiry is a state transition that sets the lifecycle `status` to its inactive/removed/expired value and sets `deleted_at = now()` in one transaction.
2. **Restore is explicit.** When the domain permits restoration, the command validates the transition, clears `deleted_at` and selects a valid active status. A soft-deleted row never becomes visible merely because a query omitted a condition.
3. **Read contract.** Default product and operational repositories filter `deleted_at IS NULL`. Historical/audit/legal repositories opt in to tombstones through a separately named method. Partial indexes serve the active-row path; tests cover active, deleted and restored states.
4. **Relationships and operational rows are records.** Join rows follow the same lifecycle; unlinking entities soft-deletes the relationship row. The one exception is a row that only links an event to a stored file (`event_programme_files`, `event_photos`): it is deleted, because a retained one would hold the file for ever (ADR-0016 design §2.18, §2.21). Sessions, idempotency keys and queue leases transition to an expired/retired state instead of being deleted; telemetry/evidence streams remain append-only. All application-owned foreign keys use `RESTRICT`/`NO ACTION`; `ON DELETE CASCADE` is forbidden.
5. **Identifiers are durable.** Primary IDs, public slugs and historical relationships remain reserved after soft deletion. Reuse requires a separate explicit decision because it can rewrite history and invalidate external links.
6. **PD erasure is orthogonal.** ADR-0009 erases/nulls/replaces/crypto-shreds sensitive values on the retained row and records the lifecycle timestamp. A readable PD payload behind `deleted_at` does not satisfy an erasure request.

This rule concerns application-owned Postgres data. Ephemeral Redis keys and provider-managed temporary state remain governed by their own TTL contracts because they are not Postgres rows; they must not become an alternate store for retained domain truth.

---

## 4. Policy engine (RBAC)

### 4.1. Decision

**Cerbos in embedded mode on v1.**

- Embedded SDK: `@cerbos/embedded` for Node.
- Policies compiled into the bundle at build time → executed in-process in Node, sub-ms latency.
- Hot-reload — via redeploy (acceptable on v1).
- Standalone PDP — open question OQ-D5, trigger at v2.

### 4.2. Why Cerbos

| Candidate                   | Suitable | Reason                                                                                                                                               |
| --------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cerbos**                  | ✅       | Specialized for AuthZ, YAML+CEL (AI-friendly), decision audit log out of the box, single Go binary, policy test framework, hot-reload, embedded mode |
| OPA                         | Rejected | General-purpose, Rego syntax more complex than YAML, AI writes it worse, not specialized for AuthZ                                                   |
| OpenFGA / SpiceDB           | Rejected | Zanzibar-like ReBAC is overkill for 9 roles × 20–30 objects; would add graph modeling unnecessarily                                                  |
| SQL-based in Postgres       | Rejected | Authorization checks scattered through code, non-deterministic audit, policy migration = DB migration                                                |
| Casbin                      | Rejected | Mature, but AI writes it worse than Cerbos YAML, smaller ecosystem                                                                                   |
| Custom implementation in TS | Rejected | Fine-grained + object-level + multi-role quickly turns into spaghetti                                                                                |

### 4.3. Integration architecture

```
[ NestJS Guard ]
       │
       ▼
[ IPolicyEngine (interface from ADR-0002) ]
       │
       ├── v1: CerbosEmbeddedPolicyEngine (@cerbos/embedded)
       └── v2+: CerbosRemotePolicyEngine (@cerbos/grpc → PDP sidecar)
```

### 4.4. Policies

- **Location:** `policies/*.yaml` in the repo, version-controlled as code.
- **Structure:** one policy per resource (e.g. `policies/course.yaml`, `policies/ledger.yaml`).
- **Tests:** `cerbos compile --tests` runs in CI as a build step; policy test coverage — required CI gate.
- **PR process:** policy change = code review mandatory (at minimum AI-reviewer on v1 + human on high-stakes resources).

### 4.5. Fast-path for read requests

A Cerbos call on every read request adds a few ms latency × ≥99% of requests = poor API p95.

**Two-tier strategy (symmetric with ADR-0001 JWT/introspection two-tier):**

- **Read-paths + low-stakes writes** — `roles[]` from the JWT principal is sufficient for the guard; in-process check without Cerbos.
- **High-stakes mutations** (payments, AU withdrawal, role-change, admin mutations, PD export) — Cerbos is invoked, fine-grained policy + object-level attributes.

Endpoint classification — explicit per-route decorator (`@PolicyCheck('cerbos')` vs default in-process).

---

## 5. Full-text search

### 5.1. Decision

**PostgreSQL FTS** (tsvector + Russian stemmer + GIN indexes) + `pg_trgm` for fuzzy on v1.

### 5.2. Why

- v1 content = courses, lessons, glossary, clinical cases. Volume = hundreds to thousands of documents; v3 = tens of thousands. Postgres FTS handles up to 10M+ documents without issue.
- Russian morphological stemmer is built in (`russian` text search configuration).
- No separate service = no sync overhead, no duplicated backups.
- AI writes SQL FTS excellently.

### 5.3. Schema

```sql
ALTER TABLE courses ADD COLUMN search_tsv tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('russian', coalesce(title,'')), 'A') ||
    setweight(to_tsvector('russian', coalesce(description,'')), 'B') ||
    setweight(to_tsvector('russian', coalesce(tags,'')), 'C')
  ) STORED;

CREATE INDEX courses_search_idx ON courses USING GIN (search_tsv);
```

`pg_trgm` for fuzzy / typo-tolerance — separate GIN index on the field with `trigram_ops`.

### 5.4. Trigger to switch to Meilisearch

UX metric (admin analytics from v1):

- relevance@5 <60% (manual annotation on sample queries), or
- bounce rate on search >40%.

In that case Meilisearch as a separate service, sync via outbox pattern from ADR-0002 (same outbox for other destinations).

---

## 6. Vector DB

### 6.1. Decision

**pgvector in the main Postgres**, HNSW index.

### 6.2. Why

- AI content pipeline (DSO-30) in v2-v3 — embeddings for lesson/course recommendations, semantic search over glossary/cases. Volume: tens of thousands of documents × 1536-dim embedding = up to 100M floats = manageable in Postgres.
- Drizzle supports it natively: `vector('embedding', { dimensions: 1536 })`.
- One DB = one backup, one deploy, one transaction boundary on INSERT row + embedding.
- HNSW index in pgvector 0.7+ is fast.

### 6.3. Alternative and trigger

**Standalone Qdrant** — when:

- vector count >5M (achievable by v3 on current estimates), or
- ANN p95 >100ms (depends on HNSW `m`/`ef_construction` tuning).

In that case — a separate Qdrant instance on the data-layer VPS, sync via outbox.

---

## 7. Cache + Redis responsibilities matrix

Redis carries cache + Centrifugo presence + BullMQ best-effort jobs only; critical concerns (idempotency keys, critical jobs) live in Postgres (ADR-0003 §8), and session state lives in the IdP (ADR-0001 §6). Single Redis is therefore not a multi-purpose SPOF — see ADR-0003 §8 for the full responsibilities matrix.

### 7.1. Decision

Single Redis 7+ instance for **volatile concerns only**. Durable concerns (idempotency keys, critical jobs, audit log, PD) — in Postgres. Session state — at the IdP, not in our Redis.

### 7.2. Responsibilities matrix (durability classes)

| Concern              | Storage                             | Namespace / Table                            | Durability  | TTL                      | Failure behavior                       |
| -------------------- | ----------------------------------- | -------------------------------------------- | ----------- | ------------------------ | -------------------------------------- |
| Application cache    | Redis                               | `cache:course:<id>`, `cache:lb:global`, etc. | volatile    | 5-15 min                 | Re-fetch from Postgres                 |
| Rate limiting        | Redis                               | `rl:<bucket>:<id>`                           | volatile    | window (15 min / hour)   | Reset window (acceptable)              |
| OIDC nonces / PKCE   | Redis                               | `oidc:<state>`                               | volatile    | ≤5 min                   | Re-issue (acceptable)                  |
| JWKS cache           | Redis                               | `jwks:<kid>`                                 | volatile    | 10 min                   | Re-fetch (acceptable)                  |
| Introspection cache  | Redis                               | `intro:<jti>`                                | volatile    | 60 s                     | Re-fetch (acceptable)                  |
| Non-critical jobs    | Redis (BullMQ)                      | `bull:<queue>:*`                             | best-effort | per-job                  | At-least-once retry policy             |
| **Idempotency keys** | **Postgres**                        | `idempotency_keys` (UNIQUE)                  | **durable** | 24h active; row retained | n/a                                    |
| **Critical jobs**    | **Postgres outbox + BullMQ worker** | `job_outbox` + `bull:critical:*`             | **durable** | retained until completed | Replay from outbox after Redis restart |
| **Session state**    | **IdP** (ADR-0001 §6)               | IdP's DB                                     | durable     | refresh-token TTL        | IdP handles                            |
| Audit ledger, PD     | Postgres                            | per ADR-0003 §6 + ADR-0009 retention matrix  | durable     | per ADR-0009 §2.6        | n/a                                    |

### 7.3. Config (Redis)

- Redis 7+ (pin patch version in Docker tag).
- `maxmemory: 2GB` v1, scale up by monitoring.
- Per-namespace eviction policy:
- `cache:*` → `allkeys-lru` (cache standard).
- `oidc:*`, `intro:*`, `jwks:*` → `volatile-lru` (TTL-bound).
- `bull:*` → `noeviction` (job loss unacceptable even for non-critical).
- `rl:*` → `allkeys-lru` (reset acceptable).
- **Persistence:** AOF `appendonly yes appendfsync everysec` + RDB daily snapshot.
- **Backup:** Redis RDB snapshot → Timeweb Object Storage daily (rotation 7d).
- **Health check + alerting:** GlitchTip alert on unplanned restarts (counts towards the HA trigger condition).
- TLS — for inter-VPS traffic (if Redis is moved to a separate VPS in v2); v1 co-located with API and Postgres = TLS optional inside Docker network.

### 7.4. Postgres-side schemas

New tables in `packages/db/src/schema/`:

```ts
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    key: text("key").primaryKey(),
    scope: text("scope").notNull(), // 'http_request', 'webhook', 'job_emit', ...
    created_at: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    expires_at: timestamp("expires_at", { withTimezone: true }).notNull(),
    status: text("status").notNull().default("active"), // 'active' | 'expired'
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    idxExpiryLifecycle: index().on(t.status, t.expires_at), // for lifecycle cron + active reads
  }),
);

export const jobOutbox = pgTable(
  "job_outbox",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kind: text("kind").notNull(), // 'erasure-execute', 'payment.refund', 'nmo.issue_credit', ...
    payload: jsonb("payload").notNull(),
    status: text("status").notNull().default("pending"), // 'pending' | 'claimed' | 'completed' | 'failed'
    attempt: integer("attempt").notNull().default(0),
    created_at: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    claimed_at: timestamp("claimed_at", { withTimezone: true }),
    completed_at: timestamp("completed_at", { withTimezone: true }),
    failure_reason: text("failure_reason"),
  },
  (t) => ({
    idxStatus: index().on(t.status, t.created_at),
  }),
);
```

Hourly lifecycle cron for `idempotency_keys` (`pg_cron`): `UPDATE idempotency_keys SET status = 'expired', deleted_at = COALESCE(deleted_at, NOW()) WHERE expires_at < NOW() AND deleted_at IS NULL`. Rows remain retained; active reads require `deleted_at IS NULL`.

BullMQ drainer worker — a separate process; reads `job_outbox WHERE status = 'pending'`, enqueues into the appropriate BullMQ queue, marks `claimed_at`. On retry — increments `attempt`; max attempts per-kind from config.

> **Forward reference:** the full queue contract — queue names, payload schemas (Zod), retry/backoff/DLQ matrix, per job-kind idempotency keys, queue→worker mapping, critical vs non-critical classification — is specified in **`2026-05-18-ds-platform-bullmq-queue-contract-design`**.

### 7.5. HA trigger (changed, pre-pilot — DSO-63 #10)

Redis Sentinel / managed HA activates IF EITHER:

- (a) `>1000 active users` (concurrent), OR
- (b) `>1 unplanned restart per month` (tracked via GlitchTip alert).

Before that — single-node + AOF + daily RDB backup is acceptable. We do not wait for v2.

Redis Cluster mode — only if memory >32GB or throughput >50k ops/s — a v3 problem.

---

## 8. Cluster topology v1

```
┌─────────────────────────────────────────────────────────┐
│ Timeweb VPS "api-prod"                                  │
│  ├── NestJS API (Docker)                                │
│  ├── BullMQ workers (Docker, same image)                │
│  ├── Centrifugo (Docker)                                │
│  └── Cerbos embedded (in-process in NestJS)             │
└─────────────────────────────────────────────────────────┘
                       │
                       │  Timeweb private network
                       ▼
┌─────────────────────────────────────────────────────────┐
│ Timeweb VPS "data-prod"                                 │
│  ├── PostgreSQL 17 (Docker)                             │
│  │    └── extensions: pgvector, pg_trgm, pg_partman,    │
│  │       pg_cron, pg_stat_statements                    │
│  ├── Redis 7+ (Docker)                                  │
│  └── pgbackrest (Docker cron) → repo1 Timeweb (below)   │
└─────────────────────────────────────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────────────┐
│ Timeweb Object Storage (S3-compat)                      │
│  ├── pgbackrest repo1 (encrypted, Object Lock)          │
│  ├── User uploads (via ADR-0002 §8)                     │
│  └── AI pipeline artefacts                              │
└─────────────────────────────────────────────────────────┘
  + offsite pgBackRest repos (§2.4): repo2 IDrive e2 SG2 (via the BBM relay),
    repo3 Onidel Sydney
```

**Network isolation:**

- Data-VPS has no public IP in production (Timeweb private network only).
- Postgres/Redis bound to private interface.
- Staging environment — separate VPS of the same layout (or one data-VPS with two Docker network namespaces; to be decided separately during v1 cost estimate).

---

## 9. Architectural qualities

| Quality                        | v1                             | v2                            | v3                               |
| ------------------------------ | ------------------------------ | ----------------------------- | -------------------------------- |
| Availability SLO               | 99.0% (single-node)            | 99.5% (HA trigger)            | 99.9% (multi-AZ ADR-?)           |
| RTO                            | ≤2 hours (manual restore)      | ≤5 min (Patroni / managed HA) | ≤1 min (synchronous replication) |
| RPO                            | ≤15 min (WAL gap)              | ≤5 min                        | ≤30 sec                          |
| Backup test cadence            | Weekly automated restore-drill | Daily                         | Continuous                       |
| Migration zero-downtime        | Low-traffic window             | pgroll (trigger)              | Required                         |
| Search latency p95             | ≤200ms (PG FTS)                | ≤100ms                        | ≤50ms                            |
| Vector ANN latency p95         | ≤100ms (pgvector HNSW)         | ≤50ms                         | Qdrant (trigger)                 |
| Cache hit rate (course detail) | ≥80%                           | ≥90%                          | ≥95%                             |

---

## 10. Documentation-as-SSOT

### 10.1. Source-of-truth artefacts

- Drizzle schema TS files — single source for DB structure.
- Cerbos policies `policies/*.yaml` — single source for permissions; auto-doc via `cerbos generate documentation` in CI → published to Module README.
- README in `packages/db/` (per ADR-0003 §4) explains: schema, partitioning, backup strategy, extensions list, restore runbook. This README is mandatory reading for any AI session beginning work on the data layer.
- ADR-0003 — for cross-cutting decisions; this spec file — for details.

### 10.2. ERD / schema documentation tooling

**Decision:** **Liam ERD** (https://liambx.com) — open-source TypeScript tool, reads Drizzle schema, generates an interactive HTML ERD.

**Why Liam:**

- Open-source (Apache 2.0), self-hostable.
- Natively supports Drizzle schema as input — no intermediate DBML conversion.
- Interactive viewer (panning, table search, deep links) — better than a static image.
- Auto-deploy via CI: on every merge to `main` → generate ERD HTML → publish to internal docs site (or GitHub Pages, or Notion embed).

**Additional tooling:**

- **Mermaid ER diagram** in `packages/db/README.md` (per ADR-0003 §4) — text-based, human-readable, version-controlled in git, auto-rendered in GitHub/Notion. Generated by a dedicated script from Drizzle schema (or maintained via `drizzle-zero-erd`/community plugin). This is the "text-mode" duplicate for AI agents and code review (Liam HTML is inconvenient to view in a browser during a PR review).
- **SchemaSpy** (optional, post-v1) — Java-based tool, generates HTML docs + statistics **from a live DB** (not from schema files). Useful for verifying "real DB matches the intended schema" and for visualizing index usage / statistics. Runs weekly as a cron job in CI against staging.

**Rejected:**

- **dbdocs.io** / **dbdiagram.io** — cloud-only, RF availability unpredictable, DBML is an intermediate format that duplicates the Drizzle schema.
- **drizzle-kit introspect** alone — only dumps schema to TS, not a human-readable doc.
- **Custom Mermaid generation** — overhead vs Liam.

### 10.3. CI integration

In `.github/workflows/docs.yml` (or equivalent in Gitea Actions):

- On push to `main` → `liam erd build` → HTML artefacts.
- Publish HTML to internal docs host (Timeweb VPS + nginx) or as Notion embed.
- Mermaid auto-update in `packages/db/README.md` (per ADR-0003 §4) via pre-commit hook (or PR bot that pushes the regenerated Mermaid back into the PR).
- ERD diff blocks merge without code review — guardrail against unintentional schema changes.

---

## 11. Open questions (deferred, by priority)

| OQ                                                                      | Review trigger                                                                                                                                                                                                                                                                                                        | When                |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| **OQ-D1.** OLAP store (ClickHouse / TimescaleDB) vs read-replica        | Events ≥10M/day or v3 real-time dashboards                                                                                                                                                                                                                                                                            | v2/v3               |
| **OQ-D2.** 6.2TB legacy archive — migration/cold storage/proxy strategy | Legal review of author agreements + provider TBD                                                                                                                                                                                                                                                                      | After legal Phase 0 |
| **OQ-D3.** Retention duration for partitioned tables                    | **CLOSED 2026-05-18 (DSO-63 #6)** — retention matrix in **ADR-0009 §2.6 + PD-lifecycle design spec §3** (per entity/table). `audit_log` retention 5y. `events_log`, `message_log`, `ai_pipeline_jobs` — fixed in the retention matrix. CI gate `lint-retention` validates that any new PD-bearing table has an entry. | —                   |
| **OQ-D4.** Expand-contract migrations (pgroll)                          | v2 zero-downtime requirement (concurrent users ≥5k 24/7)                                                                                                                                                                                                                                                              | v2                  |
| **OQ-D5.** Cerbos standalone PDP migration                              | v2 hot-reload without redeploy                                                                                                                                                                                                                                                                                        | v2                  |
| **OQ-D6.** Tenant isolation (row-level vs schema-per-tenant)            | First DS Clinic appears (v3)                                                                                                                                                                                                                                                                                          | v3                  |
| **OQ-D7.** Postgres HA (Patroni vs Timeweb managed HA tier)             | v2 99.5% SLO + concurrent ≥10k                                                                                                                                                                                                                                                                                        | v2                  |
| **OQ-D8.** Append-only ledger integrity hash chain                      | If product requires cryptographic immutability (DAO scope)                                                                                                                                                                                                                                                            | DSO-30 v2+          |

---

## 12. Consequences

### Positive

- Single Postgres + single Redis = simple mental model for AI agents, simple deploy, simple backup.
- pgvector + PG FTS in one DB = transactional guarantees on INSERT row + embedding + search index.
- Drizzle TS schema = SSOT — no divergence between ORM and runtime types.
- Cerbos embedded = policies-as-code with tests, no separate PDP service on v1.
- Partitioning from v1 → no retroactive repaint needed; partition pruning keeps retained active/tombstone history manageable without `DROP PARTITION` retention.
- Self-hosted Postgres → unrestricted extensions, full control over tuning, cheaper than managed.

### Negative

- Self-hosted Postgres ops on us: ~80–100 hours/year (backup verification, upgrades, monitoring, patches).
- Single Postgres node v1 = single point of failure. SLO 99.0% permits this, but requires disciplined backup + restore-drill.
- Cerbos in embedded mode = policy update requires redeploy. Mitigation: policies in a dedicated repo/folder, frequent small redeployments acceptable on v1.
- pgvector + PG FTS share I/O with OLTP. Mitigation: read replica for heavy search/vector queries when the trigger fires.
- Single Redis = SPOF for sessions/idem/rl/bull. Addressed by v2 HA trigger.

### Architectural qualities (see §9 for metrics)

| Quality                 | Metric                            | v1             | v3                            |
| ----------------------- | --------------------------------- | -------------- | ----------------------------- |
| Data integrity          | Append-only ledger violation rate | 0 (DB trigger) | 0 + hash-chain verify daily   |
| Recoverability          | Restore-drill pass rate           | ≥95% weekly    | ≥99% daily                    |
| Search relevance        | Manual annotation @5 on sample    | ≥60%           | ≥85% (or Meilisearch trigger) |
| Schema migration safety | Failed migration in prod          | 0 (CI dry-run) | 0 + zero-downtime             |

---

## 13. Next steps

1. Close DSO-27 in Plane with a result comment (artefacts: this spec + ADR-0003).
2. Open dependent tasks: DSO-28 (Frontend), DSO-29 (Mobile) — can start in parallel after DSO-27. DSO-30 (AI/runtime) inherits the pgvector decision from this ADR.
3. Create follow-up tasks in Plane for open questions OQ-D1..OQ-D8 (some tied to v2 milestones, some to product gates).
4. DSO-56 (sandbox webhook) is unblocked.
