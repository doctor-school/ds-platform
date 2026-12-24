---
title: "043 — Old-platform audience migration: the import of people"
description: "Requirements for the data migration of the old Doctor.School platform's people to DS Platform: an operator CLI in apps/api that reads the Bubble Users and Directual WebUser exports from a local path, joins them by bubble_id then by e-mail, keys each person on the trimmed lower-cased primary e-mail, merges case-equal addresses, skips rows with no e-mail, creates credential-less accounts through the 044 passwordless path, lets an existing DS Platform account win and fills only its empty fields, stores every profile field (names, birth date, gender, city, workplaces, positions, associations, social links, specialty, photo), every phone — primary and additional — and the additional e-mails as contact data only, never writing a phone into `users.phone`, records each person's consent source (form registrant or 2023 bulk load) and old-platform registration date without writing any consent row, re-runs idempotently at cutover by Modified Date, reports counts only, keeps the existing 003 e-mail-code sign-in as the way in, and keeps migrated people out of the sponsor presence export until they accept the partner data-sharing consent. Backend-only."
slug: 043-old-platform-audience-migration
status: Superseded
surface: backend-only
storefronts: none
storefronts_reason: "A data migration with no screen of its own: migrated people sign in through the existing 003 e-mail code screens, and the account screens that show the consent notice and the carried profile fields are tracked in #4356."
tracker: https://github.com/doctor-school/ds-platform/milestone/32
prior_decisions:
  - "ADR-0016 — Core domain model (§1 one person, one account; §7 consents per purpose, an investor receives data only for consented doctors; §9 REQ-105: a first import plus a re-run of the same import at cutover, never a synchronisation, and the consent basis; design §2.1 profile attributes on `users`, §2.14 `consent_records`)"
  - "ADR-0015 — Two-storefront topology (OWD-7 no GetCourse integration; OQ-6 the legal basis for importing the old platform's people, closed by the owner on 2026-11-30)"
  - "ADR-0003 — Data layer (Drizzle schema SSOT in `packages/db/src/schema/`, the retained-row lifecycle, append-only `consent_records`)"
  - "ADR-0006 — Documentation and testing (§4 triplet, flat EARS numbering; Vitest e2e against the real `apps/api` stack)"
  - "ADR-0009 — Personal-data lifecycle (the new profile columns, contacts and old-platform keys are personal data under its retention and erasure)"
  - "Feature 003 — e-mail-code sign-in of an unverified, password-less account (EARS-34, EARS-41)"
  - "Feature 044 — the passwordless account path `PasswordlessAccounts.createPasswordlessAccount` (EARS-4, EARS-6) and the name normalisation (EARS-33)"
  - "Feature 021 — consent purposes `medical-worker-declaration`, `partner-data-sharing`, `marketing-communications`"
  - "Feature 006 — the sponsor presence export `presence:export` (EARS-5)"
  - "Owner and lead decisions on #1825 (В-1…В-10, 2026-11-26 … 2026-11-30) and the lead's technical calls of 2026-11-30 (identity and merge, rows with no e-mail, creation date, consent source, contacts, re-run, runtime)"
issues:
  [
    1825,
    4358,
    4359,
    4360,
    4361,
    4362,
    4363,
    4364,
    4365,
    4366,
    4367,
    4368,
    4369,
    4370,
    4371,
    4373,
    4374,
  ]
lang: en
---

> **EN (this)** · **RU:** [`043-requirements-ru.md`](./043-requirements-ru.md)

