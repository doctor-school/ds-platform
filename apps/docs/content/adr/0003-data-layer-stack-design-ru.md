---
title: "DS Platform — Data Layer design [RU]"
description: "1. Primary DB: PostgreSQL 17, self-hosted в Docker на отдельном data-layer VPS. pgBackRest repo1 → Timeweb Object Storage + offsite repo2/repo3..."
lang: ru
---

> **EN:** [`0003-data-layer-stack-design-en.md`](./0003-data-layer-stack-design-en.md) · **RU (this)**

# DS Platform — Data Layer design

**Дата:** 2026-05-13
**Мастер:** репозиторий → `apps/docs/content/adr/0003-data-layer-stack-design-ru.md`
**Автор:** Tech Lead Сидоров
**Связан с:** Plane DSO-27 (`bb877d3b-e922-4d8d-8e7b-9b33b4c941ee`), milestone DSO-24
**Наследует:** ADR-0001 (Identity/Auth/RBAC, hybrid RBAC, IPolicyEngine interface), ADR-0002 (Backend core: NestJS+TS, Zod, REST, BullMQ on Redis, Centrifugo, Timeweb storage/CDN, outbox pattern с consumer-side idempotency)
**Входы:** `outputs/2026-05-12-ds-platform-tech-requirements-digest.md` §3/§4/§8.3/§9.1/§9.3/§9.6, `outputs/2026-05-12-tech-stack-brainstorm-prep.md`, `knowledge-base/documents/ds-platform-components/01-backend.md`
**Выход:** `apps/docs/content/adr/0003-data-layer-stack-ru.md` + входы для DSO-28..31

---

## 0. TL;DR

1. **Primary DB:** PostgreSQL 17, self-hosted в Docker на отдельном data-layer VPS. pgBackRest repo1 → Timeweb Object Storage (daily full, incremental каждые 6 ч, непрерывный WAL) + offsite repo2 (IDrive e2) / repo3 (Onidel) в BBM-owned Object Lock buckets; cipher passphrases — в recovery bundle custodians. Declarative partitioning by month для high-volume таблиц (`ledger`, `audit_log`, `events_log`) c v1, чтобы избежать retroactive repaint.
2. **ORM + Migrations + retained-row lifecycle:** Drizzle ORM (TS schema = SSOT) + drizzle-kit. Ни одна application-owned строка Postgres физически не удаляется; каждое поддерживаемое удаление или истечение использует явный lifecycle `status` + nullable `deleted_at`, а immutable/append-only строки сохраняются. Pgvector first-class через `vector(...)` тип. Сложные миграции (concurrent index, partitioning) — raw SQL внутри drizzle-kit-генерированных файлов.
3. **Policy engine (RBAC):** Cerbos в embedded mode на v1 (`@cerbos/embedded`). Политики в `policies/*.yaml`, версионируются, `cerbos compile --tests` в CI. `IPolicyEngine` из ADR-0002 — тонкая обёртка. Fast-path: in-process fine-grained checks для ≥99% read-запросов; Cerbos вызываем для high-stakes mutations и admin endpoints.
4. **Full-text search:** PostgreSQL FTS (tsvector + russian stemmer) + `pg_trgm` для fuzzy + GIN-индексы. Один store вместо отдельного search-сервиса.
5. **Vector DB:** pgvector в основной Postgres, HNSW индекс. Та же БД, те же backups, тот же deploy.
6. **Cache:** один Redis 7+ instance, keyspace namespacing (`session:`, `idem:`, `rl:`, `bull:`, `cache:`, `jwks:`, `intro:`). AOF everysec + RDB hourly. maxmemory 2GB v1, allkeys-lru.
7. **Облик кластера v1:** один data-layer VPS на Timeweb, два Docker-контейнера (Postgres + Redis), отдельная Docker network, доступ только из API-VPS через приватную сеть Timeweb.
8. **Что НЕ решено и почему OK на v1:** OLAP store (отложен, outbox-pattern из ADR-0002 декаплит emit от destination), 6.2TB legacy архив (отложен — зависит от legal/авторских), retention duration (отложен — партиционирование уже выбрано, retention — knob), expand-contract migrations (отложен — v1 деплои в окно низкой активности), Cerbos standalone PDP (отложен — hot-reload не критичен на v1).

---

## 1. Scope и non-goals

### В scope DSO-27

- Класс primary DB и конкретный движок (Postgres 17).
- Managed vs self-hosted на Timeweb (self-hosted).
- Версия Postgres (17).
- ORM/query-builder (Drizzle).
- Migration tool (drizzle-kit) + стратегия.
- Универсальный retained-row lifecycle-контракт для каждой application-owned строки Postgres.
- Partitioning schema для high-volume таблиц.
- Policy engine (Cerbos embedded) + интеграция с IPolicyEngine из ADR-0002.
- Full-text search engine (PG FTS).
- Vector DB (pgvector).
- Cache layout (один Redis + namespacing).
- Cluster topology v1 (data-layer VPS, Docker, networking).
- Backup + restore strategy (pgBackRest repo1 в Timeweb + offsite repo2/repo3, key custody, restore proof).

### Не в scope DSO-27 (delegated)

- **OLAP store** (ClickHouse / TimescaleDB) — ADR-0004 при триггере.
- **6.2TB legacy архив** — отдельная задача после legal-review.
- **Retention duration** (2/5/10 лет) — отдельное product/compliance решение.
- **Expand-contract migrations** (pgroll) — отдельная задача при v2 zero-downtime requirement.
- **Cerbos standalone PDP migration** — при v2 hot-reload requirement.
- **Object storage детали** (Timeweb S3-compat) — зафиксировано в ADR-0002 §8.
- **DPo / right-to-erasure flow реализация** — DSO-26 архитектурное требование, конкретная реализация — отдельная product задача.
- **Tenant isolation (DS Clinic multi-tenant)** — выбор между row-level scoping и schema-per-tenant — open question §6 OQ-D6, решается при появлении первой clinic.

---

## 2. Primary DB

### 2.1. Класс БД

**Решение:** реляционный, single-engine, single-node v1.

**Сравнение кандидатов:**

