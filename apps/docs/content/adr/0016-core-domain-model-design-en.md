---
title: "ADR-0016 companion design — core domain model: entities, relationships, storefront ownership, mapping to the current schema [EN]"
description: "The entity-level design behind ADR-0016: one section per entity with fields at the level of names and kinds, the relationships between them, the storefront-ownership table, the mapping of every existing Drizzle table to kept / renamed / extended / retired, and the RU term → entity name terminology table."
lang: en
---

> **EN (this)** · **RU:** [`0016-core-domain-model-design-ru.md`](./0016-core-domain-model-design-ru.md)

# DS Platform — Core domain model design (companion to ADR-0016)

**Date:** 2026-08-22
**Status:** Accepted (companion to [ADR-0016](./0016-core-domain-model-en.md))
**Scope:** entity/relationship model at the level of names and kinds. **Not** Drizzle code, **not** migrations, **not** Zod schemas — those follow in the feature slices that implement the model.

---

## 0. TL;DR

One account per person; roles and organisation memberships are separate, revocable, context-scoped relations. The expert is an entity without an account, linked to one by an audited state machine. The project is the single container; schools, courses, lessons, podcasts and events are its outputs. Two linked reference books — the closed Minzdrav specialty list and the open directions book (the extended feature-012 `topics`). Points and money are one append-only ledger of accounts and postings. Documents and consents live under the ADR-0009 PD lifecycle. Every entity declares which storefront owns it.

## 1. Scope and non-goals

**In scope.** The entities and relationships of the core model, their fields at name-and-kind level, the storefront-ownership assignment, and the mapping of the existing schema onto them.

**Out of scope.** Column types, indexes and constraints (the implementing slice decides them per ADR-0003); the accrual-rule engine (REQ-36/48/49, two-way doors); payment integration (CON-16); the old-platform/congress migration (REQ-105); UI and API surface; deployment topology (ADR-0015).

**Two one-way doors are routed, not modelled here.** **OWD-5** — the Academy is a separate public domain with its own audience but part of one Doctor.School ecosystem, with no monetisation of its own — is a positioning/topology door owned by ADR-0015; its only trace in this design is the storefront-ownership table of §4. **OWD-7** — the exit from GetCourse, with no integration with GetCourse now or ever — constrains the OrthoBioSchool content migration (REQ-52), not the entity model. The REQ-105 people migration named in §5 takes every source of the old platform — Bubble, Directual, Supabase, its GetCourse school and the past-congress registration base — through ADR-0016 §9's own rule: each source table lands raw, 1:1, in the production database and SQL transforms per domain move it into the model through the mapping register; a one-time data move, never a synchronisation and no integration.

---

## 2. Entities

Field lists are **indicative names and kinds**, not a schema. Every entity additionally carries the standard retained-row lifecycle fields of ADR-0003 / feature 012 (`created_at`, `updated_at`, `deleted_at`, `version`, and `status` / `first_published_at` where the entity is publishable) unless stated otherwise.

### 2.1 Person (account) — existing `users`

| Field                                                                    | Kind         | Note                                                                  |
| ------------------------------------------------------------------------ | ------------ | --------------------------------------------------------------------- |
| `id`                                                                     | uuid         | existing                                                              |
| `zitadel_sub`                                                            | text, unique | one IdP subject (ADR-0001 §6)                                         |
| `email` / `phone` / `email_verified` / `phone_verified` / `display_name` | text / bool  | existing                                                              |
| `deactivated_at`                                                         | timestamptz  | existing, ADR-0009 lifecycle                                          |
| `role`                                                                   | text         | **retired** → role assignment                                         |
| `surname` / `first_name` / `patronymic`                                  | text         | full name parts (OWD-2 scope)                                         |
| `birth_date` / `gender`                                                  | date / enum  | `user_gender`: `female`, `male`; a migrated birth date follows §2.20  |
| `settlement_id` / `settlement_source_text`                               | fk / text    | settlement from the §2.15 reference book; the source string beside it |
| `social_links`                                                           | jsonb        | Telegram, Instagram, YouTube, website                                 |
| `avatar_file_id`                                                         | fk → §2.21   | the profile photo                                                     |
| `verification_state`                                                     | enum         | unverified / verified / rejected (REQ-22)                             |

One row per human being, on both storefronts (OWD-1). Contacts (`email`, `phone`) are never part of an investor-facing projection (OWD-2). The profile columns are nullable personal data under ADR-0009; for the old platform's people the people-domain transform of the migration brief fills them (`specs/product/old-platform-migration/brief.md`). The person's region is not stored: it derives from the settlement. For an old-platform person the settlement link comes from the crosswalk row of the source string (§2.20), or from the FIAS code the source gives; a code the reference book does not hold leaves the string alone. Specialties, workplaces and professional-association memberships are **not** columns or arrays on `users` but links held as separate rows: specialties and workplaces in the tables below, associations as §2.4 memberships.

**Rule for reference fields of the profile.** Settlement, workplace, specialty and association are always a link to a reference-book row; there is no free input. The old platform's source string is kept beside the link, and the migration never changes it. During migration the link is set automatically only on a high-confidence match; an unmatched link stays empty and its source string is shown in the profile read-only while matching and cleansing run. After that the value is chosen only from the reference book, with type-ahead search (§2.15). For the settlement, the source string belongs to the link the migration made: while it stands, the link follows the match of that string — it is replaced when the match is corrected and cleared, the string kept, when the match is no longer applied. When the person or the staff chooses a settlement, the same write clears the source string, and from then on the migration neither links nor relinks the account.

#### Person ↔ additional contacts — `user_contacts`

| Field        | Kind      | Note                            |
| ------------ | --------- | ------------------------------- |
| `id`         | uuid      |                                 |
| `user_id`    | fk → §2.1 | `users`, `restrict`             |
| `kind`       | enum      | `email` / `phone`               |
| `value`      | text      | e-mail lower-cased; phone E.164 |
| `is_primary` | bool      | the source's primary phone      |
| `source`     | enum      | where the contact came from     |
| `created_at` | ts        |                                 |

Contact data, never a sign-in identifier: neither 003 sign-in nor the IdP reads it, and no value moves into `users.email` or `users.phone`. Unique per `(user_id, kind, value)`, not across accounts — one address may be one person's primary e-mail and another person's additional one.

#### Person ↔ old-platform provenance — `old_platform_people`

