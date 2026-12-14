---
title: "043 — Design"
description: "Design companion to the 043 old-platform audience migration requirements: the operator CLI and its module placement, the run pipeline (read, join, key, plan, write, report), the field map from Bubble Users and Directual WebUser to DS Platform columns with the schema additions it needs (profile columns on users, user_contacts, old_platform_people, the additional specialty role), the reuse of the 044 passwordless account path, the fill-only-empty write, the consent-source rule, the idempotent re-run, the photo fetch, the counts-only report and its reconciliation, the sponsor presence export filter, and the personal-data handling of the run."
slug: 043-old-platform-audience-migration-design
status: Superseded
lang: en
---

> Requirements: [`043-requirements-en.md`](./043-requirements-en.md) · PRD: [`043-product.md`](./043-product.md) · Scenarios: [`043-scenarios.feature`](./043-scenarios.feature) · Source record: [`legacy-recon.md`](../../product/old-platform-migration/legacy-recon.md)

> **Superseded by the mapping register and the people-domain SQL transform** (owner's restatement of 2026-12-01; [brief](../../product/old-platform-migration/brief.md), raw landing [#4420](https://github.com/doctor-school/ds-platform/issues/4420), exports [#4421](https://github.com/doctor-school/ds-platform/issues/4421), [#1825](https://github.com/doctor-school/ds-platform/issues/1825)). The whole old platform lands raw in the production database and moves into the DS model through SQL transforms per domain, so this people-only importer is replaced, and its scope cuts are withdrawn: the first run plus a cutover re-run, skipping people with no e-mail (EARS-4), GetCourse-only people left out, and old-platform roles, partner teams and service fields not carried (EARS-5). **Stay in force (landed):** the `old_platform_people` row with its consent-source rule — `no-evidence` for a Bubble `Creation Date` on 2023-08-13/14 (Europe/Moscow) and for every account created from the 2024 intake (no registration form, so no checkbox is proven), `form-checkbox` for every other person (the evidence kinds that replace the shipped `no-evidence` / `form-checkbox`) — and the old registration date (EARS-7), its old ids and run times moving into the provenance crosswalk `migration_crosswalk` (ADR-0016 design §2.1, §2.20); and the exclusion of a migrated person without a `partner-data-sharing` consent from the sponsor presence export (EARS-16). The people-domain transform keeps both; the importer CLI landed for EARS-1…EARS-6 is removed, and its successor is `old-platform:people` (`apps/api/src/old-platform-migration/people/README.md`, [#4490](https://github.com/doctor-school/ds-platform/issues/4490)). What follows describes the replaced importer.

# 043 — Design

## 1. Placement

| Piece                  | Location                                                                                                         | Why                                                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Import module          | `apps/api/src/old-platform-import/` (`OldPlatformImportModule`, `OldPlatformImport` service)                     | A shared-API capability with no host projection (PRD «Capability owner»)                                                                   |
| Operator entry         | `apps/api/src/old-platform-import/old-platform-import.main.ts`, script `old-platform:import` in `@ds/api`        | Under `src/` so it compiles into the api image's `dist/` and runs on the API host — the 033 `import-partnership-records.main.ts` precedent |
| Account creation       | `AuthService.createPasswordlessAccount` (044 EARS-4/6)                                                           | Canon: the one passwordless path; 043 adds no second create                                                                                |
| Schema                 | `packages/db/src/schema/users.ts`, new `user-contacts.ts`, new `old-platform-people.ts`, `doctor-specialties.ts` | Drizzle SSOT (ADR-0003); profile attributes on `users` per ADR-0016 design §2.1                                                            |
| Report contract        | `packages/schemas/src/old-platform-import/report.schema.ts`                                                      | The stdout JSON is the operator's machine-readable contract                                                                                |
| Specialty crosswalk    | `apps/api/src/old-platform-import/specialty-crosswalk.ts`                                                        | Dictionary titles only — no personal data — so it is checked in                                                                            |
| Presence export filter | `apps/api/src/room/presence-derivation.service.ts`                                                               | 006 EARS-5's one derivation; the filter is one join, not a second export                                                                   |

```bash
# on the API host — a one-off api container with the export directory mounted read-only:
sudo docker compose run --rm --no-deps -v /srv/old-platform-export:/import:ro api \
  node dist/old-platform-import/old-platform-import.main.js --source /import [--dry-run]
# on a workstation, against the dev stand (synthetic fixtures only):
pnpm --filter @ds/api old-platform:import -- --source <dir> [--dry-run]
```

The operator removes the mounted export from the host after the run. The export directory never enters git, CI or a container image.

## 2. Run pipeline

```mermaid
sequenceDiagram
  autonumber
  participant Op as Operator
  participant CLI as old-platform:import
  participant Imp as OldPlatformImport
  participant Auth as AuthService (044 path)
  participant IdP as Identity provider
  participant DB as Postgres
  participant S3 as Object storage
  Op->>CLI: --source dir [--dry-run]
  CLI->>CLI: read + validate the exports (EARS-1); a refusal exits 1 before the app context opens
  CLI->>Imp: run(exports, dryRun)
  Imp->>Imp: join (EARS-2), key + merge (EARS-3), skip (EARS-4)
  Imp->>DB: read old_platform_people, users (email), specialties
  Imp->>Imp: plan per person: create / fill / unchanged (EARS-5, 6, 13)
  alt dry-run
    Imp-->>CLI: report (would-be counts)
  else real run
    loop each planned person (bounded concurrency)
      alt create
        Imp->>Auth: createPasswordlessAccount(input, tx => writeProfile + provenance)
        Auth->>IdP: createUser(credential none, no phone)
        Auth->>DB: users insert + callback in one audited tx
      else fill
        Imp->>Auth: createPasswordlessAccount → alreadyExisted path, callback fills empty fields
      end
      opt photo planned (EARS-12)
        Imp->>S3: put image; DB: users.avatar_key if still empty
      end
    end
    Imp-->>CLI: report (EARS-14)
  end
  CLI-->>Op: one JSON line, counts only
```

- **Both create and fill go through `createPasswordlessAccount`.** Its IdP-first lookup is the one «does this address have an account» answer (044 EARS-6): a found account runs the callback without touching the mirror's profile, and the callback is where 043 writes — only into empty columns. A person found by old-platform key (EARS-13) whose DS e-mail differs from the export is filled by `user_id` directly, without the IdP call.
- **Additive change to the canon path.** `PasswordlessAccountInput.surname` / `firstName` become optional: a person with no name reaches the IdP adapter's existing no-name profile (`zitadel.idp.ts`, the placeholder profile `register` already uses) and gets no display name. 044 always passes both, so 044 is unchanged.
- **The callback is the only writer.** It runs inside the audited transaction the path opens, so a person's `users` fields, `user_contacts`, `doctor_specialties` and `old_platform_people` row commit or fail together.
- **The `Registered` audit row** the path writes for a created account carries an empty consent list — truthful: the import recorded no consent.
- **Concurrency.** Persons are processed with a small fixed concurrency so the IdP is not flooded; an IdP `503` or a database fault stops the run (EARS-14). Because every write is idempotent (EARS-13), the operator simply re-runs.
- **Dry-run** classifies existing accounts by the `users` mirror e-mail (no IdP call); its `created` count is therefore the production overlap check the recon asks for (recon §7) and may differ from the real run only by IdP↔mirror divergence.

## 3. Join, key and merge

1. Read Bubble `Users` (B) and `WebUser` (W). Normalise the key: `trim(lower(email))`.
2. W→B by `W.bubble_id = B.unique id`. Two W rows on one B: the later `Modified Date` is primary, the other fills empties (merge counted).
3. Unjoined W → B by key. Still unjoined W → its own person.
4. Per joined person, per field: W value if non-empty, else B (EARS-2).
5. Per person, before any grouping: no key → skipped `no-email`; a key failing the 003 e-mail schema → `invalid-email` (EARS-4). A skipped person never folds and counts as one skip. A phone never stands in for a missing e-mail: sign-in is by the primary e-mail only. Expected from the recon: 38 `no-email` (the `WebUser`-only rows without an e-mail; every Bubble user has one) and 4 key groups of 2 (8 people). A skipped person is kept only in the old platform's pre-shutdown snapshot.
6. Group the remaining persons by key; a group of n folds into one, latest `Modified Date` first (EARS-3); n − 1 merges counted. The losing rows' primary e-mails, when they differ in spelling only, are not contacts (same key); a joined W/B pair whose two primary e-mails differ stores the losing one as a `user_contacts` e-mail (EARS-11).

`Modified Date` of a folded person is the maximum over its rows; it is what EARS-13 compares on the next run.

`Modified Date` is `@dateChanged` in `WebUser` (Directual writes `EEE MMM dd HH:mm:ss UTC yyyy`) and `Modified Date` in Bubble (`MMM d, yyyy h:mm am|pm`, read as UTC); a value outside its format orders after every dated row. When step 3 finds several Bubble users with the row's key, the row joins the most recently modified one; step 6 folds those users anyway. The shared fields the per-field rule runs over are the `WebUser` / Bubble pairs of §4, held in code next to the join (`JOINED_FIELDS`).

## 4. Field map and schema additions

Columns marked **new** are the schema additions of this spec. All new `users` columns are nullable, written only by the fill-only-empty rule, and are personal data under ADR-0009 (erasure clears them with the rest of the row's values).

| Old field (`WebUser` / Bubble)                                               | DS Platform column                                                                                                                          | Rule                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `email` / `email`                                                            | `users.email` (citext unique) + IdP e-mail                                                                                                  | the person key; `email_verified = false` on create                                                                                                                                                                                              |
| `lastName` / `firstName` / `middleName`                                      | **new** `users.surname`, `users.first_name`, `users.patronymic` (text)                                                                      | 044 EARS-33 normalisation                                                                                                                                                                                                                       |
| (derived)                                                                    | `users.display_name`                                                                                                                        | «Surname First», only when empty                                                                                                                                                                                                                |
| `phone`                                                                      | **new** table `user_contacts`, `kind = phone`, `is_primary = true`                                                                          | E.164 (EARS-10); never `users.phone`, never sent to the IdP                                                                                                                                                                                     |
| `birth_date` / `birthday`                                                    | `users.birth_date` (date, exists)                                                                                                           | a calendar date, else `unparsed`                                                                                                                                                                                                                |
| `gender`                                                                     | **new** `users.gender` (enum `user_gender`: `female`, `male`)                                                                               | the two old option values map; anything else `unparsed`                                                                                                                                                                                         |
| `city` / `city_text`                                                         | `users.settlement_id` → `settlements` (GAR, FIAS-coded; ADR-0016 design §2.15) + `users.settlement_source_text`                             | linked by FIAS code or a high-confidence match; else the link stays empty and the source string is shown read-only                                                                                                                              |
| `work_places`                                                                | `doctor_workplaces` rows (ADR-0016 design §2.1) → `med_organisations` (FRMO, §2.16), `source_text` kept                                     | one row per workplace, source `migration`; `med_organisation_id` only on a high-confidence match, else `unmatched` and read-only                                                                                                                |
| `positions`                                                                  | `doctor_workplaces.position`                                                                                                                | paired with workplaces in source order, the first workplace primary; a position beyond the workplace count, or with no workplace, is its own row with `med_organisation_id` and `source_text` empty, `unmatched`, read-only, never FRMO-matched |
| `associations`                                                               | `memberships` with the association-member role (ADR-0016 design §2.4) → `organisations` of the professional-association kind                | source `migration`; `organisation_id` only on a high-confidence match, else empty with `source_text`, read-only                                                                                                                                 |
| `telegram_link`, `instagram_link`, `youtube_link`, `website_link`            | **new** `users.social_links` (jsonb, `SocialLinksSchema`: `telegram`, `instagram`, `youtube`, `website`)                                    | each an `http(s)` URL, else `unparsed`; a key is filled only when absent                                                                                                                                                                        |
| `profilePhoto`                                                               | **new** `users.avatar_key` (text, object-storage key)                                                                                       | fetched image, `image/jpeg                                                                                                                                                                                                                      | png | webp`, ≤ 5 MB (EARS-12) |
| `specialties` / `specialty`                                                  | `doctor_specialties` → `specialties_minzdrav`; **new** enum value `doctor_specialty_role = additional`                                      | first mapped = `primary` only when none active; the rest `additional` (EARS-9)                                                                                                                                                                  |
| `add_emails`, `add_phones`, `additionalUserEmails`, `additionalUserPhones`   | **new** table `user_contacts`                                                                                                               | contact data only, `is_primary = false` (EARS-11)                                                                                                                                                                                               |
| `id` / `unique id`, `bubble_id`                                              | `migration_crosswalk` (ADR-0016 design §2.20): one row per `WebUser` row (`directual` / `webuser`) and per Bubble user (`bubble` / `users`) | match keys of the re-run, with each record's `Modified Date` / `@dateChanged`; never shown in the product                                                                                                                                       |
| `@dateCreated` / `Creation Date`                                             | **new** `old_platform_people.old_registered_at`                                                                                             | earliest of the person's rows; `users.created_at` is the import time                                                                                                                                                                            |
| (derived)                                                                    | **new** `old_platform_people.consent_source` (enum `old_platform_consent_source`)                                                           | EARS-7                                                                                                                                                                                                                                          |
| `role`, partner fields, `password`, service fields and flags, НМО and events | —                                                                                                                                           | not migrated (recon §3; В-4)                                                                                                                                                                                                                    |
| `regalia`, `speaker`                                                         | —                                                                                                                                           | expert-side, out of scope (REQ-106, ADR-0016 §3)                                                                                                                                                                                                |

The exact old option values of `gender` and the column formats of each export are read by the implementer from the exports' headers and the dictionaries, never from a person's row; the mapping table lives in code next to the reader with a unit test.

```mermaid
erDiagram
  users ||--o| old_platform_people : "migrated from"
  users ||--o{ migration_crosswalk : "traced to old records"
  users ||--o{ user_contacts : "contact data"
  users ||--o{ doctor_specialties : "primary / additional"
  users ||--o{ consent_records : "accepted later (#4356)"
  old_platform_people {
    uuid user_id PK "FK users, restrict"
    enum consent_source "form-checkbox | no-evidence"
    timestamptz old_registered_at
  }
  migration_crosswalk {
    uuid id PK
    enum source_system "bubble | directual | ..."
    text source_entity "users | webuser"
    text source_id "unique with system and entity"
    text target_table "users"
    uuid target_id "the account"
    timestamptz source_modified_at
    timestamptz first_run_at
    timestamptz last_run_at
  }
  user_contacts {
    uuid id PK
    uuid user_id "FK users, restrict"
    enum kind "email | phone"
    text value "email lower-cased; phone E.164"
    bool is_primary "the source's primary phone"
    enum source "old-platform"
    timestamptz created_at
  }
```

- `old_platform_people` — one row per migrated account. Append-or-update, never deleted; retained with `users` (no `record_status`: it is provenance of a row that itself is never deleted).
- `migration_crosswalk` — the account's old ids, one row per old-platform record of the person, so a merged person keeps every old id; written in the account transaction, idempotently by `(source_system, source_entity, source_id)`: a re-run fills an empty `source_modified_at`, keeps `first_run_at` and moves `last_run_at`. A record already traced to another row is never re-pointed: the person's transaction fails. `old_platform_people` holds no old id, source date or run time: the crosswalk is their only home.
- `user_contacts` — unique `(user_id, kind, value)`; no unique on `value` across accounts (an additional e-mail may be another person's primary — recon §7: 18 e-mails, 10 phones; one phone may be held by several people). Nothing in 003 or the IdP reads it. Every migrated phone, primary or additional, lives here and never in `users.phone`: `users.phone` is unique and a sign-in identifier, so a migrated number there could block a later real registrant of that number; held as contact data it collides with nothing.

## 5. Consent source (EARS-7)

- `no-evidence` ⇔ the person's Bubble `Creation Date` is in [2023-08-13 00:00, 2023-08-15 00:00) Europe/Moscow. The rule does not look at a `WebUser` link: `WebUser` rows of 2024 were copies made by the Directual intake scenarios (recon §4.2), not form registrations, so a link proves no checkbox. Expected count: at least the recon's 29,910 (which counted only unlinked Bubble users); the operator compares the dry-run's `no-evidence` count with it before the real run, and a gross mismatch (a wrong time zone) stops the run.
- `form-checkbox` — every other person, including the 225 `WebUser`-only rows less the 38 skipped.
- The source is written once and never changed by a later run. An existing DS account matched by e-mail still gets its row and source: the #4356 notice reads the consent source together with the account's own `consent_records`, so an account that already accepted a purpose is not asked again.
- No `consent_records` row is written: there is no per-person consent to record (recon §6), and an invented row would be false legal evidence.

## 6. Re-run (EARS-13)

Lookup order per person: `migration_crosswalk` by the `WebUser` ids, then by the Bubble user id, then the key via the 044 path. Then (`source_modified_at` is the record's crosswalk row):

| Situation                                               | Action                                 | Count                |
| ------------------------------------------------------- | -------------------------------------- | -------------------- |
| no account                                              | create                                 | `created`            |
| found, source `Modified Date` ≤ `source_modified_at`    | nothing                                | `unchanged`          |
| found, later `Modified Date`, ≥ 1 empty field filled    | fill, bump `source_modified_at`        | `updated`            |
| found, later `Modified Date`, nothing empty to fill     | bump `source_modified_at`              | `unchanged`          |
| found, earlier photo fetch failed and photo still empty | retry the fetch regardless of the date | `updated` on success |

The photo is fetched from the old platform's URL during the run, not taken from the snapshot. At the cutover re-run some URLs may no longer answer: such a photo is skipped and counted as `photo-unavailable`, and the run continues (EARS-12).

A person whose old-platform e-mail changed between runs is found by the old id and keeps the DS e-mail (В-3). No run deletes, retires or deactivates anything.

## 7. Report (EARS-14)

One JSON object on stdout, validated by `OldPlatformImportReportSchema`:

```json
{
  "dryRun": false,
  "read": {
    "bubbleUsers": 0,
    "webUsers": 0,
    "additionalEmails": 0,
    "additionalPhones": 0,
    "bubbleSpecialties": 0,
    "directualSpecialities": 0
  },
  "joined": { "byBubbleId": 0, "byEmail": 0, "webUserOnly": 0 },
  "union": 0,
  "merged": { "webUserRows": 0, "byKey": 0 },
  "skipped": { "no-email": 0, "invalid-email": 0, "write-failed": 0 },
  "created": 0,
  "updated": 0,
  "unchanged": 0,
  "consentSource": { "form-checkbox": 0, "no-evidence": 0 },
  "fields": { "<field>": { "stored": 0, "unparsed": 0 } },
  "phone": { "stored": 0, "phone-unparsed": 0 },
  "specialty": { "primary": 0, "additional": 0, "specialty-unmapped": 0 },
  "photo": { "stored": 0, "photo-unavailable": 0 },
  "contacts": { "email": 0, "phone": 0 },
  "aborted": null
}
```

Identity checked by the run itself before printing: `union = bubbleUsers + webUserOnly` and `union = created + updated + unchanged + merged.byKey + Σ skipped`; `merged.webUserRows` counts the second `WebUser` rows folded into one Bubble user (EARS-2), which are not people of the union. `aborted` names the reason code of a stopped run (`idp-unavailable`, `db-unavailable`). Errors are logged as reason codes and counts; a caught exception's message is never printed (driver messages can echo a value).

## 8. Sponsor presence export (EARS-16)

The 006 derivation (`PresenceRepository.deriveEventMinutes`) groups an event's `presence_beats` per account; 043 adds `LEFT JOIN old_platform_people` and an `EXISTS` on `consent_records(purpose = 'partner-data-sharing')`, dropping a migrated account with no such row. Accounts without an `old_platform_people` row are unchanged. EARS-16 covers migrated people only; the same gap for the 044 congress accounts, created outside registration without a `partner-data-sharing` consent, is out of scope here and tracked in #4375.

## 9. Personal data in the run

- Inputs: files on the operator's mounted path only. Fixtures in the repo are synthetic.
- Outputs: the report (counts), audit rows already defined by 044, the database and object storage.
- No `console`/logger call in the module receives a row, a person or an id; a lint-level unit test feeds a fixture with marker values and asserts none appears in captured stdout, stderr or logs.