| Кандидат                             | Вердикт   | Причина                                                                                                                                                               |
| ------------------------------------ | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PostgreSQL 17**                    | ✅ Выбран | JSON, FK, FTS, declarative partitioning, pgvector, logical replication, AI-friendly, managed-доступен в RF при необходимости                                          |
| MySQL 8 / MariaDB                    | Отвергнут | Слабее JSON, FTS хуже, нет pgvector-equivalent, экосистема Postgres шире для AI                                                                                       |
| CockroachDB / Yugabyte / TiDB        | Отвергнут | Нет managed в RF; self-hosting distributed cluster нерeally для team 1-2; CockroachDB Inc — US sanctions exposure; performance overhead не оправдан на 200→200k users |
| MongoDB / document DB                | Отвергнут | Append-only ledger требует транзакций и joins; document-модель будет переизобретать реляционность                                                                     |
| EventStoreDB / event sourcing native | Отвергнут | Экзотика в РФ, AI пишет хуже, ops complex. Append-only ledger реализуется поверх Postgres                                                                             |

### 2.2. Managed vs self-hosted

**Решение:** self-hosted PostgreSQL 17 в Docker на отдельном data-layer VPS Timeweb.

**Аргументы за self-hosted:**

1. Команда уже self-host'ит Plane, Zitadel, GlitchTip на Timeweb — Postgres incremental, не новая дисциплина.
2. Extensions без провайдер-переговоров (pgvector, `pg_cron`, logical replication, любой кастом для DSO-30 AI-pipeline). Managed-провайдеры обычно ограничивают список расширений allowlist'ом.
3. 152-ФЗ — меньше data-processors; managed = Timeweb становится processor, требует отдельный DPA + аудит.
4. Cost: managed Postgres tier с репликой на Timeweb 5-15k ₽/мес; VPS уже оплачен. На v1 сэкономленные 60-180k ₽/год реальны для startup-фазы.
5. v1 scale tiny (200 users); reliability-премия managed (auto-backup, auto-failover) overkill для 99.0% SLO.
6. No vendor lock-in: переезд между Timeweb / Selectel / on-prem — `pg_dump | psql` или PITR-restore.

**Что мы теряем:**

- Backup discipline на нас (~6-10 часов setup, ~2 часа/квартал поддержки).
- Major version upgrade раз в год — 4-8 часов наших.
- v2 HA-требование (99.5%) сложнее — Patroni + etcd 3-node cluster vs managed checkbox.

**Митигация:**

- pgbackrest конфиг как код в репо, restore-drill еженедельно автоматизирован.
- Major upgrade — отдельное запланированное окно раз в 1-1.5 года.
- v2 HA — отдельный ADR (триггер 99.5% + concurrent ≥10k).

### 2.3. Версия

**Решение:** PostgreSQL 17 (pin minor в Docker tag, например `17.4-bookworm`).

**Аргументы за 17 (vs 16):**

1. **Logical replication failover** для replication slots и `pg_createsubscriber` tool — релевантно для будущего fan-out в ClickHouse (v2/v3 DWH).
2. **Incremental backups в pg_basebackup** — упрощает backup-стратегию.
3. **Vacuum memory-efficient** — значимо для 150M ledger records/мес.
4. **JSON_TABLE + SQL/JSON path** — лучше для events_log queries с JSONB payload.
5. Extension compatibility — pgvector, pgbackrest, pg_cron, pg_partman — все совместимы с 17 на 2026-05.

**Аргументы против 18:**

- Released Sep 2025, ~8 месяцев в проде на 2026-05 — early adopter risk на single team, patch releases ещё стабилизируются. Премии нет.

### 2.4. Backup + restore — canonical topology (single source of truth)

Этот раздел — **single source of truth** для backup-стратегии; `engineering-readiness §4` ссылается сюда, не дублирует. Операционный runbook — key custody, recovery bundle, restore — `infra/deploy/RECOVERY.md`; добавление или ротация repo — `infra/deploy/README.md` («Adding or rotating an offsite pgBackRest repo», «repo2 through the tunnel»); сама политика — `infra/deploy/compose/data-prod/pgbackrest/pgbackrest.conf` + `crontab`.

**Решение:** pgBackRest с тремя независимыми зашифрованными репозиториями — **repo1** в Timeweb Object Storage (primary, РФ) и два **offsite**-repo у зарубежных провайдеров в BBM-owned Object Lock buckets, **repo2** (IDrive e2 SG2) и **repo3** (Onidel Sydney), — у каждого свой cipher passphrase. Passphrases хранятся только в `data.env` data-бокса и в age-зашифрованном **recovery bundle** custodians. Restore доказывается автоматическим drill.

**Топология:**

| Repo                | Локация                                                                                                                             | Расписание (MSK)                                                                                                | Retention                        | Immutability                                  | Цель                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------- | --------------------------------------------- | ----------------------------------------------------------- |
| **repo1**           | Timeweb Object Storage (РФ, S3-compat; bucket в `infra/deploy/terraform/s3.tf`)                                                     | full ежедневно 02:30; incremental каждые 6 ч (00/06/12/18); асинхронный WAL archiving (`archive_timeout` 5 мин) | 7 fulls                          | versioning + Object Lock `COMPLIANCE`, 8 дней | PITR; RTO ≤2 ч, RPO ≤15 мин                                 |
| **repo2** (offsite) | IDrive e2 SG2, bucket `bbm-ds-pgbackrest`; доступ через SSH-forward via BBM relay host, так как IDrive отбрасывает RU source-адреса | full воскресенье 04:30; incremental пн–сб 04:30; WAL pusher каждую минуту                                       | 35 дней (по времени)             | Object Lock `GOVERNANCE`, 30 дней             | disaster isolation на уровне провайдера и юрисдикции        |
| **repo3** (offsite) | Onidel Sydney (Ceph RGW), bucket `bbm-ds-pgbackrest`                                                                                | как repo2                                                                                                       | 35 дней (по времени)             | Object Lock `COMPLIANCE`, 30 дней             | disaster isolation на уровне провайдера и юрисдикции        |
| **Recovery bundle** | `recovery-bundle/<box>/` в bucket repo1 и в каждом включённом offsite bucket                                                        | еженедельно `recovery-bundle`; ежедневно `recovery-check`                                                       | 90 дней (lifecycle bucket repo1) | как у bucket, где лежит                       | custody всех незаменимых ключей, включая cipher passphrases |

repo3 работает с 2026-11-30; механизм repo2 смержен, его включение идёт в #4328. Offsite repo N включён, только пока `data.env` содержит все четыре его имени (`PGBACKREST_REPON_S3_KEY` / `_S3_KEY_SECRET` / `_S3_ENDPOINT` / `_CIPHER_PASS`).

**Почему так:**

