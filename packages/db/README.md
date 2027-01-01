# `@ds/db`

The DS Platform **data layer** — the **Drizzle ORM** schema (SSOT) plus the
`createDrizzle` connection factory (ADR-0003). **Postgres 17 + pgvector**.
Consumed by `@ds/api`; the schema here is the single source of truth for
migrations (`drizzle-kit` in `apps/api` points at this package's config).

## Public surface

Two subpath exports (see `package.json` `exports`), compiled to `dist/`:

```ts
import { createDrizzle } from "@ds/db"; // connection factory
import * as schema from "@ds/db/schema"; // Drizzle table definitions (SSOT)
```

- `.` — the `createDrizzle` factory (and re-exports), plus the edit-audit registries
  `AUDIT_PD_COLUMNS` / `AUDIT_CAPTURE_ALLOWLIST` (`src/audit.ts`) — the TS mirrors of the
  SQL-side lists baked into the spec-010 `audit_pd_columns()` / trigger-attach migration;
  parity between the two is pinned by an e2e test (`apps/api/test/db/universal-edit-audit.e2e-spec.ts`).
  Also `withAuditContext(db, {actorSub, source}, fn)` (`src/audit-context.ts`, spec-010
  EARS-3/EARS-5) — the transaction wrapper that sets the per-tx `app.actor_sub` / `app.source`
  GUCs (`SET LOCAL`) the capture trigger reads to attribute a `data.*` ledger row; a write that
  skips it degrades to `source = 'db-direct'`, actor NULL (EARS-4).
  And the parent claims `claimEvents` / `claimEventKinds` / `claimProjects` / `claimDirections` /
  `claimOrganisations` (`src/link-parent-claim.ts`, 012-design §3.1): how every link write, an event
  write that changes the kind and a school create take their parent rows — a no-op `UPDATE` that makes
  an overlapping `SERIALIZABLE` lifecycle confirmation abort as 412 `LIFECYCLE_IMPACT_STALE`. A row
  lock is not enough; the file holds the lock order.
- `./schema` — the table/column definitions consumed by migrations and the API.
- `./agent-ro` — the column manifest of the read schema `agent_ro` (`src/agent-ro/manifest.ts`, release-pipeline spec A1): every view column with its class, the `public` tables excluded with their reasons, and the denied `public` source columns. The `NOLOGIN` roles and the schema come from migration `0082_agent_ro_read_schema`; the views — one per `public` table — are a derived layer: `src/agent-ro/views.sql` is their one source, and `scripts/migrate.mjs` (the `drizzle:migrate` / `drizzle:migrate:ci` scripts of `apps/api`) drops them with `src/agent-ro/drop.sql` before the pending migrations and re-creates them after; `apps/api/test/db/agent-ro.e2e-spec.ts` holds the manifest, the views and the role's effective privileges together.

`drizzle.config.ts` is the migration config `@ds/api`'s `drizzle:generate` /
`drizzle:migrate` scripts resolve against.

## Retained-row classification

**ADR-0003 design §3.6** is normative for every application-owned Postgres row:
nothing is ever physically deleted, every application-owned foreign key is
`RESTRICT`/`NO ACTION`, and each table is one of exactly two kinds.

- **Soft-removable / expiring** — carries a lifecycle status column plus a
  nullable `deleted_at`, with a `retired ⇔ deleted_at IS NOT NULL` CHECK (or its
  `expired ⇔ …` equivalent). Removal is the transition, in one transaction;
  restore clears `deleted_at` and returns the row to an active status. Default
  repositories filter on the STATUS column (`record_status = 'active'`) and the
  partial indexes are predicated on the very same expression — Postgres matches a
  partial index against the query's own restriction clauses and will not derive
  one predicate from the other through the CHECK, so the two sides must be
  spelled identically or the index is dead weight.
- **Immutable / append-only** — declares that removal is **unsupported**. These
  tables carry NO lifecycle columns _on purpose_: the absence is the contract, so
  a reader can tell "not yet modelled" from "deliberately unremovable". The only
  write is `INSERT`.

Three lifecycle vocabularies exist, deliberately not merged — `record_status`
(`active | retired`, `src/schema/lifecycle.ts`) for ordinary domain and
relationship rows; `taxonomy_status` / `recording_status`
(`draft | published | retired`) where the entity also has an editorial
publication workflow; and `*_status` (`active | expired`) for the technical
records whose inactive state is an expiry that CLEARS content rather than a
removal. A table's DOMAIN state machine is a separate axis again: `events.state`
(`draft → published → live → ended → hidden`, with the terminal `cancelled`
reached from `draft` or `published`) says where a broadcast is in its life, `events.record_status` says whether the row is part of the live domain at
all — a `hidden` event is a present, readable row.

| Table                          | Class                     | Lifecycle columns                           | Why                                                                                                                                                                                                                                                                                    |
| ------------------------------ | ------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                        | soft-removable            | `record_status` + `deleted_at`              | The identity mirror is referenced by audit, consent, registrations and beats; PD erasure (ADR-0009) empties values on the retained row, it never drops it.                                                                                                                             |
| `events`                       | soft-removable            | `record_status` + `deleted_at`              | A withdrawn broadcast keeps its id and slug so a bookmarked URL can never resolve to a different event (§3.6 rule 5).                                                                                                                                                                  |
| `event_experts`                | soft-removable            | `status` + `deleted_at`                     | Relationship-shaped record (§3.6 rule 4): dropping a speaker from the line-up retires the link, preserving that this expert was announced for this broadcast. Since the 012 EARS-24 cutover it is the only speaker source.                                                             |
| `stream_config`                | soft-removable            | `record_status` + `deleted_at`              | One retained row per event: "no stream any more" is a retirement, and re-configuring is the explicit restore of the same row, never a delete-then-insert.                                                                                                                              |
| `event_kinescope_broadcasts`   | retained                  | none — `state` says it                      | At most one row per event (007 EARS-29): the record of the broadcast in Kinescope, finished with the event and never deleted. No column holds the server or the stream key.                                                                                                            |
| `registrations`                | soft-removable            | `record_status` + `deleted_at`              | Wave 1 has no cancel command, so every row is `active`; the columns exist so cancellation lands as an ordinary transition instead of a future reshape.                                                                                                                                 |
| `event_recordings`             | soft-removable            | `recording_status` + `deleted_at`           | Editorial publication workflow (014) — already conforming.                                                                                                                                                                                                                             |
| `event_polls`                  | soft-removable            | `record_status` + `deleted_at`              | Only a draft poll can be removed (052 EARS-1); an opened one keeps its votes, and a DB CHECK refuses its retirement.                                                                                                                                                                   |
| `event_poll_options`           | soft-removable            | `record_status` + `deleted_at`              | An option replaced in a draft is retired; from the first opening the options never change (052 EARS-1).                                                                                                                                                                                |
| `programme_days`               | soft-removable            | `record_status` + `deleted_at`              | ADR-0016 §2.18 programme of an event.                                                                                                                                                                                                                                                  |
| `programme_sections`           | soft-removable            | `record_status` + `deleted_at`              | As `programme_days`.                                                                                                                                                                                                                                                                   |
| `programme_talks`              | soft-removable            | `record_status` + `deleted_at`              | As `programme_days`.                                                                                                                                                                                                                                                                   |
| `programme_section_moderators` | soft-removable            | `record_status` + `deleted_at`              | A person taken off a section or a talk stays on record.                                                                                                                                                                                                                                |
| `programme_talk_speakers`      | soft-removable            | `record_status` + `deleted_at`              | As `programme_section_moderators`.                                                                                                                                                                                                                                                     |
| `projects`                     | soft-removable            | `taxonomy_status` + `deleted_at`            | Editorial publication workflow (012) — already conforming.                                                                                                                                                                                                                             |
| `experts`                      | soft-removable            | `taxonomy_status` + `deleted_at`            | Structured family/given/patronymic names, nullable unique restrictive `user_id` link, and `content_removed_at`; display name is derived, never stored.                                                                                                                                 |
| `directions`                   | soft-removable            | `taxonomy_status` + `deleted_at`            | The former `topics` row family, renamed in place so id, slug and publication history survive; restore returns the retained row to `draft`.                                                                                                                                             |
| `direction_specialties`        | soft-removable            | `record_status` + `deleted_at`              | Managed direction↔Minzdrav-specialty link; the pair stays unique across retirement and restore updates the same row.                                                                                                                                                                   |
| `direction_adjacency`          | soft-removable            | `record_status` + `deleted_at`              | Managed directed edge between two directions; pair identity, kind and audit history survive retirement.                                                                                                                                                                                |
| `doctor_specialties`           | soft-removable            | `record_status` + `deleted_at`              | 017 LD-1 link row: a re-choice retires the standing row and inserts the new one, preserving prior targeting evidence instead of overwriting it.                                                                                                                                        |
| `event_specialties`            | soft-removable            | `record_status` + `deleted_at`              | #2612 link of an event for `doctors` to its Минздрав specialties: ordered, one active primary; the pair stays unique across retirement and returns in the same row.                                                                                                                    |
| `doctor_workplaces`            | soft-removable            | `record_status` + `deleted_at`              | ADR-0016 §2.1 link row: a workplace the doctor leaves out is retired, so what the old platform said stays readable.                                                                                                                                                                    |
| `memberships`                  | soft-removable            | `revoked_at` (+ `revoked_by`)               | ADR-0016 §2.4 person↔organisation link: revocation is its lifecycle, so there is no `record_status`; a revoked row stays readable.                                                                                                                                                     |
| `idempotency_keys`             | expiring (retained key)   | `status` (`active\|expired`) + `deleted_at` | Expiry CLEARS the payload and keeps the key forever, so a second actor can never re-use a UUID to replay someone else's command — already conforming.                                                                                                                                  |
| `media_cleanup_jobs`           | expiring (retained job)   | `status` (`active\|expired`) + `deleted_at` | Terminal jobs are cleared to id + kind + outcome + timestamps and retained as the record that the obligation was discharged — already conforming.                                                                                                                                      |
| `presence_beats`               | **immutable/append-only** | none — by contract                          | Telemetry stream (§3.6 rule 4). A beat is a measurement of a moment that happened; a removal path would be a way to make sponsor minutes vanish unaudited.                                                                                                                             |
| `participation_outcomes`       | **immutable/append-only** | none — removal unsupported                  | ADR-0016 §2.19 (#4491): the outcome of one registration, one row for each, never removed. A later computation, import or correction by hand changes the row in place; the feature-010 trigger records it.                                                                              |
| `event_poll_votes`             | **immutable/append-only** | none — by contract                          | 052 votes (EARS-6): one final vote per account and poll; the totals are always computed from these rows.                                                                                                                                                                               |
| `event_poll_vote_options`      | **immutable/append-only** | none — by contract                          | The options of a vote, written with it.                                                                                                                                                                                                                                                |
| `consent_records`              | **immutable/append-only** | none — by contract                          | Legal evidence. Withdrawal appends a NEW record (ADR-0009); the old one must stay readable to answer whether past processing was lawful at the time.                                                                                                                                   |
| `audit_ledger`                 | **immutable/append-only** | none — by contract                          | Evidentiary ledger (ADR-0003 §2.7): `INSERT`-only, enforced by a DB trigger on the partitioned parent; corrections are compensating records.                                                                                                                                           |
| `points_postings`              | **immutable/append-only** | none — by contract                          | 025 attention-points ledger (EARS-27): `INSERT`-only, enforced by a DB trigger on the partitioned parent; corrections are compensating postings (`reverses_posting_id`).                                                                                                               |
| `message_log`                  | **immutable/append-only** | none — by contract                          | ADR-0016 §2.22 outgoing-message log, partitioned by month: one row per message sent to a person. The one permitted `UPDATE` nulls `provider_message_id` on account erasure (ADR-0009).                                                                                                 |
| `points_posting_keys`          | **immutable/append-only** | none — by contract                          | 025 dedupe index (EARS-4): one row per fact, trigger-blocked `UPDATE`/`DELETE` — removing a key would let a replay accrue twice.                                                                                                                                                       |
| `points_rule_versions`         | **immutable/append-only** | none — by contract                          | 025 rule book (EARS-25/27): a new parameter set is a new version row; postings cite the version they were computed under.                                                                                                                                                              |
| `points_accounts`              | **immutable/append-only** | none — removal unsupported                  | 025 ledger accounts (EARS-1/31): an account is never removed. The one permitted `UPDATE` is the one-way `closed_at` freeze on erasure/consent refusal (a domain state, not a removal; audited by the 010 trigger); its postings stay and the ADR-0009 procedure re-points the subject. |

`event_programme_files` and `event_photos` are neither: a row is one more file link of the
event, like `experts.photo_file_id`, and goes when the file leaves it. A retired link would
hold its `files` row for ever (`ON DELETE RESTRICT`, ADR-0016 design §2.21). The feature-010
ledger keeps what was linked.

Adding a table means adding a row here and picking a class — there is no third
option, and "no lifecycle yet" is not one of them.

## Seed-maintained reference book

`specialties_minzdrav` is the closed, externally governed reference-book
projection, not an operator-authored domain row. It has no application write
route, editorial lifecycle, `deleted_at`, or optimistic-concurrency version.
The provenance-stamped seed is its only writer: it upserts by stable `code`,
updates wording and frequent rank in place, preserves every referenced `id`, and
never deletes an entry as a seed side effect. The admin application therefore
exposes the book as a read-only list; operators edit the open `directions` book
and the retained `direction_specialties` links between the two books.

## Build / test

```bash
pnpm --filter @ds/db build      # tsc -b → dist/
pnpm --filter @ds/db typecheck  # tsc --noEmit
pnpm --filter @ds/db test       # vitest run
pnpm --filter @ds/db clean      # rm -rf dist .tsbuildinfo
```

## Owning ADR

- **ADR-0003** — data layer stack (Postgres + Drizzle + pgvector).