| Field               | Kind          | Note                                                                                                                                                 |
| ------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user_id`           | pk, fk → §2.1 | `users`, `restrict`; one row per migrated account                                                                                                    |
| `consent_source`    | enum          | `old_platform_consent_source`: the kind of consent evidence — `form-checkbox` / `no-evidence` (§9 consent basis)                                     |
| `old_registered_at` | timestamptz   | the earliest registration date over the person's old-platform records, the one in the 2024 intake payload included; empty when no source carries one |

The facts of one person's move (§9): the old registration date and the consent evidence the account notice reads. Never shown in the product; never deleted, retained with `users`. The date of an intake row is the day of the load, so the payload's own registration date is read beside it. An early date can be a load day too: 2021-11-18 and 2023-08-13/14 are the bulk loads of the old platform itself. The consent source names the kind of evidence, not the load batch: `form-checkbox` — the person registered through a form with the consent checkbox; `no-evidence` — the record came in with no consent evidence (the 2023 bulk load and the accounts created from the 2024 intake). It replaces the shipped values `form-registrant` → `form-checkbox` and `bulk-2023` → `no-evidence`; the 043 assignment rule itself is unchanged. The old-platform keys and the run times are not columns here: every migrated row of every entity, accounts included, is traced in the provenance crosswalk (§2.20), the one home of the old ids, the source modification date and the run times.

#### Person ↔ Minzdrav specialty — `doctor_specialties`

| Field                                   | Kind      | Note                                                                   |
| --------------------------------------- | --------- | ---------------------------------------------------------------------- |
| `id`                                    | uuid      |                                                                        |
| `doctor_id`                             | fk → §2.1 | `users`, `restrict`                                                    |
| `specialty_id`                          | fk → §2.7 | `specialties_minzdrav`, `restrict` (REQ-101)                           |
| `role`                                  | enum      | `doctor_specialty_role` — `primary` / `additional`                     |
| `record_status` / `deleted_at`          | enum / ts | retained-row lifecycle; a CHECK enforces `retired ⇔ deleted_at is set` |
| `version` / `created_at` / `updated_at` | int / ts  | standard lifecycle fields                                              |

A doctor holds **at most one active primary specialty** — enforced in the database by a partial unique index on `doctor_id` restricted to active `primary` rows, not by application logic. Re-choosing a specialty is retire-then-insert inside one transaction, so the previous choice is retained rather than overwritten: the history of what a doctor declared, and when, survives every change. Modelling the link as its own table (rather than a `primary_specialty_id` column) is what makes both properties possible, and carries the `additional` specialties a doctor holds besides the primary one; any number of active `additional` rows is allowed.

#### Person ↔ workplace — `doctor_workplaces`

| Field                                   | Kind             | Note                                                                                                                       |
| --------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `id`                                    | uuid             |                                                                                                                            |
| `doctor_id`                             | fk → §2.1        | `users`, `restrict`                                                                                                        |
| `med_organisation_id`                   | fk → §2.16, NULL | medical organisation from the FRMO reference book; empty until matched                                                     |
| `source_text`                           | text, NULL       | the old platform's workplace string; never edited; empty only for a carried position with no paired workplace              |
| `position`                              | text, NULL       | the position held at this workplace — a field of the link, not a person-level list; empty when the old platform names none |
| `is_primary`                            | bool             | the main workplace                                                                                                         |
| `valid_from` / `valid_to`               | date             | period of work; empty `valid_to` = works there now                                                                         |
| `source`                                | enum             | where the link came from: entered by the doctor / migration                                                                |
| `match_status`                          | enum             | `unmatched` / `matched`                                                                                                    |
| `record_status` / `deleted_at`          | enum / ts        | retained-row lifecycle                                                                                                     |
| `version` / `created_at` / `updated_at` | int / ts         | standard lifecycle fields                                                                                                  |

A workplace is a doctor ↔ medical-organisation link into the FRMO reference book (§2.16), never a §2.3 organisation: employer is not an organisation role (Q-38). A workplace row exists without a link too — it is then shown by its source string, read-only, under the reference-field rule above. A row with neither link nor source string carries only a position: it is shown read-only as a position with no workplace and is never matched. Whoever chooses a workplace writes `source = doctor` in the same write, and from then on the migration does not touch the row.

### 2.2 Role assignment

| Field                                      | Kind        | Note                                                                                                                                                                   |
| ------------------------------------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                       | uuid        |                                                                                                                                                                        |
| `person_id`                                | fk → §2.1   |                                                                                                                                                                        |
| `role`                                     | enum        | doctor · expert · author · co-author · academy admin · verifier · finance · methodologist · producer · НМО operator · investor representative · medical representative |
| `scope_kind` / `scope_id`                  | enum / uuid | `global` · `organisation` (§2.3) · `project` (§2.5)                                                                                                                    |
| `valid_from` / `valid_to`                  | timestamptz | open-ended `valid_to` = currently held                                                                                                                                 |
| `granted_by` / `revoked_by` / `revoked_at` | fk / ts     | every grant and revocation also lands in `audit_ledger`                                                                                                                |

Labels that are **not** roles — ambassador, speaker, moderator, organising-committee member, mentor, "regular participant", "team" (glossary) — are attributes on the relevant entity, not role assignments.

### 2.3 Organisation

| Field                                                  | Kind             | Note                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id` / `slug` / `title`                                | uuid / text      | seeded from feature-012 `partners`                                                                                                                                                                                                                                        |
| kinds (organisation roles)                             | set of links     | `organisation_role_assignments` → the `organisation_roles` reference book: **open, extensible set** (Q-40) — investor · clinical base · licensee / educational organisation · professional association. "Employer" is deliberately absent: not a product role (Q-38 → NG) |
| `med_organisation_id`                                  | fk → §2.16, NULL | the clinical base's FRMO record                                                                                                                                                                                                                                           |
| `logo_file_id` / `website_url` / `description`         | fk / text        | the shipped `logo_ref` text key becomes the `logo_file_id` link to §2.21                                                                                                                                                                                                  |
| legal attributes (legal name, INN, contract reference) | text             | contracts themselves stay off-platform (OWD-3 / CON-16)                                                                                                                                                                                                                   |

One organisation may hold several kinds at once (Q-40, V-RV-10) — the clinic that is also the licensee is one row with two kinds, not two rows. The set is expected to grow: a kind is a row of the `organisation_roles` reference book that an operator adds — no migration, never a new table.

`organisations` holds only the curated counterparties DS works with. The clinics and hospitals where doctors work live in the FRMO reference book (§2.16); a clinical base stays an organisation because it is a partner, and references its own FRMO record — so the base sees the doctors who work there without a second list.

A **professional association** is an organisation with the kind "professional association": an external professional society, Russian or international, never a DS community (REQ-120, feature 027). The editorial team keeps the list of associations; no complete official register exists. A doctor picks an association from the list with type-ahead search; there is no free input, and a missing association is a request to the editorial team. The starting list is reviewed data in the repository, assembled from the old platform's cleansed titles — abbreviations expanded, duplicates merged, junk dropped; each entry carries the old spellings that mean it as aliases (§2.20). A loader adds the missing associations as drafts, which the editorial team publishes; to an organisation that exists already it adds only the kind.

### 2.4 Membership (person ↔ organisation)