- **Same-provider backup не даёт disaster isolation** — банкротство Timeweb или regulatory block унесёт и primary, и backup. Offsite-repo стоят у двух зарубежных провайдеров, так что outage или потеря одного оставляет offsite-копию.
- **За рубежом, но ключи никогда рядом с ciphertext.** Решение владельца от 2026-11-04 разрешает хранить зашифрованные backups за рубежом на риске владельца при одном обязательном условии: ключ расшифровки **никогда** не хранится у зарубежного провайдера, **никогда** в том же аккаунте, что ciphertext, и **никогда** внутри bundle или bucket, который он открывает. Без ключа ciphertext — нечитаемый набор файлов, а не персональные данные.
- **Object Lock на каждом bucket**, так что скомпрометированный ключ бокса не может стереть историю. 35 дней offsite fulls означают, что любой backup, удаляемый `expire`, старше 30-дневного lock, поэтому `expire` никогда не встречает заблокированный объект.
- **Outage offsite-repo никогда не останавливает repo1.** `pgbackrest.conf` описывает только repo1, с асинхронным archiving. `archive_command` PostgreSQL отправляет каждый WAL-сегмент в repo1 и лишь затем копирует его в отдельный spool каждого включённого offsite-repo; `wal-offsite-push.sh` в sidecar отправляет каждый spool синхронным `archive-push` под собственным конфигом этого repo (#4298). Нативный multi-repo push pgBackRest не используется: в 2.60 один упавший repo останавливает отправку во все. За пределом spool (512 сегментов = 8 GiB на repo) самые старые сегменты отбрасываются и записываются в gap-маркер, а PITR на этом repo возобновляется с его следующего backup. Доказано `pgbackrest-offsite-proof.yml`.
- **Владение.** Offsite buckets и аккаунты — versioning, Object Lock, lifecycle — принадлежат инфраструктурному репозиторию BBM; DS-бокс только пишет в них, своим S3-ключом на каждый repo. Мониторинг BBM (alert group `s3-backups-ds`) следит за свежестью backups.

**Key custody:**

- У каждого repo свой AES-256-CBC passphrase, `PGBACKREST_REPO{1,2,3}_CIPHER_PASS` в `data.env` на ds-data-prod; после `stanza-create` его нельзя сменить. Offsite passphrases генерируются на боксе и никогда не существуют у провайдера этого repo или в его аккаунте.
- **Recovery bundle** (`infra/deploy/RECOVERY.md` §2): Actions `recovery-custody.yml` еженедельно запускает `recovery-bundle` — каждый prod-бокс стримит свои `/etc/ds-platform/*.env` в `age`, зашифрованные минимум на двух custodian recipients (`infra/deploy/recovery/custodians.txt`), и любая одна identity его открывает, — и ежедневно `recovery-check`, который сравнивает live fingerprints ключей с последним manifest (`MATCH` / `MISMATCH` / `STALE` / `MISSING`). Тот же ciphertext кладётся в bucket repo1 и в каждый включённый offsite bucket, так что restore без Timeweb начинается с offsite-копии. Ни бокс, ни CI job, ни агент не держат identity; каждый custodian раз в квартал делает test decrypt.
- В backup-пути нет ни Vault, ни отдельной key-VM, ни HSM. Открытый custody gap: обе текущие identity принадлежат владельцу, пока не добавлен второй custodian (#3953).

**Crypto-shred keys (ADR-0009 §5)** живут в key store ADR-0009, вне любых database backups:

| Ключ                            | Custody                                                                                                        | Retention                                    | Цель                                            |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ----------------------------------------------- |
| **Общий per-subject DEK**       | key store ADR-0009 §5; Postgres `subject_keys` сохраняет только opaque key reference                           | until erasure                                | crypto-shred at erasure (ADR-0009 §2.5 + §5)    |
| **Per-audit-row retention DEK** | key store ADR-0009 §5; Postgres `audit_retention_keys` сохраняет только reference + expiry + zeroization state | законный срок строки (5y для `audit_ledger`) | crypto-shred at term; key tombstone сохраняется |

Общий DEK per subject шифрует неисключённые sensitive fields; его уничтожение делает их нечитаемыми во всех database backups. Identifying audit fields используют изолированный per-row retention DEK и не расшифровываются общим ключом.

**Restore proof (`infra/deploy/RECOVERY.md` §3):**

- Автоматический изолированный restore drill — Actions `prod-observe.yml`, verb `rehearse-restore`: восстанавливает последний backup repo1 в одноразовую копию на ds-data-prod (восстановленные ПД остаются в РФ) и проверяет, что WAL-сегмент, форсированный после backup, проигран из архива. Вместе со сравнением bundle-equals-live, которое делает custodian, это доказывает, что passphrase из bundle открывает репозиторий.
- Restore только из offsite-repo (RECOVERY §3.6): та же процедура под конфигом, знающим только repo N, начиная с копии bundle из этого repo. Тот же путь, через PITR restore, прогоняется в `pgbackrest-offsite-proof.yml`.
- Restore после подмены репозитория (RECOVERY §4.1) и полный путь потери хоста (RECOVERY §4).
- Fresh-host DR drill, квартальный drill и backup-алерты отслеживаются в #3671.

**Erasure SLA compatibility:** уничтожение общего per-subject ключа в key store ADR-0009 §5 делает неисключённые encrypted PD нечитаемыми **сразу** в live DB и любом database backup; устаревший opaque reference не может воскресить уничтоженный ключ. Законное исключение `audit_ledger` использует отдельный per-row retention key, читаемый только через compliance-путь до срока и уничтожаемый после него. Все доменные, evidence и key-tombstone строки сохраняются по §3.6. Это соблюдает 30-дневный срок 152-ФЗ ст. 14 для неисключённых PD, не ломая обязательное audit-retention.

**RTO/RPO цели:**

- v1: RTO ≤2 часа (manual restore), RPO ≤15 мин (WAL gap).
- v2 (после HA-триггера): RTO ≤5 мин (Patroni failover или managed HA), RPO ≤5 мин.
- v3: RTO ≤1 мин, RPO ≤30 сек — требует synchronous replication, отдельный ADR.

### 2.5. Partitioning

**Решение:** declarative partitioning by month c v1 для high-volume таблиц.

**Партиционируемые таблицы:**

| Таблица            | Partition by                  | Причина                                                                                                                                                          |
| ------------------ | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ledger`           | `RANGE (created_at)`, monthly | Append-only доказательная история, потенциальный рост к v3; partition pruning ускоряет user-history queries; партиции никогда не удаляются retention-механизмом  |
| `audit_log`        | `RANGE (created_at)`, monthly | ADR-0001 §1 audit-log требование, append-only                                                                                                                    |
| `events_log`       | `RANGE (created_at)`, monthly | Самый волатильный поток (presence, view ticks, gameplay events); месячная партиция = операционно удобный окно                                                    |
| `message_log`      | `RANGE (sent_at)`, monthly    | Журнал писем/SMS/push, отправленных человеку (дизайн ADR-0016 §2.22); партиции не удаляются, стирание аккаунта оставляет строки и обнуляет `provider_message_id` |
| `ai_pipeline_jobs` | `RANGE (created_at)`, monthly | Архивные job-записи + ссылки на артефакты в object storage                                                                                                       |

**Не партиционируем v1:** `users`, `courses`, `lessons`, `progress` — небольшие, FK-связаны с многим, partition overhead не окупается до >10M записей в таблице.

**Управление партициями:**

- `pg_partman` (как Postgres extension) — автоматическое создание новых партиций. **Drop-маска остаётся выключенной** по retained-row инварианту; observability управляет capacity и index planning, а не удалением строк или партиций.
- Создание партиций — `pg_partman` BGW + premake = 2-3 месяца вперёд.
- `pg_cron` оставляем для других recurring tasks.

**Retention — закрыто 2026-05-18 (DSO-63 #6): см. ADR-0009 §2.6 + PD-lifecycle design spec §3.**

Retention matrix per table — в `packages/db/src/schema/pd/retention.ts` (TS-объект, CI-validated). Каждая таблица с PD имеет: legal basis, retention period, erasure mechanism, audit exception, owner. Retention — это lifecycle/value-erasure решение, а не физическое удаление строк: data-bearing `DROP PARTITION` запрещён для каждого application-owned stream (§3.6).

- `audit_log` retention — читаемые encrypted PD в течение **5y** (152-ФЗ + НК РФ + medical compliance), затем crypto-shred PD с сохранением неперсональной hash-chain строки (ADR-0009 §2.4). Follow-up #383 отвечает за term crypto-shred и regression guard, сохраняющий `partman.part_config.retention` незаданным для `audit_ledger`; его партиции удалять нельзя.
- `events_log`, `message_log`, `ai_pipeline_jobs` retention — определяется в retention matrix.
- Observability с v1: alerts на размер каждой партиционируемой таблицы (Loki + Grafana из engineering-readiness spec) — сохраняется как backup-safety net.

### 2.6. Extensions

**Включаем v1:**

- `pgvector` — vector search.
- `pg_trgm` — fuzzy search (LIKE с триграммами).
- `pg_partman` — partition management.
- `pg_cron` — scheduled SQL jobs.
- `pg_stat_statements` — observability (slow queries).
- `pgaudit` — на рассмотрение, если ADR-0001 audit-requirements не закрыть на app-уровне.

**Образ — `pgvector` + `pg_partman` встроены (#369).** Data layer не запускает «голый» upstream-тег: `infra/dev-stand/postgres/Dockerfile` расширяет `pgvector/pgvector:pg17` пакетом `postgresql-17-partman`, и этот единственный Dockerfile — источник образа **и** для dev-stand (compose собирает его), **и** для prod (deploy-пайплайн собирает и пушит в registry — engineering-readiness data-layer plan), так что оба расширения присутствуют во всех окружениях. `pg_cron` / `pg_stat_statements` добавляются в тот же образ при появлении их потребителей.

**Russian FTS dictionary** — встроен в Postgres (`russian` text search configuration), включаем без дополнительной установки.

### 2.7. Append-only ledger pattern

**Решение:** поверх обычной таблицы Postgres, не отдельный event-store engine.

**Контракт `ledger`:**

- PK = UUID v7 (timestamp-ordered, лучше для индексов чем UUID v4).
- `event_id` UNIQUE — антифрод-дедуп на уровне БД (idempotent ingest для mobile offline sync — digest §5; см. ADR-0005 mobile sync).
- `created_at` NOT NULL, partition key.
- `INSERT`-only. UPDATE и DELETE запрещены на уровне DB trigger + ORM-layer guard. Корректировки — компенсирующие записи.
- Integrity hash chain (опционально v2): каждая запись хранит `prev_hash` = hash(prev row); ежедневный cron проверяет целостность цепочки. На v1 — append-only + UNIQUE event_id достаточно.

**Аналогично `audit_log` / `audit_ledger`** — те же правила, разные columns.

**`audit_ledger` (auth-audit ledger, §6) как реализовано:** таблица нативно `PARTITION BY RANGE (created_at)` — помесячные партиции (`audit_ledger_yYYYY_mMM`) плюс партиция `DEFAULT` — страховка «никогда не потерять audit-запись» для любого timestamp вне предсозданного диапазона. Нативное декларативное партиционирование требует включать ключ партиции в **каждое** unique/primary-key ограничение, поэтому PK составной `(id, created_at)`, а unique по `event_id` — составной `(event_id, created_at)`. Уникальность `event_id` тем самым **ограничена в пределах помесячной партиции**, а не глобальна: гарантия дедупа — «нет двух строк с одинаковыми `event_id` И `created_at`», что в точности соответствует идемпотентному повторному ingest, несущему исходный timestamp события. Остаточный зазор — повторный ingest, попадающий в другую партицию, чем оригинал (ретрай на границе месяца либо повтор с заново сгенерированным `created_at`) — допустимая маловероятная дублирующая audit-строка. Ledger — доказательный append-журнал, а не correctness-critical dedup-ключ, поэтому для v1 это приемлемо; глобально уникальный `event_id` потребовал бы либо непартиционированной таблицы (теряем сценарий partition pruning и обслуживания), либо ключа партиции на UUIDv7, со-выведенного из `event_id` (отложено вместе с остальной работой по UUIDv7 v2, DSO-30). Append-only триггер навешен на партиционированный родитель и каскадирует на все партиции (PG17 BEFORE ROW). DDL партиций ведётся вручную в drizzle-миграции (drizzle не моделирует `PARTITION BY`, §3.4); предсозданные месяцы 2026-2027 — фиксированный буфер, который `pg_partman` адаптирует (adopt), а не пересоздаёт. **Автосоздание партиций теперь поставляется на v1** (#136): миграция `0004_audit_ledger_partman.sql` устанавливает `pg_partman` в выделенной схеме `partman` и регистрирует родителя через `partman.create_parent` (control `created_at`, помесячный RANGE, premake 3, `automatic_maintenance := on`, `infinite_time_partitions := true`); `p_default_table := false` и `p_start_partition := '2028-01-01'`, так что ручной буфер + `audit_ledger_default` сохраняются, а управляемая partman цепочка начинается с верхней границы буфера. BGW (`shared_preload_libraries = 'pg_partman_bgw'`, GUC-и per-env) выполняет `run_maintenance`, держа ~3 месяца пустых партиций впереди живого края — без внешнего cron. Предусловие закрыто первым: образ data-layer содержит `pg_partman` (#369; `infra/dev-stand/postgres/Dockerfile`, dev-stand + prod). **Отложенными до #383** остаются term crypto-shred и regression guard для retained-row контракта retention-матрицы ADR-0009. Никакая drop-маска не может удалять партиции `audit_ledger`, а `partman.part_config.retention` остаётся намеренно незаданным.

---

## 3. ORM + Migrations

### 3.1. Решение

- **ORM/query-builder:** Drizzle ORM
- **Migration tool:** drizzle-kit

### 3.2. Почему Drizzle

| Критерий             | Drizzle                                           | Prisma                                                       | TypeORM                                         |
| -------------------- | ------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------- |
| Partitioning support | ✅ Native (можно писать `pgTable` с partition-by) | △ Через `migration.sql` raw escape                           | △ Через `@Entity` с лимитациями                 |
| pgvector             | ✅ First-class `vector(...)` type                 | △ Preview-flag + workarounds                                 | ❌ Нет                                          |
| Doc-as-SSOT          | ✅ TS-schema = единственный источник              | △ Отдельный `.prisma` DSL + codegen в TS                     | △ Декораторы внутри классов                     |
| Runtime overhead     | ✅ Zero (просто SQL builder + drivers)            | ❌ Query Engine binary +30MB                                 | ✅ Zero                                         |
| AI-friendly          | △ Минимальный API, AI пишет через 2-3 примера     | ✅ Огромный датасет, но AI часто пишет outdated 2.x паттерны | ❌ AI часто пишет 0.2 legacy, не работает в 0.3 |
| NestJS integration   | ✅ Native через providers                         | ✅ Через `nestjs-prisma`                                     | ✅ Через `@nestjs/typeorm`                      |
| Maturity             | △ Стабилен с 2024, активная разработка            | ✅ Зрелый, в проде >5 лет                                    | △ В maintenance-mode 0.3                        |

**Главное:** наша схема не CRUD-heavy, а ledger + audit + events с месячными партициями. Prisma на этом ломается через `migration.sql` raw escape — теряем declarative gain. Drizzle SQL-first wins.

### 3.3. Schema organization

- `packages/db/src/schema/` — TS-файлы по доменам (`users.ts`, `courses.ts`, `ledger.ts`, ...). Master location per ADR-0003 §4.
- Каждый файл экспортирует `pgTable` definitions, indexes, foreign keys.
- Один `packages/db/src/schema/index.ts` re-export'ит всё.
- Drizzle infer type'ы: `type User = typeof users.$inferSelect`, `type NewUser = typeof users.$inferInsert`.
- Zod-схемы для request/response (из ADR-0002) — отдельно, не дублируют Drizzle-схемы, но генерируются через `drizzle-zod` где возможно.

### 3.4. Migrations workflow

- `drizzle-kit generate:pg` — diff между TS-schema и `__drizzle_migrations` метатаблицей → SQL-файл в `apps/api/drizzle/`.
- SQL-файлы committed в репо, human-editable (для concurrent index, partition management, RLS).
- `drizzle-kit migrate` (или `drizzle-orm migrator`) применяет в порядке нумерации.
- В CI — migration dry-run против staging БД перед merge в `main`.
- Production deployment — миграция запускается отдельным job step ДО redeploy API; rollback стратегия — backward-compatible миграции (новые колонки `NOT NULL DEFAULT` + nullable cleanup на следующем релизе).

### 3.5. Известные ограничения и митигация

- **Drizzle-kit не делает expand-contract автоматически.** Митигация v1: деплои в окно низкой активности (200 users — терпимо); destructive миграции вручную split'им на 2 релиза (add new column / backfill / drop old).
- **OQ-D4 (open question):** при v2 zero-downtime requirement — рассмотреть pgroll поверх drizzle-kit для destructive миграций.

### 3.6. Retained-row lifecycle-контракт Postgres

Следующие правила нормативны для каждой application-owned строки Postgres, включая доменные сущности, связи и операционные записи. Удаляемая/истекающая строка имеет lifecycle `status` + nullable `deleted_at`; immutable/append-only строка явно объявляет, что удаление не поддерживается.

1. **Без физического удаления.** Application services, admin-workflows, automated retention jobs, repositories и data migrations не удаляют application-owned строки физически. `DELETE`, `TRUNCATE`, data-bearing `DROP TABLE` / `DROP PARTITION` и эквивалентные cascade-пути запрещены. Удаление или истечение — state transition, которая в одной транзакции переводит lifecycle `status` в inactive/removed/expired value и устанавливает `deleted_at = now()`.
2. **Восстановление явно.** Если домен разрешает восстановление, команда валидирует транзицию, очищает `deleted_at` и выбирает допустимый активный статус. Soft-deleted строка не становится видимой лишь потому, что запрос забыл условие.
3. **Контракт чтения.** Default product и operational repositories фильтруют `deleted_at IS NULL`. Historical/audit/legal repositories включают tombstones через отдельно названный method. Partial indexes обслуживают active-row path; тесты покрывают active, deleted и restored states.
4. **Связи и операционные строки — тоже записи.** Join-строки следуют тому же lifecycle; отвязка сущностей soft-delete'ит строку связи. Единственное исключение — строка, которая только связывает событие с хранимым файлом (`event_programme_files`, `event_photos`): она удаляется, потому что сохранённая держала бы файл вечно (ADR-0016 design §2.18, §2.21). Sessions, idempotency keys и queue leases переходят в expired/retired state вместо удаления; telemetry/evidence streams остаются append-only. Все application-owned foreign keys используют `RESTRICT`/`NO ACTION`; `ON DELETE CASCADE` запрещён.
5. **Идентификаторы долговечны.** Primary IDs, public slugs и исторические связи остаются зарезервированными после soft-delete. Переиспользование требует отдельного явного решения, потому что может переписать историю и сломать внешние ссылки.
6. **Стирание PD ортогонально.** ADR-0009 стирает/null'ит/заменяет/crypto-shred'ит чувствительные значения в сохранённой строке и фиксирует lifecycle timestamp. Читаемый PD payload за `deleted_at` не исполняет erasure request.

Правило относится к application-owned данным Postgres. Эфемерные Redis-ключи и provider-managed temporary state продолжают жить по собственным TTL-контрактам, потому что это не строки Postgres; они не должны становиться альтернативным хранилищем retained domain truth.

---

## 4. Policy engine (RBAC)

### 4.1. Решение

**Cerbos в embedded mode на v1.**

- Embedded SDK: `@cerbos/embedded` для Node.
- Политики компилируются в bundle при build → выполняются in-process в Node, sub-ms latency.
- Hot-reload — через redeploy (приемлемо на v1).
- Standalone PDP — open question OQ-D5, триггер v2.

### 4.2. Почему Cerbos

| Кандидат             | Подходит  | Причина                                                                                                                                                   |
| -------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cerbos**           | ✅        | Специализирован под AuthZ, YAML+CEL (AI-friendly), decision audit log из коробки, single Go-binary, test framework для политик, hot-reload, embedded mode |
| OPA                  | Отвергнут | General-purpose, Rego синтаксис сложнее YAML, AI пишет хуже, не специализирован под AuthZ                                                                 |
| OpenFGA / SpiceDB    | Отвергнут | Zanzibar-like ReBAC избыточен для 9 ролей × 20-30 объектов; добавит граф-моделирование без необходимости                                                  |
| SQL-based в Postgres | Отвергнут | Проверки авторизации размазаны по коду, audit недетерминированный, миграция политик = миграция БД                                                         |
| Casbin               | Отвергнут | Зрелый, но AI пишет хуже Cerbos YAML, экосистема меньше                                                                                                   |
| Самописное в TS      | Отвергнут | Fine-grained + object-level + multi-role быстро превращается в спагетти                                                                                   |

### 4.3. Архитектура интеграции

```
[ NestJS Guard ]
       │
       ▼
[ IPolicyEngine (interface from ADR-0002) ]
       │
       ├── v1: CerbosEmbeddedPolicyEngine (@cerbos/embedded)
       └── v2+: CerbosRemotePolicyEngine (@cerbos/grpc → PDP sidecar)
```

### 4.4. Политики

- **Расположение:** `policies/*.yaml` в репо, версионируются как код.
- **Структура:** одна политика на ресурс (например, `policies/course.yaml`, `policies/ledger.yaml`).
- **Тесты:** `cerbos compile --tests` запускается в CI как build step; покрытие политик тестами — required CI gate.
- **PR-процесс:** изменение политики = код-ревью обязательно (хотя бы AI-reviewer на v1 + human на high-stakes ресурсах).

### 4.5. Fast-path для read-запросов

Cerbos call для каждого read-запроса добавит несколько-ms latency × ≥99% запросов = плохая API p95.

**Стратегия two-tier (симметрично с ADR-0001 JWT/introspection two-tier):**

- **Read-paths + low-stakes write** — `roles[]` из JWT принципала достаточно для guard'а; in-process check без Cerbos.
- **High-stakes mutations** (payments, AU withdrawal, role-change, admin mutations, PII export) — Cerbos вызывается, fine-grained policy + object-level attributes.

Классификация endpoints — explicit per-route decorator (`@PolicyCheck('cerbos')` vs default in-process).

---

## 5. Full-text search

### 5.1. Решение

**PostgreSQL FTS** (tsvector + russian stemmer + GIN-индексы) + `pg_trgm` для fuzzy на v1.

### 5.2. Почему

- Контент v1 = курсы, уроки, глоссарий, клинические кейсы. Объём = сотни-тысячи документов, v3 = десятки тысяч. Postgres FTS справится до 10M+ документов без проблем.
- Русский морфологический stemmer встроен (`russian` text search configuration).
- Нет отдельного сервиса = нет sync overhead, нет дублирования backups.
- AI отлично пишет SQL FTS.

### 5.3. Схема

```sql
ALTER TABLE courses ADD COLUMN search_tsv tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('russian', coalesce(title,'')), 'A') ||
    setweight(to_tsvector('russian', coalesce(description,'')), 'B') ||
    setweight(to_tsvector('russian', coalesce(tags,'')), 'C')
  ) STORED;

CREATE INDEX courses_search_idx ON courses USING GIN (search_tsv);
```

`pg_trgm` для fuzzy / typo-tolerance — отдельный GIN-индекс по полю с `trigram_ops`.

### 5.4. Триггер пересмотра на Meilisearch

UX-метрика (admin-аналитика с v1):

- relevance@5 <60% (manual annotation на sample queries), или
- bounce rate на поиске >40%.

В этом случае Meilisearch как отдельный сервис, sync через outbox-pattern из ADR-0002 (тот же outbox для других destinations).

---

## 6. Vector DB

### 6.1. Решение

**pgvector в основной Postgres**, HNSW индекс.

### 6.2. Почему

- AI content pipeline (DSO-30) на v2-v3 — embeddings для рекомендаций уроков/курсов, semantic search по глоссарию/кейсам. Объём: десятки тысяч документов × embedding 1536-dim = до 100M float'ов = манагеабельно в Postgres.
- Drizzle первоклассно поддерживает: `vector('embedding', { dimensions: 1536 })`.
- Одна БД = одни backups, один deploy, один transaction-boundary при INSERT строки + embedding.
- HNSW индекс в pgvector 0.7+ быстрый.

### 6.3. Альтернатива и триггер

**Qdrant standalone** — когда:

- vector count >5M (на текущей оценке достижимо к v3), или
- ANN p95 >100ms (зависит от tuning HNSW `m`/`ef_construction`).

В этом случае — отдельный Qdrant-инстанс на data-layer VPS, sync через outbox.

---

## 7. Cache + Redis responsibilities matrix

Redis несёт только cache + Centrifugo presence + BullMQ best-effort jobs; критичные concerns (idempotency keys, critical jobs) живут в Postgres (ADR-0003 §8), session state — в IdP (ADR-0001 §6). Single Redis благодаря этому не multi-purpose SPOF — полная responsibilities matrix в ADR-0003 §8.

### 7.1. Решение

Один Redis 7+ instance для **volatile concerns only**. Durable concerns (idempotency keys, critical jobs, audit log, PD) — в Postgres. Session state — в IdP, не в нашем Redis.

### 7.2. Responsibilities matrix (durability classes)

| Concern              | Storage                             | Namespace / Table                            | Durability  | TTL                      | Failure behavior                       |
| -------------------- | ----------------------------------- | -------------------------------------------- | ----------- | ------------------------ | -------------------------------------- |
| Application cache    | Redis                               | `cache:course:<id>`, `cache:lb:global`, etc. | volatile    | 5-15 min                 | Re-fetch from Postgres                 |
| Rate limiting        | Redis                               | `rl:<bucket>:<id>`                           | volatile    | окно (15 мин / час)      | Reset window (acceptable)              |
| OIDC nonces / PKCE   | Redis                               | `oidc:<state>`                               | volatile    | ≤5 min                   | Re-issue (acceptable)                  |
| JWKS cache           | Redis                               | `jwks:<kid>`                                 | volatile    | 10 min                   | Re-fetch (acceptable)                  |
| Introspection cache  | Redis                               | `intro:<jti>`                                | volatile    | 60 s                     | Re-fetch (acceptable)                  |
| Non-critical jobs    | Redis (BullMQ)                      | `bull:<queue>:*`                             | best-effort | per-job                  | At-least-once retry policy             |
| **Idempotency keys** | **Postgres**                        | `idempotency_keys` (UNIQUE)                  | **durable** | 24h active; row retained | n/a                                    |
| **Critical jobs**    | **Postgres outbox + BullMQ worker** | `job_outbox` + `bull:critical:*`             | **durable** | retained until completed | Replay from outbox after Redis restart |
| **Session state**    | **IdP** (ADR-0001 §6)               | IdP's DB                                     | durable     | refresh-token TTL        | IdP handles                            |
| Audit ledger, PD     | Postgres                            | per ADR-0003 §6 + ADR-0009 retention matrix  | durable     | per ADR-0009 §2.6        | n/a                                    |

### 7.3. Конфиг (Redis)

- Redis 7+ (pin patch-version в Docker tag).
- `maxmemory: 2GB` v1, scale-up по мониторингу.
- Per-namespace eviction policy:
- `cache:*` → `allkeys-lru` (стандарт для cache).
- `oidc:*`, `intro:*`, `jwks:*` → `volatile-lru` (TTL-bound).
- `bull:*` → `noeviction` (job loss недопустим даже для non-critical).
- `rl:*` → `allkeys-lru` (reset acceptable).
- **Persistence:** AOF `appendonly yes appendfsync everysec` + RDB daily snapshot.
- **Backup:** Redis RDB snapshot → Timeweb Object Storage daily (rotation 7d).
- **Health check + alerting:** GlitchTip alert на unplanned restart (входит в HA trigger conditions).
- TLS — для inter-VPS трафика (если в v2 Redis вынесем на отдельный VPS); v1 рядом с API и Postgres = можно без TLS внутри Docker network.

### 7.4. Postgres-side schemas

Новые таблицы в `packages/db/src/schema/`:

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
    idxExpiryLifecycle: index().on(t.status, t.expires_at), // для lifecycle cron + active reads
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

Ежечасный lifecycle-cron `idempotency_keys` (`pg_cron`): `UPDATE idempotency_keys SET status = 'expired', deleted_at = COALESCE(deleted_at, NOW()) WHERE expires_at < NOW() AND deleted_at IS NULL`. Строки сохраняются; active reads требуют `deleted_at IS NULL`.

BullMQ drainer worker — отдельный process, читает `job_outbox WHERE status = 'pending'`, ставит в BullMQ соответствующей queue, помечает `claimed_at`. При retry — увеличивает `attempt`, max attempts из per-kind config.

> **Forward-ref:** полный queue contract — имена очередей, payload-схемы (Zod), retry/backoff/DLQ matrix, idempotency-keys per job-kind, queue→worker привязка, classification critical vs non-critical — см. **`2026-05-18-ds-platform-bullmq-queue-contract-design`**.

### 7.5. HA-trigger (изменён, pre-pilot — DSO-63 #10)

Redis Sentinel / managed HA активируется ПРИ ЛИБО:

- (a) `>1000 active users` (concurrent), ЛИБО
- (b) `>1 unplanned restart за месяц` (фиксируется через GlitchTip alert).

До этого — single-node + AOF + daily RDB backup acceptable. Не ждём v2.

Redis Cluster mode — только если memory >32GB или throughput >50k ops/s — v3 problem.

---

## 8. Cluster topology v1

```
┌─────────────────────────────────────────────────────────┐
│ Timeweb VPS "api-prod"                                  │
│  ├── NestJS API (Docker)                                │
│  ├── BullMQ workers (Docker, same image)                │
│  ├── Centrifugo (Docker)                                │
│  └── Cerbos embedded (in-process в NestJS)              │
└─────────────────────────────────────────────────────────┘
                       │
                       │  приватная сеть Timeweb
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
│  ├── User uploads (через ADR-0002 §8)                   │
│  └── AI pipeline artefacts                              │
└─────────────────────────────────────────────────────────┘
  + offsite pgBackRest repos (§2.4): repo2 IDrive e2 SG2 (via the BBM relay),
    repo3 Onidel Sydney
```

**Сетевая изоляция:**

- Data-VPS не имеет публичного IP в production (только приватная сеть Timeweb).
- Postgres/Redis biнды на private interface.
- Staging environment — отдельный VPS того же layout (или один data-VPS с двумя Docker network namespace'ами; решение отдельно при cost estimate v1).

---

## 9. Architectural qualities

| Качество                       | v1                             | v2                            | v3                               |
| ------------------------------ | ------------------------------ | ----------------------------- | -------------------------------- |
| Availability SLO               | 99.0% (single-node)            | 99.5% (HA-триггер)            | 99.9% (multi-AZ ADR-?)           |
| RTO                            | ≤2 часа (manual restore)       | ≤5 мин (Patroni / managed HA) | ≤1 мин (synchronous replication) |
| RPO                            | ≤15 мин (WAL gap)              | ≤5 мин                        | ≤30 сек                          |
| Backup test cadence            | Weekly automated restore-drill | Daily                         | Continuous                       |
| Migration zero-downtime        | Окно низкой активности         | pgroll (триггер)              | Required                         |
| Search latency p95             | ≤200ms (PG FTS)                | ≤100ms                        | ≤50ms                            |
| Vector ANN latency p95         | ≤100ms (pgvector HNSW)         | ≤50ms                         | Qdrant (триггер)                 |
| Cache hit rate (course detail) | ≥80%                           | ≥90%                          | ≥95%                             |

---

## 10. Documentation-as-SSOT

### 10.1. Source-of-truth артефакты

- Drizzle schema TS-файлы — single source для DB-структуры.
- Cerbos policies `policies/*.yaml` — single source для permissions; auto-doc через `cerbos generate documentation` в CI → выкладывается в Module README.
- README в `packages/db/` (per ADR-0003 §4) объясняет: схему, partitioning, backup-стратегию, extensions list, restore-runbook. Этот README — обязательное чтение для AI-session, начинающей работу с data-layer.
- ADR-0003 — для cross-cutting решений; spec-этот-файл — для деталей.

### 10.2. ERD / schema documentation tooling

**Решение:** **Liam ERD** (https://liambx.com) — open-source TypeScript tool, читает Drizzle schema, генерирует interactive HTML ERD.

**Почему Liam:**

- Open-source (Apache 2.0), self-host'имый.
- Нативно поддерживает Drizzle schema как input — без промежуточной DBML-конвертации.
- Interactive viewer (panning, поиск по таблицам, диплинки) — лучше статичной картинки.
- Auto-deploy через CI: при каждом merge в `main` → generate ERD HTML → publish в internal docs-сайт (или GitHub Pages, или Notion-embed).

**Дополнительные инструменты:**

- **Mermaid ER-диаграмма** в `packages/db/README.md` (per ADR-0003 §4) — текстовая, человекочитаемая, версионируется в git, авто-рендерится в GitHub/Notion. Генерируется отдельным скриптом из Drizzle schema (или поддерживается via `drizzle-zero-erd`/community plugin). Это «text-mode» дубль для AI-агента и code-review (Liam HTML смотреть в браузере неудобно во время PR-ревью).
- **SchemaSpy** (опционально, после v1) — Java-based tool, генерирует HTML-доки + статистика **из живой БД** (не из schema-файлов). Полезен для verification «реальная БД совпадает с задуманной schema» и для visualizing index usage / statistics. Запускается раз в неделю как cron-job в CI против staging.

**Отвергнуто:**

- **dbdocs.io** / **dbdiagram.io** — cloud-only, RF-доступность непредсказуема, DBML — промежуточный формат, дублирует Drizzle schema.
- **drizzle-kit introspect** в чистом виде — только дамп схемы в TS, не human-readable doc.
- **Самописная mermaid-генерация** — overhead vs Liam.

### 10.3. CI integration

В `.github/workflows/docs.yml` (или эквивалент в Gitea Actions):

- При push в `main` → `liam erd build` → артефакты HTML.
- Публикация HTML на internal docs-host (Timeweb VPS + nginx) или в Notion-embed.
- Mermaid auto-update в `packages/db/README.md` (per ADR-0003 §4) через pre-commit hook (или PR-bot который пушит regenerated mermaid обратно в PR).
- Diff в ERD блокирует merge без code review — guard rail против неосознанных schema changes.

---

## 11. Open questions (deferred, по приоритету)

| OQ                                                                    | Триггер пересмотра                                                                                                                                                                                                                                                                                                        | Когда               |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| **OQ-D1.** OLAP store (ClickHouse / TimescaleDB) vs read-replica      | Events ≥10M/день или v3 real-time dashboards                                                                                                                                                                                                                                                                              | v2/v3               |
| **OQ-D2.** 6.2TB legacy архив — стратегия миграции/cold storage/proxy | Legal review авторских договоров + provider TBD                                                                                                                                                                                                                                                                           | После legal Phase 0 |
| **OQ-D3.** Retention duration для партиционированных таблиц           | **CLOSED 2026-05-18 (DSO-63 #6)** — retention matrix в **ADR-0009 §2.6 + PD-lifecycle design spec §3** (per entity/table). `audit_log` retention 5y. `events_log`, `message_log`, `ai_pipeline_jobs` — фиксируются в retention matrix. CI gate `lint-retention` валидирует, что любая new PD-bearing таблица имеет entry. | —                   |
| **OQ-D4.** Expand-contract migrations (pgroll)                        | v2 zero-downtime requirement (concurrent users ≥5k 24/7)                                                                                                                                                                                                                                                                  | v2                  |
| **OQ-D5.** Cerbos standalone PDP migration                            | v2 hot-reload без redeploy                                                                                                                                                                                                                                                                                                | v2                  |
| **OQ-D6.** Tenant isolation (row-level vs schema-per-tenant)          | Появление первой DS Clinic (v3)                                                                                                                                                                                                                                                                                           | v3                  |
| **OQ-D7.** Postgres HA (Patroni vs Timeweb managed HA tier)           | v2 99.5% SLO + concurrent ≥10k                                                                                                                                                                                                                                                                                            | v2                  |
| **OQ-D8.** Append-only ledger integrity hash chain                    | Если product потребует cryptographic immutability (DAO scope)                                                                                                                                                                                                                                                             | DSO-30 v2+          |

---

## 12. Consequences

### Положительные

- Один Postgres + один Redis = простой mental model для AI-агентов, простой deploy, простой backup.
- Pgvector + PG FTS в одной БД = транзакционные гарантии при INSERT строки + embedding + search index.
- Drizzle TS-schema = SSOT — нет divergence между ORM и runtime types.
- Cerbos embedded = policies-as-code с тестами, без отдельного PDP-сервиса на v1.
- Partitioning с v1 → retroactive repaint не нужен; partition pruning удерживает стоимость retained active/tombstone истории без retention через `DROP PARTITION`.
- Self-hosted Postgres → extensions без ограничений, full control над тюнингом, дешевле managed.

### Отрицательные

- Self-hosted Postgres ops on us: ~80-100 часов/год (backup verification, upgrades, monitoring, patches).
- Single Postgres-node v1 = single point of failure. SLO 99.0% это допускает, но требует disciplined backup + restore-drill.
- Cerbos в embedded mode = policy update требует redeploy. Mitigation: policies в отдельном репо/папке, частые мелкие redeploy'и приемлемы на v1.
- pgvector + PG FTS делят I/O с OLTP. Mitigation: read-replica для тяжёлых search/vector запросов когда триггер сработает.
- Один Redis = SPOF для sessions/idem/rl/bull. v2 HA-триггер addresses.

### Архитектурные качества (см. §9 для метрик)

| Качество                | Метрика                           | v1             | v3                             |
| ----------------------- | --------------------------------- | -------------- | ------------------------------ |
| Data integrity          | Append-only ledger violation rate | 0 (DB trigger) | 0 + hash-chain verify daily    |
| Recoverability          | Restore-drill pass rate           | ≥95% weekly    | ≥99% daily                     |
| Search relevance        | Manual annotation @5 on sample    | ≥60%           | ≥85% (или Meilisearch trigger) |
| Schema migration safety | Failed migration in prod          | 0 (CI dry-run) | 0 + zero-downtime              |

---

## 13. Следующие шаги

1. Закрытие DSO-27 в Plane с результирующим комментарием (артефакты: этот spec + ADR-0003).
2. Открытие зависимых задач: DSO-28 (Frontend), DSO-29 (Mobile) — могут стартовать параллельно после DSO-27. DSO-30 (AI/runtime) использует pgvector decision из этого ADR.
3. Создание follow-up задач в Plane для open questions OQ-D1..OQ-D8 (часть привязывается к v2-милстоунам, часть к product gates).
4. DSO-56 (sandbox webhook) разблокирован.