> **Superseded by the mapping register and the people-domain SQL transform** (owner's restatement of 2026-12-01; [brief](../../product/old-platform-migration/brief.md), raw landing [#4420](https://github.com/doctor-school/ds-platform/issues/4420), exports [#4421](https://github.com/doctor-school/ds-platform/issues/4421), [#1825](https://github.com/doctor-school/ds-platform/issues/1825)). The whole old platform lands raw in the production database and moves into the DS model through SQL transforms per domain, so this people-only importer is replaced, and its scope cuts are withdrawn: the first run plus a cutover re-run, skipping people with no e-mail (EARS-4), GetCourse-only people left out, and old-platform roles, partner teams and service fields not carried (EARS-5). **Stay in force (landed):** the `old_platform_people` row with its consent-source rule — `no-evidence` for a Bubble `Creation Date` on 2023-08-13/14 (Europe/Moscow) and for every account created from the 2024 intake (no registration form, so no checkbox is proven), `form-checkbox` for every other person (the evidence kinds that replace the shipped `no-evidence` / `form-checkbox`) — and the old registration date (EARS-7), its old ids and run times moving into the provenance crosswalk `migration_crosswalk` (ADR-0016 design §2.1, §2.20); and the exclusion of a migrated person without a `partner-data-sharing` consent from the sponsor presence export (EARS-16). The people-domain transform keeps both; the importer CLI landed for EARS-1…EARS-6 is removed, and its successor is `old-platform:people` (`apps/api/src/old-platform-migration/people/README.md`, [#4490](https://github.com/doctor-school/ds-platform/issues/4490)). What follows describes the replaced importer.
>
> PRD: [`043-product.md`](./043-product.md) (US-1…US-13; US-2, US-6, US-7, US-11 retired to #4356). Design: [`043-design.md`](./043-design.md) · Scenarios: [`043-scenarios.feature`](./043-scenarios.feature). Source record: [`legacy-recon.md`](../../product/old-platform-migration/legacy-recon.md) — every count below comes from it or from #1825. Epic: [Old-platform migration — product brief](../../product/old-platform-migration/brief.md). The import puts no screen in front of anyone, so `surface: backend-only`; the account notice and the carried profile fields on screen are #4356.

# 043 — Old-platform audience migration (Requirements)

## Outcomes

- The people of the old Doctor.School platform — the union of Bubble `Users` and Directual `WebUser`, about 40,158 people — have DS Platform accounts they reach with the existing 003 e-mail code on their primary e-mail, with no registration form and no password.
- Every profile field a person filled in on the old platform is stored on their DS Platform account; every phone and every additional e-mail is stored as contact data and never identifies anyone at sign-in — the primary e-mail is the only way in.
- An account that already existed on DS Platform keeps every value it held; old-platform data fills only its empty fields.
- Each migrated person carries a consent source — `form-checkbox` or `no-evidence` — and the old-platform registration date, so the #4356 notice knows which consents to list without going back to the old platform.
- The operator runs the same import twice — now and at cutover — with no duplicates and no deletions, and each run reports counts only.

## Scope

**In scope**

- An operator CLI in `apps/api` that reads the old-platform CSV exports from a local directory given at run time, with a dry-run mode that writes nothing and prints the report.
- The join of the two bases, the person key, the merge of case-equal addresses, the skip rules.
- Account creation through the 044 passwordless path, and the fill-only-empty write onto an existing account.
- Schema additions: profile columns on `users`, an additional-contacts table, an old-platform provenance table, and an `additional` value of the `doctor_specialty_role` enum (design «Data model»).
- The consent-source rule and the provenance row; no `consent_records` row is written.
- The idempotent cutover re-run.
- The counts-only report.
- The existing 003 sign-in reaching a migrated account, proven end to end.
- Migrated people kept out of the 006 sponsor presence export until they hold a `partner-data-sharing` consent.

**Out of scope**

- The account consent notice, accepting the missing consents there, and showing and editing the carried profile fields — #4356.
- Old-platform history (broadcasts, attendance, НМО codes, views) — В-4; kept in the pre-shutdown snapshot.
- The pre-shutdown snapshot itself and the export operation that produces the CSV files — the owner's operation (recon §1, §9).
- Sign-in by phone or by an additional e-mail (В-6).
- A synchronisation with the old platform (В-2, ADR-0016 §9).
- GetCourse-only people (В-9), the consultant-network CSV (В-8), the past-congress base.
- The speaker ↔ account pairs of the old platform as REQ-106 link candidates (PRD open question 5; ADR-0016 §3).
- Telling people about the move (PRD open question 1; the Product Lead).
- Carrying old-platform roles, partner teams, DS coins, orders, ratings, passwords and service fields (recon §3, §5).

## Constraints

- **Personal data never enters git, logs, CI or the report.** The exports are read from a path given at run time; the CLI's stdout, stderr and logs carry counts and reason codes only — never an e-mail, phone, name, old-platform id or any other person-bound value. Test fixtures are synthetic.
- **No synchronisation.** No entity and no code path assumes a live counterpart on the old platform; the import is a one-way read of files (ADR-0016 §9).
- **One person, one account** (ADR-0016 §1): one primary e-mail, compared case-insensitively, belongs to at most one account (`users.email` is `citext` unique).
- **The DS Platform account wins** (В-3): no run changes a non-empty value of an existing account, its role, its e-mail verification or any of its consent rows.
- **No consent is written by the import.** `consent_records` is append-only legal evidence of what a person accepted; the old platform recorded no per-person consent (recon §6), so the import records the consent source as a fact about the person, not as a consent.
- **Canon, not a fork.** Accounts are created through `PasswordlessAccounts.createPasswordlessAccount` (044 EARS-4); sign-in is 003 unchanged.

## Prior decisions

- ADR-0016 §9 — REQ-105 is an import into the core model: a first import plus a re-run at cutover that takes only new and changed accounts. The legal basis: the same operator on both platforms (В-1); the registration checkbox for form registrants; the 2023 bulk load imported on the owner's risk (В-10 «б»).
- ADR-0016 §7, design §2.14 — consents per purpose; an investor-facing projection includes only doctors with an active consent for that purpose.
- ADR-0015 OQ-6 — the legal basis above, closed by the owner on 2026-11-30.
- В-2 (lead) two runs of one import · В-3 (lead) the DS account wins · В-4 (owner) profile first, history later · В-5 (owner) «Перенести всё» · В-6 (lead) phones are contact data only, sign-in by the primary e-mail only · В-7 (owner) no consent step at sign-in · В-9 (lead) no GetCourse-only people · В-10 (owner) the bulk load imported on the owner's risk.
- Lead technical calls of 2026-11-30 (#1825): the person key and the case-equal merge; rows without an e-mail are not imported and stay in the old-platform snapshot; every phone is contact data, never `users.phone`; `created_at` is the import time and the old registration date is its own field; the consent source; additional contacts are contact data only; the idempotent re-run by `Modified Date`; the operator CLI with dry-run and a counts-only report.

## Event Model

### Commands

- `ImportOldPlatformPeople(sourceDir, dryRun)` — the operator CLI run.

### Events

- `Registered` (the existing 003/044 audit event) — one per account the run creates.
- `OldPlatformPersonImported` — the provenance row written or updated for a person (a row in `old_platform_people`, not a ledger event).
- `ImportReported` — the counts-only report on stdout at the end of the run.

### Read models

- `old_platform_people` — per migrated account: consent source, old registration date. Its old-platform keys, source modified dates and import timestamps are `migration_crosswalk` rows (ADR-0016 design §2.20), one per old-platform record.
- `user_contacts` — every migrated phone and the additional e-mails, contact data only.
- The 006 `EventPresence` export, filtered for migrated people without a `partner-data-sharing` consent.

### Policies

- When a person's key has no account → create one through the 044 path.
- When it has one → fill only empty fields.
- When a re-run sees an unchanged `Modified Date` → write nothing for that person.

## EARS requirements

- **EARS-1** _(realizes: US-9, US-10)_ — WHEN the operator runs the import CLI with a source directory, THE SYSTEM SHALL read the Bubble `Users`, Directual `WebUser`, Bubble `additionalUserEmails` and Bubble `additionalUserPhones` CSV exports and the two specialty dictionaries from that directory, and SHALL refuse to start — writing nothing — when a required file is missing or a required column is absent. WITH `--dry-run`, THE SYSTEM SHALL compute every decision of the run against the current database and print the same report, and SHALL write nothing to the database, call no identity-provider write and store no object.
- **EARS-2** _(realizes: US-9, US-12)_ — THE SYSTEM SHALL join a `WebUser` row to a Bubble user first by `WebUser.bubble_id` equal to the Bubble `unique id`, then, for a row still unjoined, by equal person key (EARS-3); an unjoined `WebUser` row SHALL be a person of its own. For a joined person, THE SYSTEM SHALL take each field from `WebUser` where it is non-empty and from Bubble otherwise; when one Bubble user is joined by two `WebUser` rows, the row with the later `Modified Date` SHALL be taken first and the other SHALL fill only fields still empty, and each such fold SHALL be counted as a merge.
- **EARS-3** _(realizes: US-3, US-4, US-9)_ — THE SYSTEM SHALL key each person on their primary e-mail trimmed and lower-cased. WHEN two or more people of the union share one key, THE SYSTEM SHALL produce one account for that key, take the person with the latest `Modified Date` first, let the others fill only fields still empty, and count each folded person as a merge.
- **EARS-4** _(realizes: US-10)_ — WHEN a person of the union has no primary e-mail, or a primary e-mail that is not a syntactically valid address, THE SYSTEM SHALL NOT import that person, SHALL write nothing for them, and SHALL count them as skipped with the reason `no-email` or `invalid-email`; such a person stays only in the old platform's pre-shutdown snapshot. A phone SHALL NOT stand in for a missing e-mail.
- **EARS-5** _(realizes: US-1, US-9)_ — WHEN a person's key belongs to no DS Platform account, THE SYSTEM SHALL create the account through `PasswordlessAccounts.createPasswordlessAccount`: an identity-provider user with no credential and no phone, and a `users` row with that e-mail, `email_verified = false`, the default role `doctor_guest` and `created_at` set to the import time, and SHALL write the person's `old_platform_people` row and `migration_crosswalk` rows in the same transaction. THE SYSTEM SHALL NOT carry any old-platform password, password hash, role, partner team or service field, and SHALL write no `consent_records` row.
- **EARS-6** _(realizes: US-4)_ — WHEN a person's key belongs to an existing DS Platform account — known to the identity provider or to the `users` mirror, created by 003, 021, 044, a tester or an earlier run — THE SYSTEM SHALL leave every non-empty value of that account, its role, its e-mail verification state and its consent rows unchanged, SHALL write old-platform values only into fields that are empty, SHALL write or update the person's `old_platform_people` row and `migration_crosswalk` rows, and SHALL count the person as `updated` when at least one field was filled and as `unchanged` otherwise.
- **EARS-7** _(realizes: US-13)_ — THE SYSTEM SHALL record on every imported person's `old_platform_people` row exactly one consent source: `no-evidence` when the person's Bubble `Creation Date` falls on 2023-08-13 or 2023-08-14 (Europe/Moscow), and `form-checkbox` otherwise, including every `WebUser`-only person; and SHALL record the old-platform registration date — the earliest one over all the person's old-platform records, the 2024 intake payload included — in its own column. A later run SHALL NOT change a recorded consent source.
- **EARS-8** _(realizes: US-12)_ — THE SYSTEM SHALL store, by the fill-only-empty rule of EARS-6, the person's surname, first name and patronymic (normalised as 044 EARS-33), the display name «Surname First» derived from them, the birth date, the gender, the settlement (`settlement_id`, from the city with its DaData code), the workplaces with their positions (`doctor_workplaces`), the professional associations (memberships) and the Telegram, Instagram, YouTube and website links, in the columns the design's field map names. A value that does not parse — a birth date that is not a calendar date, a gender outside the mapped values, a link that is not an `http(s)` URL — SHALL NOT be stored, and SHALL be counted per field with the reason `unparsed`.
- **EARS-9** _(realizes: US-12)_ — THE SYSTEM SHALL map each of a person's old-platform specialties to a `specialties_minzdrav` row by its normalised title or the checked-in crosswalk, SHALL store the first mapped specialty as the person's primary `doctor_specialties` row only when the account holds no active primary specialty, and SHALL store the remaining mapped specialties with the role `additional`. A specialty that maps to no row SHALL NOT be stored and SHALL be counted as `specialty-unmapped`.
- **EARS-10** _(realizes: US-12)_ — WHEN a person has a primary phone on the old platform, THE SYSTEM SHALL store it, normalised to E.164, as a `user_contacts` row of kind `phone` with `is_primary = true`, whether or not another person or account holds the same number, and SHALL NOT write any migrated phone into `users.phone` or give it to the identity provider. A number that does not normalise to E.164 SHALL NOT be stored and SHALL be counted as `phone-unparsed`.
- **EARS-11** _(realizes: US-3, US-12)_ — THE SYSTEM SHALL store every additional e-mail and additional phone a person lists (`add_emails`, `add_phones`, `additionalUserEmails`, `additionalUserPhones`), and the primary e-mail of a joined row that lost to the person's key, as `user_contacts` rows of that account, de-duplicated per account, kind and value, with `is_primary = false`, and SHALL NOT write any of them into `users.email`, `users.phone` or the identity provider. WHEN a code is requested on such an address or number, THE SYSTEM SHALL resolve it to no account through it.
- **EARS-12** _(realizes: US-12)_ — WHEN a person has an old-platform profile photo URL and the account holds no photo, THE SYSTEM SHALL fetch the image, SHALL store it in object storage with a `files` row, SHALL link that row to the account in `users.avatar_file_id`, and SHALL accept only an image of a permitted type and size. WHEN the fetch fails or the file is refused, THE SYSTEM SHALL store no photo and SHALL count the person as `photo-unavailable`; a later run SHALL try again. WHEN the photo URL no longer answers — as at the cutover re-run once the old platform's files are gone — THE SYSTEM SHALL skip the photo, count it as `photo-unavailable` and continue the run.
- **EARS-13** _(realizes: US-9)_ — WHEN the import runs again over fresh exports, THE SYSTEM SHALL find a person's account first by the old-platform keys in `migration_crosswalk`, then by the person key; SHALL write nothing for a person whose source `Modified Date` is not later than the one recorded, counting them as `unchanged`, save the photo retry of EARS-12; SHALL apply EARS-5…EARS-12 to new people and to people whose `Modified Date` is later; and SHALL NOT create a second account for anyone, delete, retire or deactivate any row, or remove any stored value.
- **EARS-14** _(realizes: US-10)_ — WHEN a run ends, THE SYSTEM SHALL print one JSON report with counts only: rows read per source, joined by `bubble_id`, joined by e-mail, the people of the union, merged (folded `WebUser` rows of EARS-2 and folded people of EARS-3, apart), skipped per reason, created, updated, unchanged, per consent source, per field the stored and `unparsed` counts, and the phone, specialty, photo and contact counts of EARS-9…EARS-12; the people of the union SHALL equal created + updated + unchanged + people folded by EARS-3 + skipped. A person whose write fails SHALL be counted as skipped with the reason `write-failed` while the run continues; an unreachable identity provider or database SHALL stop the run with a non-zero exit, the report so far and no personal value. No output, log line or error message of the run SHALL carry an e-mail, phone, name, old-platform id or other person-bound value.
- **EARS-15** _(realizes: US-1, US-5)_ — WHEN a migrated person requests a sign-in code on their primary e-mail through the existing 003 sign-in, THE SYSTEM SHALL send the verify-to-sign-in code (003 EARS-34), and WHEN they submit it, SHALL confirm the address and open the session on the first accepted code (003 EARS-41), with no registration form, no password and no consent step before the session or before content.
- **EARS-16** _(realizes: US-8)_ — WHEN the 006 sponsor presence export (`presence:export`, 006 EARS-5) runs, THE SYSTEM SHALL omit every account that has an `old_platform_people` row and holds no `partner-data-sharing` consent row, and SHALL include it once such a row exists.

## Invariants

- One case-insensitive primary e-mail ↔ at most one account; a re-run over the same exports creates no account.
- No run changes a value that was non-empty before it; no run deletes, retires or deactivates a row.
- Every account with an `old_platform_people` row has exactly one consent source.
- The import writes no `consent_records` row and no `partner-data-sharing` consent exists for a migrated person until they accept it themselves.
- No old-platform password or hash, role or partner team reaches DS Platform.
- No migrated phone is ever written into `users.phone`; sign-in is by the primary e-mail only.
- `user_contacts` values are never sign-in identifiers: no code request resolves an account through them, and the identity provider never holds them.
- No personal value appears in the run's output, logs, CI or git.

## Verification

Backend-only (F-22): Vitest e2e against the real `apps/api` → Postgres stack with the fake identity provider and fake object storage, plus unit tests; no browser row. Fixtures are synthetic CSVs shaped like the exports — never a real export.

The targets are the tests of the successor `old-platform:people`; where its rule differs from the clause, the rule of its README holds. EARS-12 (photos) is not part of it.

| EARS | Test type         | Indicative target                                                                                                                    | Required proof                                                                                                                                                                                    |
| ---- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Vitest e2e        | `apps/api/test/old-platform-migration/people-cli.spec.ts`, `people.e2e-spec.ts`                                                      | Missing file or column → exit non-zero, nothing written; `--dry-run` → report equals the real run's, zero rows, zero IdP writes, zero objects                                                     |
| 2    | unit + Vitest e2e | `apps/api/test/old-platform-migration/people-records.spec.ts`                                                                        | `bubble_id` join, e-mail fallback, `WebUser`-first per field, two `WebUser` rows on one Bubble user → one person, merge counted                                                                   |
| 3    | unit              | `apps/api/test/old-platform-migration/people-plan.spec.ts`                                                                           | Case and whitespace variants → one key; latest `Modified Date` first; the others fill only empty fields; merges counted                                                                           |
| 4    | unit              | `apps/api/test/old-platform-migration/people-plan.spec.ts`                                                                           | No e-mail and invalid e-mail → skipped with their reasons; no write                                                                                                                               |
| 5    | Vitest e2e        | `apps/api/test/old-platform-migration/people-write.e2e-spec.ts`                                                                      | New key → IdP user with no credential and no phone, `users` row unverified `doctor_guest`, provenance row in one transaction, zero `consent_records`                                              |
| 6    | Vitest e2e        | `apps/api/test/old-platform-migration/people-write.e2e-spec.ts`                                                                      | Pre-seeded 021 and 044 accounts: every non-empty column, role, verification and consent rows byte-identical; empty fields filled; counted correctly                                               |
| 7    | unit + Vitest e2e | `apps/api/src/old-platform-migration/people/consent-source.spec.ts`; `apps/api/test/old-platform-migration/people-write.e2e-spec.ts` | 2023-08-13/14 Moscow boundary → `no-evidence`; others and `WebUser`-only → `form-checkbox`; old registration date stored; a re-run never changes it                                               |
| 8    | unit + Vitest e2e | `apps/api/test/old-platform-migration/people-changes.spec.ts`, `people-write.e2e-spec.ts`                                            | Every mapped field lands in its column; normalisation as 044 EARS-33; unparsable values not stored and counted                                                                                    |
| 9    | Vitest e2e        | `apps/api/test/old-platform-migration/people-changes.spec.ts`, `people-write.e2e-spec.ts`                                            | Title and crosswalk mapping; an existing active primary untouched; extras stored as `additional`; unmapped counted                                                                                |
| 10   | Vitest e2e        | `apps/api/test/old-platform-migration/people-changes.spec.ts`, `people-write.e2e-spec.ts`                                            | Primary phone stored as a primary `user_contacts` phone, also when shared or held by an existing account; `users.phone` and the IdP untouched; an unparsable number counted                       |
| 11   | Vitest e2e        | `apps/api/test/old-platform-migration/people-write.e2e-spec.ts`                                                                      | Additional contacts stored and de-duplicated; a code request on an additional e-mail that is someone else's primary opens neither account                                                         |
| 12   | Vitest e2e        | —                                                                                                                                    | Fetched image stored under the account; wrong type, oversize and failed fetch → no photo, counted; a re-run retries                                                                               |
| 13   | Vitest e2e        | `apps/api/test/old-platform-migration/people-write.e2e-spec.ts`                                                                      | Same exports twice → zero creates, all `unchanged`; changed `Modified Date` → only empty fields filled; a changed primary e-mail finds the account by its old-platform key; row counts never fall |
| 14   | unit + Vitest e2e | `apps/api/test/old-platform-migration/people-write.e2e-spec.ts`                                                                      | The reconciliation identity holds; a failing row is counted and the run continues; IdP outage → non-zero exit; captured stdout/stderr/logs hold no fixture personal value                         |
| 15   | Vitest e2e        | `apps/api/test/old-platform-migration/people-write.e2e-spec.ts`                                                                      | An imported account requests a code, submits it, is verified and gets a session; no consent check in the path                                                                                     |
| 16   | Vitest e2e        | `apps/api/test/room/presence-export-consent.e2e-spec.ts`                                                                             | A migrated account with beats is absent from the export until a `partner-data-sharing` row exists; non-migrated accounts unchanged                                                                |

## Dependencies and sequencing

- 043 depends on no unmerged feature: 003, 021, 044 and 006 run in production.
- #4356 (account notice and carried fields on screen) reads what 043 stores: the consent source, the old registration date, the profile columns and `user_contacts`.
- The first production run follows the merge of every child Issue; the cutover re-run follows the old platform's final exports (brief, recon §9).