| Field                                                   | Kind       | Note                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id` / `person_id` / `organisation_id`                  | uuid / fk  | `organisation_id`: fk → §2.3, NULL while an association mark is unmatched (see `source_text`)                                                                                                                                                                                              |
| `role_in_organisation`                                  | enum       | staff roles: admin · investor representative · medical representative · finance; the medical representative acts as a user OF the organisation and carries a personal link / promo code, so their invitations are attributed to them personally (REQ-114). Member role: association member |
| `valid_from` / `valid_to` / `revoked_at` / `revoked_by` | ts / fk    | revocation removes access, never the account (OWD-8)                                                                                                                                                                                                                                       |
| `source`                                                | enum       | where the membership came from: granted by the organisation / entered by the doctor / migration                                                                                                                                                                                            |
| `source_text`                                           | text, NULL | the old platform's association string; while the mark is unmatched `organisation_id` is empty (association-member role only)                                                                                                                                                               |

Only a staff role opens the organisation's cabinet (OWD-8). A membership with the association-member role is a fact of the doctor's profile about a professional association (§2.3): it grants no access, and a doctor may hold any number of them. DS communities (feature 027) are platform entities of their own and are not seeded from old data. The old platform's association marks migrate as memberships with source "migration"; an unmatched mark is shown by its source string, read-only (the §2.1 reference-field rule). They are written once, as the whole list of one source record, to an account that holds no association membership, a revoked one included. The link then follows the match of the source string: it is added, replaced, or cleared with the string kept; a string the crosswalk does not hold clears nothing. A membership the doctor or the organisation entered is never changed. Where another active membership of the person, an earlier mark of the same list included, already holds the matched organisation, the mark is kept with its string and no link.

A person holds **at most one active membership with a staff role** at a time (Q-33): the database refuses a second one. A membership is active while `revoked_at` is empty, so ending a staff membership means revoking it: a past `valid_to` alone does not free the person for another one. The migration revokes with no `revoked_by`. A person holds at most one active membership per organisation and role. Access to doctor personalia is evaluated as _(membership is active) AND (the object is sponsored by that organisation) AND (the doctor consented for that purpose)_ — the predicate is scoped to the specific sponsored object, never to a whole project (Q-32, OWD-2 + REQ-34).

### 2.5 Project — existing `projects`

| Field                                                      | Kind        | Note                                          |
| ---------------------------------------------------------- | ----------- | --------------------------------------------- |
| `id` / `slug` / `title` / `description`                    | uuid / text | existing (feature 012)                        |
| `cover_file_id`                                            | fk → §2.21  | replaces the shipped `cover_ref` text key     |
| `kind`                                                     | enum        | existing `project_kind`                       |
| `direction_id`                                             | fk → §2.8   | the direction the project belongs to (OWD-11) |
| `status` / `first_published_at` / `deleted_at` / `version` | —           | existing retained-row lifecycle               |

The **single traceable container** (OWD-9, rule V-RV-9). The only project link in the schema today is `event_projects` (project ↔ event output); `project_experts` (project ↔ expert) and `project_partners` (project ↔ organisation) are **designed in feature 012** (`012-design.md`, wave 3 — #1291 / #1293) and not yet shipped, so this model inherits them as designed, not as existing tables.

### 2.6 Project outputs

One family, distinguished by type and audience — never by separate trees.

| Output                                                                                                                             | Status                                                 | Note                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Event** (kind from the open dictionary: webinar, broadcast, congress, club meeting, master class, …; audience doctors / experts) | existing `events` + `event_speakers` + `stream_config` | project reference via existing `event_projects`; congress = event of the "Ortho-biology" project (REQ-79); partners, specialties, venue and programme are the §2.17–§2.18 links |
| **Event recording**                                                                                                                | existing `event_recordings` (feature 014)              | artifact of an event output, absorbed; its `poster_ref` becomes a `file_id` link (§2.21)                                                                                        |
| **School**                                                                                                                         | new                                                    | product bound to a direction (OWD-11, REQ-50); contains courses                                                                                                                 |
| **Course**                                                                                                                         | new                                                    | series of lessons ("serial" format, REQ-16)                                                                                                                                     |
| **Module**                                                                                                                         | new                                                    | optional grouping inside a course                                                                                                                                               |
| **Lesson**                                                                                                                         | new                                                    | unit of content **and** the funding unit (REQ-31)                                                                                                                               |
| **Podcast / episode**                                                                                                              | new                                                    | episode is the lesson-equivalent of a podcast                                                                                                                                   |

Every output carries: `project_id`, `type`, `audience` (§4), `direction_id` where the doctor storefront needs it, points price (a parameter read from the accrual-rule set, REQ-48 — not a decided value), and the retained-row lifecycle.

### 2.7 Minzdrav specialty — new `specialties_minzdrav`

`id` · `code` · `title` · `is_active`. **Closed** reference book — seeded from the Минздрав nomenclature order in force at ship time (from 01.09.2026 — Приказ № 435н) plus "Other", re-seeded when that order changes, its size being the book's actual row count and never a literal — not editorially extendable. Used in the doctor profile, on documents and for НМО (OWD-11, REQ-101).

### 2.8 Direction — existing `topics`, renamed and extended

`id` · `slug` · `title` · `description` · retained-row lifecycle (all existing on `topics`), plus:

- **`direction_adjacency`** — self-relation `direction_id` ↔ `adjacent_direction_id` with `kind` and `weight`.
- **`direction_specialties`** — many-to-many `direction_id` ↔ `specialty_minzdrav_id`; this link drives content display (REQ-1).

The `event_topics` link — likewise designed in feature 012 and not yet in the schema — becomes the event↔direction link. **Rationale for the identification** (ADR-0016 §5): `012-design.md` §2 defines `topics` as the open, own, editorially managed classification axis with no adjacency and no official-list relation — the directions book minus the two relations added here.

### 2.9 Expert — existing `experts`

`id` · `slug` · `name` · `professional_role` · `credentials` · `affiliation` · `bio` · retained-row lifecycle incl. `content_removed_at` (all existing), plus `photo_file_id` (fk → §2.21, replacing the shipped `photo_ref` text key), `primary_direction_id` (fk → §2.8) and `organisation_id` (fk → §2.3, the clinical base — OWD-4; never an "employer", which is not a product role).

Exists **without** an account (REQ-97).

### 2.10 Account ↔ expert link

| Field                                                                               | Kind           | Note                                                                                                            |
| ----------------------------------------------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------- |
| `id` / `person_id` / `expert_id`                                                    | uuid / fk      |                                                                                                                 |
| `state`                                                                             | enum           | `unlinked` · `claimed` · `confirmed` · `rejected` (REQ-106)                                                     |
| `claimed_at` / `confirmed_at` / `confirmed_by` / `rejected_at` / `rejection_reason` | ts / fk / text | manual confirmation by an Academy admin (REQ-107); the confirmed link itself lives in `experts.user_id` (below) |

Invariants: at most one `confirmed` link per expert; at most one `confirmed` expert per person. Competing claims stay `claimed` and go to manual resolution. Every transition is an `audit_ledger` entry — the link carries financial meaning (REQ-98) and must be reversible.

**One authority for "confirmed": the existing `experts.user_id` field** — the expert's direct reference to the account, unique on both sides. Confirming a link writes `experts.user_id`; revoking it clears the field. The `account_expert_links` state table arrives together with the "It's me" button and its claim queue, outside the migration track; its row records the transition (`state`, `confirmed_at` / `confirmed_by`, the claim and rejection history), and a `confirmed` row always agrees with `experts.user_id`. `experts` has no source column: the source of a link is recorded in its `audit_ledger` entry. The old-platform migration writes the speaker links that the old platform's staff set straight into `experts.user_id` as confirmed, with an `audit_ledger` entry whose source is "migration". A conflict — the account or the expert already linked to someone else, two speakers of different names on one account, or contradicting surnames — is not linked: the import lists it by reason and DS ids, and an editor sets the link in the expert form. The same surname with another given name on the account is linked and listed for a check. A link an editor set, changed or cleared is never touched by a later run.

**Old speakers against the experts already in DS.** A speaker is the same person as the expert linked to its account, unless that expert bears another name, or as the only expert with the same surname, given name and patronymic and no contradicting link. Surname and given name count in the order of the title or, where the account holds them exchanged, in the account's. Two speakers of one account with different patronymics do not both take a linked expert that has none. The expert found is reused, not created a second time: the crosswalk row of the speaker points at it. There is no second row, so nothing goes to `merge_log`. A reused draft gets only its empty fields, and only in the run that first reaches it; the text of a published card does not change, and a retired expert is left as it is. Everything else becomes a new draft. A possible double — the same name with a patronymic missing on one or both sides, surname and given name exchanged with no account to confirm it, several experts of one full name, the same name on another account, or two experts of one account — is a pair of the merge-candidate register (§2.20, entity `expert`) and is never merged by the import.

### 2.11 Ledger account

`id` · `subject_kind` (`person` · `project_fund` · `organisation` · `system`) · `subject_id` · `unit` (`attention_points` · `money`) · `opened_at` · `closed_at`. One person has one attention-points account across web and mobile (OWD-10, REQ-3); that one account carries all three denominations of §2.12. System accounts carry a `system_code` instead of a `subject_id`. On erasure the person's account is **closed and its balance frozen** — postings are never deleted or rewritten (§2.12); the posting subject is re-pointed to an anonymised subject under the ADR-0009 erasure procedure (Q-35).

### 2.12 Posting

| Field                                                 | Kind           | Note                                                                                                                                                            |
| ----------------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                                  | uuid           | append-only, never updated or deleted (ADR-0003 §2.7)                                                                                                           |
| `debit_account_id` / `credit_account_id`              | fk → §2.11     | double-entry style                                                                                                                                              |
| `amount` / `unit`                                     | numeric / enum |                                                                                                                                                                 |
| `denomination`                                        | enum, nullable | `pul` · `bre` · `con` when `unit = attention_points`; null for money                                                                                            |
| `event_id` / `leg`                                    | text / text    | the domain fact that produced the posting and the posting's place within it (denomination + entry kind); unique together                                        |
| `project_id`                                          | fk → §2.5      | traceability across both storefronts (OWD-9)                                                                                                                    |
| `output_id` / `output_type`                           | fk / enum      | the lesson/event the accrual is attributed to (REQ-31)                                                                                                          |
| `rule_id` / `rule_version`                            | fk / text      | the accrual rule that produced it — rules themselves out of scope (REQ-36/48/49)                                                                                |
| `attributed_organisation_id` / `attributed_member_id` | fk, nullable   | the **attribution subject** — the organisation and the specific member (medical representative) whose personal link / promo code produced the posting (REQ-114) |
| `occurred_at` / `recorded_at`                         | timestamptz    | business time vs record time                                                                                                                                    |
| `reverses_posting_id`                                 | fk, nullable   | corrections are compensating postings                                                                                                                           |

A balance is a fold over postings; there is **no** mutable balance column anywhere. The "contributed → unit fund → accruals" chain (OWD-3) is a report over §2.11 + §2.12.

**Posting keys — how the ledger satisfies ADR-0003 §3.** Postings are partitioned by month on `occurred_at` and refused UPDATE/DELETE by a trigger. Because a partitioned table can only enforce uniqueness that includes the partition key, global dedupe lives in a non-partitioned `points_posting_keys` table: one row per domain fact, `event_id` primary key and a unique dedupe key (for attention points: doctor + content item + action), inserted in the same transaction before the fact's postings. A replayed fact hits the key row and writes nothing; the postings of one fact share its `occurred_at`, so (`event_id`, `leg`) uniqueness holds inside one partition.

### 2.13 Document record

`id` · `person_id` · `document_type` (diploma · certificate · passport · СНИЛС · ДПО document) · `file_id` (fk → §2.21; the bytes live in object storage, never in Postgres) · `issued_at` · `expires_at` · `issuer` · `verification_state` (`pending` · `verified` · `rejected`) · `verified_by` · `verified_at` · `rejection_reason`. Under the ADR-0009 PD lifecycle; readable only with the "verification" right (REQ-113); every access and transition is audited (CON-15, OWD-12).

### 2.14 Consent — the ADR-0009 catalogue and event log, replacing `consent_records`

The consent model is the one ADR-0009 designs (`0009-pd-lifecycle-and-consent-design-en.md` §2, §4), in two parts:

| Part                                                                          | Fields                                                                                                                                                    |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text catalogue — `consent_versions`                                           | `id` · `purpose` · `version_tag` · `locale` · `body_markdown` · `effective_from` · `sha256`; immutable, a new text is a new version                       |
| Event log «given / withdrawn» — `consent_acceptances` / `consent_withdrawals` | subject · `consent_version_id` · `accepted_at` / `withdrawn_at` · `channel` (web · mobile · paper · migration · …); append-only, never updated or deleted |

The shipped `consent_records` table (one row per person, purpose and version) is replaced by this pair in its own slice, #4600, which lands before the consents of the migrated people accumulate. `consent_versions` is first seeded with every shipped (purpose, version) pair; then each existing row becomes an acceptance of the matching catalogue version, with the subject stored as ADR-0009 stores it (encrypted under the person's key, ADR-0009 design §4.2, §5), `origin = paper` becomes channel `paper`, and the links that point at a consent row (`applications.consent_record_id`) re-point to the acceptance. The 046 rule «one congress-submission consent per account and version» holds on the acceptances. A migrated person's missing consents are given later through the account notice as ordinary acceptances; the old platform supplies no consent rows (`old_platform_people.consent_source` records only the kind of evidence).

Per-purpose, explicit, revocable (REQ-34): a revocation is a new withdrawal event, never a deletion. An investor-facing projection includes only doctors with an active consent for that purpose (OWD-2, CON-2). There is **no self-service partial revocation** (Q-35): the person either keeps the consent set the platform requires or refuses it and loses everything the platform gave them — a refusal is handled manually by a manager, and its ledger consequence is the closed, frozen account of §2.11, never a rewritten posting history.

### 2.15 Region and settlement — new `regions` and `settlements`

`regions`: `id` · `fias_id` (unique) · `title`. `settlements`: `id` · `fias_id` (unique) · `title` · `kind` (GAR's short type: city, township, village, …) · `region_id` (fk → `regions`) · `retired_at`. The reference book is loaded from GAR — the Federal Tax Service's state address register, open data — at two levels only, region (GAR level 1) and settlement (GAR levels 5 and 6, plus the cities GAR holds elsewhere: the federal ones as regions, and some at level 2 beside the administrative districts, which are not settlements); a settlement's region is the GAR archive's region folder it is loaded from. It is refreshed by a periodic import (`pnpm gar:load`, idempotent by `fias_id`, reporting rows inserted / updated / retired). A settlement GAR retires is stamped `retired_at`, never deleted — a person or an event may still link to it — and is no longer offered by the search. Nobody maintains it by hand, and there is no free input.

The person (`users.settlement_id`, §2.1) and the in-person event (§2.17) reference a settlement; the region derives from the settlement. Type-ahead search is mandatory: settlement, region and medical organisation (§2.16) are searched in our own tables — by word prefix and by similar spelling, with no external service. The full street-level address — an in-person event's venue — is suggested by DaData and stored with the same FIAS code. The FIAS code is the one key shared by the reference book, FRMO addresses and DaData.

### 2.16 Medical organisation — new `med_organisations`

`id` · `frmo_id` (unique) · `title` · `short_title` · `ogrn` · `inn` · `settlement_id` (fk → §2.15, NULL) · `address` · `type` · `parent_id` (a subdivision → its own medical organisation) · `retired_at`. `title` is the full legal name; `short_title` is the one people type and recognise, and search covers both (similar spelling only the short one). `type` is the FRMO kind of organisation, or the subject kind where that is blank, so a pharmacy is recognisable. `settlement_id` is resolved in this order: the address's FIAS code is a settlement of §2.15; else the region is itself a city (Moscow, St Petersburg, Sevastopol, Baikonur) — that city; else the only active settlement in the region with the address's place name, among the kinds the address's type allows; else the link stays empty and the address text is kept. The type «г» allows only a city. A city district, a city settlement or a municipal district («г.о.», «г.п.», «м.о.») allows only a city, which is preferred, or an urban-type settlement; where its name carries the type («город …», «поселок …»), only that type. A settlement type prefers its own kind, and a missing type prefers a city; failing that, the only settlement of that name. A district, a rural municipality or a territory names no settlement. A wrong link is worse than an empty one. An organisation closed in FRMO, or gone from it, is retired, never deleted, and is not offered in search. The reference book is loaded in full from FRMO — the Ministry of Health's federal register of medical organisations, where every medical organisation, private ones included, must be listed — and refreshed by a periodic import. Nobody maintains it by hand. A doctor's workplace (`doctor_workplaces`, §2.1) and a clinical base (`organisations.med_organisation_id`, §2.3) reference it.

### 2.17 Event ↔ organisation, specialty, venue

**Event ↔ organisation — `event_organisations`.** `id` · `event_id` · `organisation_id` · `role_id` (fk → `organisation_roles`, §2.3) · `partnership_level_id` (fk → `partnership_levels`, NULL) · `note` · `is_primary` · retained-row lifecycle — the same fields and the same role reference as the shipped `project_organisations` link (`role_id` · `note` · `is_primary`), which gains the same `partnership_level_id`. An event holds no free-text partner.

**Partnership level — new `partnership_levels`.** `id` · `slug` · `title` · `position` · retained-row lifecycle. The editorial team keeps the reference book; the levels are strategic, general, event partner, single-broadcast partner, scientific-programme partner, exhibition partner, and for the congress also organiser and information partner.

**Event ↔ Ministry of Health specialty — `event_specialties`.** `id` · `event_id` · `specialty_id` (fk → §2.7) · `is_primary` · `position` — the same shape as a doctor's specialties (§2.1). The feeds and content matching (018, 019) read an event's specialties from this link; the feeds move onto it before the old platform's events are imported (#2612).

**In-person event venue.** `events.settlement_id` (fk → §2.15) — feed 019 filters on it; the venue address (`venue`) is stored together with the FIAS code of the DaData suggestion (`venue_fias_id`).

### 2.18 Event programme

One programme model serves both a broadcast and the congress:

| Entity                         | Fields                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Day — `programme_days`         | `id` · `event_id` · `date` · `title` · `position`                                                                              |
| Section — `programme_sections` | `id` · `day_id` · `starts_at` / `ends_at` · `title` · `hall` · moderators · `position`                                         |
| Talk — `programme_talks`       | `id` · `section_id` · `starts_at` / `ends_at` · `topic` · speakers · `organisation_id` (the talk's partner, NULL) · `position` |

A section's moderators and a talk's speakers are ordered references to experts (§2.9). When no expert can be found, the old platform's source record is kept on the reference row and shown read-only until it is matched.

**Programme files — `event_programme_files`.** `id` · `event_id` · `file_id` (fk → §2.21) · `title` · `position`: an event may carry several programme files in order.

### 2.19 Participation outcome — new `participation_outcomes`

One row per registration: `registration_id` (unique) · `attended` · `minutes` · `completed` · `basis` (`computed` · `migrated` · `corrected manually`) · `rule_version` · `computed_at`. A new event's outcome is computed from `presence_beats`, check-ins and, for a congress, the shipped 044 per-day presence table `registration_attendance`; an old-platform event's outcome is the old platform's status and minutes with basis "migrated". Sponsor reports, the account history and attention points read the outcome only.

Old-platform presence beats never enter `presence_beats`: `presence_beats` holds only beats accepted by the DS server (feature 006), whereas the old beats were written by the browser with no server check. They stay in the raw layer as reconciliation evidence. An old event's outcome is never recomputed or topped up after the fact, and no attention points accrue for old events; a beats ↔ minutes discrepancy goes into the migration reconciliation report and leaves the outcome unchanged.

### 2.20 Provenance, merges and value matching

Four tables trace how old data entered the model and how its duplicates were decided. None is shown in the product; all four are written by the migration's transforms and its review, and are retained for audit.

**Provenance crosswalk — `migration_crosswalk`.** One table for every entity:

| Field                          | Kind        | Note                                                                                                                                   |
| ------------------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                           | uuid        |                                                                                                                                        |
| `source_system`                | enum        | Bubble · Directual · the 2024 flow · the 2026-12-08 shared-folder archive · GetCourse · external base · …; a new source is a new value |
| `source_entity` / `source_id`  | text / text | the source table or sheet and the record's id in it; unique together with `source_system`                                              |
| `target_table` / `target_id`   | text / uuid | the DS row the record became                                                                                                           |
| `source_modified_at`           | timestamptz | the record's last change in the source; a re-run compares against it                                                                   |
| `first_run_at` / `last_run_at` | timestamptz | the run that wrote the row first, and the latest run that wrote it                                                                     |

A re-run finds what it has already carried by `(source_system, source_entity, source_id)` and updates instead of inserting; support answers «where did this record come from» from the same row. Several source records may point at one DS row — that is how a merged person or expert keeps every old id. The crosswalk is the only place an old id lives: no entity, `old_platform_people` (§2.1) included, carries an old-id column.

**Merge log — `merge_log`.** Every merge of two DS rows of one entity — people (§2.1) and experts (§2.10) — is a row:

| Field                       | Kind           | Note                                                                          |
| --------------------------- | -------------- | ----------------------------------------------------------------------------- |
| `id`                        | uuid           |                                                                               |
| `entity`                    | enum           | person · expert · …                                                           |
| `survivor_id` / `merged_id` | uuid / uuid    | the row that stays and the row folded into it                                 |
| `rule` / `confidence`       | text / numeric | the merge rule that matched (exact key, phone + surname, …) and its score     |
| `merged_at` / `merged_by`   | ts / fk        | a migration run or the reviewer who confirmed the merge                       |
| `undone_at` / `undone_by`   | ts / fk, NULL  | a merge is reversible: undoing it restores `merged_id` and its crosswalk rows |

The merged row is retired, not deleted, so an undo restores it. Winning values per field follow the survivorship order of the cleansing step (below); the losing values stay in the raw layer and, for contacts, as `user_contacts` rows. A pair the merge rules match but hold back from an automatic merge is not merged: it goes to the merge-candidate register.

**Merge-candidate register — `merge_candidates`.** Every disputed pair — two DS rows of one entity that a merge rule matched but that are never merged automatically (a shared phone, two live accounts, an identifier not verified on a live account, an undone merge, …) — is a row with its decision:

| Field                           | Kind                 | Note                                                                                               |
| ------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------- |
| `id`                            | uuid                 |                                                                                                    |
| `entity`                        | enum                 | person · expert · … (the `merge_log` values)                                                       |
| `left_id` / `right_id`          | uuid / uuid          | the pair, ordered (`left_id < right_id`); one row per pair and entity                              |
| `rule` / `confidence`           | text / numeric       | the merge rule that matched and its score, as first seen                                           |
| `hold_reason`                   | text                 | why the pair is not merged automatically                                                           |
| `status`                        | enum                 | `queued` · `confirmed` (one person — merged) · `rejected` (two people)                             |
| `decided_at` / `decided_by`     | ts / fk or run, NULL | who decided and when: the person or support (an account), or a migration run; empty while `queued` |
| `merge_log_id`                  | fk, NULL             | the merge a confirmed pair became                                                                  |
| `first_seen_run` / `created_at` | text / ts            | the migration run that queued the pair first                                                       |

A disputed pair is not merged during the migration: the two rows stay two accounts and the pair waits in the register. The person later confirms «this is also me» from one account by a code sent to the other account's e-mail (#4691), or support decides a single case through the same register. Confirming merges the pair through `merge_log` with the decider as actor; rejecting records two people, and no later run queues or merges that pair again. A run records each disputed pair once: a re-run on the same input writes nothing.

**Value crosswalk — `value_crosswalk`.** One table maps the old reference-field strings to the DS reference books:

| Field                         | Kind           | Note                                                                                                                                                           |
| ----------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                          | uuid           |                                                                                                                                                                |
| `domain`                      | enum           | settlement · medical organisation · specialty · position · association                                                                                         |
| `source_value`                | text           | the string as it stands in the raw layer                                                                                                                       |
| `normalised_key`              | text           | the value after value-level cleansing and removal of typical forms (quotes, «№», «г.»; a medical organisation keeps its legal form); equal keys group together |
| `target_id` / `target_value`  | uuid / text    | the reference-book row; for a domain with no reference book (position) the normalised value; empty while unmatched                                             |
| `method` / `confidence`       | enum / numeric | exact · normalised key · similarity · reference lookup (Minzdrav, GAR via DaData, FRMO) · manual                                                               |
| `review_status`               | enum           | `auto-applied` · `queued` · `confirmed` · `rejected`                                                                                                           |
| `reviewed_by` / `reviewed_at` | fk / ts, NULL  | who checked a queued value                                                                                                                                     |

A high-confidence match is applied by itself; a disputed one is `queued` and the review queue is the set of `queued` rows. Settlement namesakes are first narrowed by the region written in the source string; if several are left and exactly one of them is a city, that city is applied, with a lower confidence than a single match. Several cities or none stay `queued`. A single match stays `queued` as well when the source string contradicts it: it names another country, a region that holds no such settlement, or a type other than that of the settlement found («с.», «дер.», «пгт» against a city, «г.» against a village). So does, unless the region confirms it, a name whose known city is outside the book, which holds only the places of Russia as they are now («Минск», «Новгород»). A medical organisation is applied only when exactly one open FRMO organisation has the same short or full name, the legal form included and quotes, punctuation, «№», case and ё/е folded. Several organisations of one name stay `queued`, and so does a single one when the string does not say which organisation is meant: it consists only of legal forms, generic words («больница», «БСМП»), numbers and region abbreviations, or is one word with no legal form, or its own name is only an abbreviation («ВОКБ», «МООД») and the legal form is absent, regional or municipal: the same letters fit several regions. Beside a federal or private legal form an abbreviation is the organisation's own name, except those known to fit several organisations of such a form — medical universities and their former academies («ФГБОУ ВО СГМУ», «ФГБОУ ВО КГМА» and the like): they stay `queued`. A closed organisation of the same name with another INN leaves the string `queued` too. There is no similarity match for it. A string left `queued` is then tried once more in the people import, for each doctor by the region of their settlement: the crosswalk holds one decision per string for everybody, so this one, which depends on the doctor, is not written there. The only open organisation of that name in the region gets the link, however generic the name of a state or municipal institution is: a region has one «ГБУЗ ОКБ». A company, or a name with no legal form, gets none when its name is general words or at most three letters («ООО Доктор», «ООО СМ», «Поликлиника»), or when the region holds a closed organisation of the same name with another INN. A company is linked only for a doctor of its own town, because a network's other branch may be the one meant; a state or municipal institution serves the whole region. An open namesake of unknown region, with another INN whose first two digits are the same or with no INN, also leaves a company without a link; a state or municipal institution keeps it, because its name is given by the region or municipality that founded it. Several in the region, none in it, or a doctor with no known region: no link. A match that ignores the legal form is not made: of the 520 workplaces it would add, more than 2 % are wrong («Москва» meets «ООО Москва»). The region also refuses a link: where the doctor's own settlement is known and lies in another region than the organisation, the import sets no link, and the workplace stays `unmatched` with its source string. A workplace title may hold commas itself, so a list is split at « , », the separator Bubble writes, and at any other comma only when a part is an organisation of the book; a text that is one organisation as a whole, and one with no part in the book, stays one workplace. The cost: Directual writes the same lists with a bare comma, so two real workplaces joined by it, neither of them in the book, stay one string with no link. A placeholder («Нет», «ИП» alone) is service junk, not a workplace. An association is applied when its key — the name without the legal form, quotes, punctuation and case — equals the key of a title or an alias of the starting list, or of a title the editorial team added, and one organisation that is not retired and has the kind «professional association» (§2.3) is meant. There is no similarity match: a name that may mean several associations («Ассоциация травматологов-ортопедов» without «России») is no alias and stays `queued`. An entry that names no association — a clinic, a number, one letter — is service junk; the reviewed list of such entries stands beside the aliases. The §2.1 reference-field rule reads its link from here: a matched value sets the link, an unmatched one leaves it empty with the source string shown read-only.

**The cleansing step.** Between the raw layer and the DS model the migration runs a mandatory cleansing, normalisation and deduplication step (the migration brief, step 4). Raw never changes; every correction is made in the transform and leaves a trace: source value, rule, result. A Bubble export writes its dates in the zone of whoever made it and does not name that zone: the run derives it from the rows themselves (the first 13 digits of a `unique id` are the creation instant) and refuses when they do not give one zone. A birth date is stored as the instant of the person's own midnight, so it is read as the nearest UTC midnight; 1970-01-01 and a date that makes the person younger than 16 at the registration are form defaults and stay empty. It works at three levels: values (whitespace, case, ё/е, Latin look-alikes, quotes and dashes, e-mail, phone to E.164, full-name parsing, source time zones, service junk → empty — before any comparison); reference values (through `value_crosswalk`); people (exact keys — old ids and the normalised e-mail; probable matches — phone + surname, full name + birth date, full name + settlement + specialty — each with its own threshold; a surname and given name swapped count as an equal name; a full name carried by more rows than a named limit is a placeholder and takes part in no rule; a bare full name with nothing else equal is no pair; two different known birth dates mean two people, so such rows are no pair whatever else matches and never end up in one automatic group, except rows tied by the same old id, because one source record is never two people; the winning value per field is confirmed > newer > more complete, by source priority, where "newer" compares whole minutes, because Bubble dates have no seconds, and a name is as complete as its surname and given name, because a patronymic is filled afterwards from a name that agrees and must not make a wrong name win; every merge in `merge_log`, every disputed pair in `merge_candidates`). A placeholder phone — its significant digits use at most two distinct digits, repeat one short block or run consecutively — is no matching key and never makes a phone shared, while the stored value stays, since such a number can be one person's real contact. The payload of the 2024 intake webhook is one more source of the winning values: what the person sent, loaded on 2024-01-25/26, so that day is its time, and its priority is the last one, because the same data was then copied into the other bases and edited there. It belongs to one record for all its fields — the `all_users` row its link names, else the `all_users` row of its id, else the `loose_users` rows of that id — and is never evidence of the matching. It fills what the person lacks and competes by the same rule, with one reading of its settlement code: a winning text with no link that names the same place takes the link of the code, because the code only says which of the namesakes is meant; where the two name different places there is no link. Name parts are put into the right fields before the matching. The rows of `all_users` made from that payload hold surname and patronymic in each other's column, so where the payload of a row states the same parts with the two exchanged, its order is taken, unless the payload's surname has the form of a patronymic and no patronymic stands beside it. A surname and given name typed into each other's field are turned round on the frequencies of the input itself, and records that look exchanged are no evidence there. The old platform's placeholder («No_name»), a label of the form, an e-mail address or a URL and a value with no letter are no name part, so they match nobody; an initial is one. A person left with no name gets an account with no display name, as any account without one, and signs in as usual. Every run prints a reconciliation report — values changed per rule, groups merged, items queued, items rejected and why — and a re-run on the same input gives the same result.

### 2.21 File — new `files`

`id` · `storage_key` (unique, the object-storage key) · `kind` (person photo · expert photo · logo · cover / poster · programme file · document · …) · `mime_type` · `size_bytes` · `checksum` (sha-256) · `source_url` (the address the file was copied from, NULL for an upload) · `created_at`. One row per stored object; an entity references its file through a `file_id` link, never through a text key of its own. The feature-012 text keys `experts.photo_ref`, `organisations.logo_ref` and `projects.cover_ref` become the `photo_file_id` / `logo_file_id` / `cover_file_id` links (§2.3, §2.5, §2.9); the file keys of other shipped features (the feature-014 `poster_ref`, the materials covers and images) become `file_id` links in the slice that next touches their table. The old platform's files (people and speaker photos, logos, event posters, programme PDFs on the Bubble CDN) are copied into object storage before that CDN is switched off, each with its `source_url` and checksum.

### 2.22 Outgoing-message log — new `message_log`

`id` · `person_id` (fk → §2.1) · `channel` (e-mail · SMS · Telegram · push) · `template` (template code and version) · `sent_at` · `delivery_status` (queued · sent · delivered · bounced · failed) · `status_at` · `provider_message_id` · `source` (DS · migration). One log of every message sent to a person: the DS transactional messages and the old platform's mail history (letters, mailings and their delivery logs) land in the same rows, the old ones with source "migration". It is the `notifications` table ADR-0003 design plans, partitioned by month. Message bodies are not stored — the template and its version name the text. The old platform's support requests become a new kind of `applications`; its technical logs (cron, sessions) stay in the raw layer only.

---

## 3. Relationships

```mermaid
erDiagram
  PERSON ||--o{ ROLE_ASSIGNMENT : holds
  PERSON ||--o{ MEMBERSHIP : belongs_via
  ORGANISATION ||--o{ MEMBERSHIP : grants
  PERSON ||--o| ACCOUNT_EXPERT_LINK : claims
  EXPERT ||--o| ACCOUNT_EXPERT_LINK : claimed_by
  ORGANISATION ||--o{ EXPERT : employs
  PROJECT ||--o{ PROJECT_EXPERTS : includes
  EXPERT ||--o{ PROJECT_EXPERTS : contributes_to
  PROJECT ||--o{ PROJECT_ORGANISATIONS : funded_by
  ORGANISATION ||--o{ PROJECT_ORGANISATIONS : funds
  PROJECT ||--o{ OUTPUT : produces
  OUTPUT ||--o{ POSTING : attributed_to
  DIRECTION ||--o{ PROJECT : classifies
  DIRECTION ||--o{ OUTPUT : classifies
  DIRECTION ||--o{ DIRECTION_ADJACENCY : adjacent_to
  DIRECTION ||--o{ DIRECTION_SPECIALTIES : maps_to
  SPECIALTY_MINZDRAV ||--o{ DIRECTION_SPECIALTIES : mapped_by
  PERSON ||--o{ DOCTOR_SPECIALTIES : declares
  SPECIALTY_MINZDRAV ||--o{ DOCTOR_SPECIALTIES : declared_in
  PERSON ||--o{ LEDGER_ACCOUNT : owns
  PROJECT ||--o{ LEDGER_ACCOUNT : funds
  ORGANISATION ||--o{ LEDGER_ACCOUNT : owns
  LEDGER_ACCOUNT ||--o{ POSTING : debited_credited
  PERSON ||--o{ DOCUMENT_RECORD : provides
  PERSON ||--o{ CONSENT_ACCEPTANCE : accepts
  PERSON ||--o{ CONSENT_WITHDRAWAL : withdraws
  CONSENT_VERSION ||--o{ CONSENT_ACCEPTANCE : accepted_as
  CONSENT_VERSION ||--o{ CONSENT_WITHDRAWAL : withdrawn_as
  PERSON ||--o| OLD_PLATFORM_PEOPLE : migrated_from
  PERSON ||--o{ USER_CONTACTS : reachable_at
  PERSON ||--o{ MESSAGE_LOG : receives
  FILE ||--o{ DOCUMENT_RECORD : stores
  FILE ||--o{ EVENT_PROGRAMME_FILE : stores
  FILE ||--o{ PERSON : pictures
  FILE ||--o{ EXPERT : pictures
  FILE ||--o{ ORGANISATION : logo_of
  FILE ||--o{ PROJECT : covers
  PERSON ||--o{ DOCTOR_WORKPLACES : works_at
  MED_ORGANISATION ||--o{ DOCTOR_WORKPLACES : employs_doctor
  MED_ORGANISATION ||--o{ ORGANISATION : registered_as
  SETTLEMENT ||--o{ PERSON : locates
  SETTLEMENT ||--o{ MED_ORGANISATION : locates
  REGION ||--o{ SETTLEMENT : contains
  EVENT ||--o{ EVENT_ORGANISATIONS : partnered_by
  ORGANISATION ||--o{ EVENT_ORGANISATIONS : partners
  PARTNERSHIP_LEVEL ||--o{ EVENT_ORGANISATIONS : grades
  PARTNERSHIP_LEVEL ||--o{ PROJECT_ORGANISATIONS : grades
  EVENT ||--o{ EVENT_SPECIALTIES : targets
  SPECIALTY_MINZDRAV ||--o{ EVENT_SPECIALTIES : targeted_by
  SETTLEMENT ||--o{ EVENT : hosts
  EVENT ||--o{ PROGRAMME_DAY : schedules
  PROGRAMME_DAY ||--o{ PROGRAMME_SECTION : contains
  PROGRAMME_SECTION ||--o{ PROGRAMME_TALK : contains
  EXPERT ||--o{ PROGRAMME_SECTION : moderates
  EXPERT ||--o{ PROGRAMME_TALK : speaks_at
  EVENT ||--o{ EVENT_PROGRAMME_FILE : attaches
  EVENT ||--o{ REGISTRATION : registers
  REGISTRATION ||--o| PARTICIPATION_OUTCOME : results_in
```

The four provenance tables of §2.20 are not drawn: `migration_crosswalk`, `merge_log` and `merge_candidates` point at a row of any entity through `target_table` / `target_id`, `entity` / `survivor_id` / `merged_id` and `entity` / `left_id` / `right_id`, and `value_crosswalk` at a row of the reference book its `domain` names.

Load-bearing invariants:

1. One person = one `PERSON` row on both storefronts (OWD-1).
2. Access to another person's personalia is never a property of an account — it is _(active membership) × (sponsored object) × (consent for the purpose)_.
3. Every output and every posting carries a `project_id` (OWD-9).
4. Balances are derived, never stored as mutable state (OWD-10).
5. A confirmed account↔expert link is unique on both sides.
6. A person declares their specialty through `DOCTOR_SPECIALTIES`, never as a column on `PERSON`: at most one active `primary` row per person (§2.1), and superseded rows are retired, not overwritten.
7. A reference field — settlement, a workplace's medical organisation, specialty, association — never holds free input: it is a link to a reference-book row, or an empty link with the old platform's source string shown read-only. A workplace row that holds only a position has neither link nor source string and is never matched.
8. Every migrated row is traced to its source records in `migration_crosswalk`; a re-run of the same source never creates a second DS row.
9. Two rows of one entity are merged only through a `merge_log` row, which can be undone; a shared phone or a bare full name never merges people automatically, and a disputed pair stays two rows until its `merge_candidates` row is confirmed.

---

## 4. Storefront ownership

One schema and one database serve every storefront. The `Shown on` column says which storefronts show the entity; it never means a per-storefront copy — every storefront that shows an entity reads the same rows through the same contract, and a feature reuses an existing entity before it defines a new one.

| Entity                                                                        | Shown on   | Note                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Person (account)                                                              | both       | one account, two storefronts                                                                                                                                                                                                              |
| Role assignment                                                               | admin-only | granted in the admin surface                                                                                                                                                                                                              |
| Organisation                                                                  | both       | one registry; the investor / clinical-base cabinets and the investors leaderboard are on the Academy, the doctor storefront reads the same registry where it shows an organisation (partner / representative attribution at registration) |
| Membership                                                                    | academy    | managed by the organisation admin                                                                                                                                                                                                         |
| Project                                                                       | academy    | the doctor storefront shows outputs, which reference the same project rows, never a project page                                                                                                                                          |
| Output — event / recording                                                    | both       | authored in the Academy, consumed on the doctor storefront                                                                                                                                                                                |
| Output — school / course / module / lesson / podcast                          | both       | same                                                                                                                                                                                                                                      |
| Minzdrav specialty                                                            | both       | profile + documents                                                                                                                                                                                                                       |
| Direction                                                                     | both       | catalogue axis on the doctor storefront, planning axis in the Academy                                                                                                                                                                     |
| Expert                                                                        | both       | public expert card on both; editing is backstage                                                                                                                                                                                          |
| Account ↔ expert link                                                         | both       | claimed on the doctor storefront ("It's me"), confirmed admin-only                                                                                                                                                                        |
| Ledger account / posting                                                      | both       | one ledger; the doctor storefront shows the doctor's own points balance, the Academy shows accruals and postings                                                                                                                          |
| Document record                                                               | admin-only | uploaded by the doctor, readable only with the verification right                                                                                                                                                                         |
| Consent (catalogue and given / withdrawn events)                              | both       | granted and revoked by the doctor, read across the platform                                                                                                                                                                               |
| File                                                                          | both       | the stored object behind a photo, logo, cover, programme file or document; each entity's own rule decides who sees it                                                                                                                     |
| Outgoing-message log                                                          | admin-only | delivery history for support and reports                                                                                                                                                                                                  |
| Provenance crosswalk / merge log / merge-candidate register / value crosswalk | admin-only | migration audit and the review queue; the person's own «this is also me» confirmation (#4691) decides a register row from the account                                                                                                     |
| Region / settlement / medical organisation                                    | both       | reference books from GAR and FRMO; profile, feed, investor cabinet                                                                                                                                                                        |
| Doctor's workplace                                                            | both       | the doctor's profile; the Academy investor cabinet reads the same rows (no contacts, OWD-2)                                                                                                                                               |
| Event partners, specialties and programme                                     | both       | maintained in the Academy, shown on the event pages of both storefronts                                                                                                                                                                   |
| Participation outcome                                                         | both       | the doctor's history; sponsor reports in the Academy                                                                                                                                                                                      |

`admin-only` means the entity has no public surface on either storefront.

---

## 5. Mapping to the current schema

| Existing table (`packages/db/src/schema/`)                  | Verdict                | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                                                     | **extended**           | §2.1; `role` retired in favour of role assignments (§2.2) after backfill; profile + verification attributes added, plus the `settlement_id` link with its source string; workplaces are the `doctor_workplaces` link, associations are memberships                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `events`                                                    | **kept**               | the event output (§2.6); the `school` text moves to the direction reference; the `specialties` array → the `event_specialties` link, the `partner_ref` text → the `event_organisations` link with role and partnership level (§2.17); `program_pdf_ref` → `event_programme_files`; `settlement_id` and the venue's FIAS code are added                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `event_speakers`                                            | **kept**               | legacy speaker rows; merge into `experts` per feature-012 §4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `registrations`                                             | **kept**               | participation in an event output; the accrual source of attention-points postings; its outcome is `participation_outcomes` (§2.19), computed from `presence_beats`, check-ins and the 044 per-day `registration_attendance`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `taxonomy.projects`                                         | **kept**               | §2.5, the container — gains `direction_id`; `cover_ref` → the `cover_file_id` link (§2.21)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `taxonomy.experts`                                          | **kept**               | §2.9, gains `primary_direction_id` + `organisation_id`; `photo_ref` → the `photo_file_id` link (§2.21); `user_id` holds the confirmed account link (§2.10)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `taxonomy.topics`                                           | **renamed + extended** | → `directions` (§2.8) with adjacency and the specialty link; `event_topics` follows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `taxonomy.partners`                                         | **renamed + extended** | → `organisations` (§2.3) with its kinds from the `organisation_roles` reference book (investor · clinical base · licensee · professional association, more expected) and the `med_organisation_id` link; `logo_ref` → the `logo_file_id` link (§2.21); the `project_organisations` link gains `partnership_level_id`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `taxonomy.event_experts` / `event_projects`                 | **kept**               | feature-012 relations, absorbed as they are (#1288/#1289)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `event_recordings`                                          | **kept**               | feature 014, absorbed; its `poster_ref` becomes a `file_id` link (§2.21) in the slice that next touches the table                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `consent_records`                                           | **replaced**           | §2.14 — by the ADR-0009 `consent_versions` catalogue and the `consent_acceptances` / `consent_withdrawals` event log; existing rows convert to acceptances, `applications.consent_record_id` re-points to the acceptance                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `old_platform_people`                                       | **narrowed**           | §2.1, feature 043 — keeps `user_id`, `consent_source` (values renamed to the evidence kinds `form-checkbox` / `no-evidence`) and `old_registered_at`; the old ids, `source_modified_at` and the run times move into `migration_crosswalk` (§2.20)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `applications`                                              | **extended**           | gains the support-request kind for the old platform's support requests (§2.22); its consent link follows §2.14                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `audit_ledger`                                              | **kept**               | feature 010; gains the link-transition and document-access event types                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `lifecycle.ts` (not a table)                                | **kept**               | the `record_status` pgEnum + the shared retained-row lifecycle column helpers reused by every table (ADR-0003 §3.6)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `presence_beats`                                            | **kept**               | attention measurement — a posting source, not a ledger; only beats accepted by the DS server — the old platform's beats stay in the raw layer (§2.19)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `idempotency_keys` / `media_cleanup_jobs` / `stream_config` | **kept**               | operational, untouched                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| — (new)                                                     | **new**                | `role_assignments`, `memberships` (§2.4, shipped by migration 0098), `account_expert_links` (with the "It's me" button, §2.10), `specialties_minzdrav`, `doctor_specialties` (§2.1, shipped by migration 0027), `user_contacts` (§2.1, shipped by migration 0093), `doctor_workplaces` (§2.1, shipped by migration 0097), `regions` / `settlements` (§2.15), `med_organisations` (§2.16), `event_organisations` / `partnership_levels` / `event_specialties` (§2.17), the programme tables and `event_programme_files` (§2.18), `participation_outcomes` (§2.19), `direction_adjacency`, `direction_specialties`, the output tables (school/course/module/lesson/podcast), `ledger_accounts`, `postings`, `document_records`, `consent_versions` / `consent_acceptances` / `consent_withdrawals` (§2.14), `migration_crosswalk` / `merge_log` / `merge_candidates` / `value_crosswalk` (§2.20), `files` (§2.21), `message_log` (§2.22) |

**Feature 012 and feature 014 are absorbed, not rewritten.** The shipped-surface changes are exactly these: the `topics` → `directions` and `partners` → `organisations` rename, its own migration slice preserving the retained-row lifecycle (#1278); the file keys (`*_ref`) → `file_id` links (§2.21); `consent_records` replaced by the ADR-0009 catalogue and event log (§2.14, #4600); and `old_platform_people` narrowed, its old ids and run times moving into `migration_crosswalk` with its consent-source values renamed (§2.1, §2.20).

**REQ-105 (people of the old Doctor.School platform + congress registration base) is a follow-up**, its pipeline not designed here (ADR-0016 §9); the old platform's data lands in this spec's entities — the reference fields and workplaces of §2.1, associations §2.4, speaker links §2.10, events and programme §2.17–§2.18, participation outcome §2.19, files §2.21 and the mail history §2.22 — every row traced in the provenance crosswalk and passed through the cleansing step of §2.20. The external contact bases of the 2026-12-08 shared-folder archive (agency, partner and mailing lists) stay in the raw layer only: kept in full, they create no accounts or profiles; if inviting those people is decided later, the invited ones are raised into accounts by the 043 mechanism with source system «external base» in the crosswalk. The legal basis is the same operator plus, for the people who registered through the form, the registration checkbox; the ~29.9k 2023 bulk-load contacts are imported on the owner's risk and their notice adds the personal-data processing consent; the missing consents are accepted through a non-blocking notice in the personal account; the mapping register and the raw-landing and SQL-transform runs belong to the migration brief (`specs/product/old-platform-migration/brief.md`), before the first investor report.

---

## 6. Terminology (RU term → entity)

| RU term (binding — `discovery-glossary-ru.md`) | Entity                                                                     |
| ---------------------------------------------- | -------------------------------------------------------------------------- |
| Человек / учётная запись                       | Person (account) — §2.1                                                    |
| Врач                                           | Person with the `doctor` role assignment                                   |
| Эксперт                                        | Expert — §2.9                                                              |
| Автор / соавтор                                | Role assignment scoped to a project/output                                 |
| Инвестор (организация)                         | Organisation with the `investor` kind — §2.3                               |
| Участник                                       | BBM-level term — out of the DS model                                       |
| Клиническая база                               | Organisation with the `clinical base` kind                                 |
| Представитель инвестора / медпред              | Membership role — §2.4; the медпред carries personal attribution (REQ-114) |
| Верификатор                                    | Role assignment `verifier` — §2.2                                          |
| Проект                                         | Project — §2.5                                                             |
| Школа / курс / урок / подкаст / событие        | Project outputs — §2.6                                                     |
| Специальность (Минздрав)                       | Minzdrav specialty — §2.7                                                  |
| Направление                                    | Direction — §2.8                                                           |
| Очки внимания                                  | Ledger account, unit `attention_points` — §2.11                            |
| Начисление / проводка                          | Posting — §2.12                                                            |
| Фонд урока / мероприятия                       | Ledger account, subject `project_fund`                                     |
| Документ врача                                 | Document record — §2.13                                                    |
| Согласие                                       | Consent — catalogue version and given / withdrawn event — §2.14            |

The synonyms banned by the glossary are not used anywhere in this model, in entity names, or in the surfaces built from it.

---

## 7. Verification strategy

1. The entity inventory of §2 is the checklist the first schema slice is reviewed against; the Zod contracts in `packages/schemas` mirror it per ADR-0002 §3.
2. The invariants of §3 become e2e assertions in the slices that implement them (unique confirmed link, project reference on every posting, derived balance).
3. The mapping table of §5 is re-checked on every schema addition or rename — a table absent from it is decision-debt.
4. The storefront-ownership table of §4 is the answer of record for "which storefront surfaces this"; a feature spec contradicting it is a review failure.
