---
title: "Old-platform migration epic — product brief"
description: "Thin product brief for the full consolidation of the old Doctor.School platform into the one DS Platform database: every field, table, column and row of every source (Bubble, Directual, Supabase, GetCourse, the past-congress base, files and services), as soon as possible; the pipeline (raw landing, exports, mapping register, SQL transforms per domain, rehearsals, a final run at the old platform's shutdown); the decomposition by domain; success as every source row accounted for. Source layer for the per-domain work items and any feature PRDs they need (ADR-0014)."
slug: old-platform-migration-brief
milestone: https://github.com/doctor-school/ds-platform/milestone/32
parent_issue: https://github.com/doctor-school/ds-platform/issues/1825
status: Draft
features:
  - 043-old-platform-audience-migration
lang: en
---

> **EN (this)** · **RU:** [`brief-ru.md`](./brief-ru.md)

> **Goal (owner, 2026-12-01).** The whole old Doctor.School platform moves into the one DS Platform database: «мы не должны потерять со старой платформы ни одного поля, ни одной таблицы, ни одной колонки, ни одной строки. Вообще ни одной, даже если это логи». Every source, nothing left outside: «никаких get-курсов, никаких супабейсов, никаких дирекшулов, никаких паблов. Все в одном месте, в одной базе». Timing: «Мы должны перенести это как можно скорее. Если мы перенесем это завтра, будет прекрасно. Мы не будем ждать конца января… Конец января уже должны быть рабочие эфиры на платформе». Mechanism: raw 1:1 schemas and plain SQL — «создать… временную схему, которая будет просто 1 к 1 повторять эти базы и все, и загрузить туда, а дальше все работать путем… SQL-запросов простейших» (2026-12-01); the order, 2026-12-02: «Почему мы не можем просто в Stage базу добавить нужные схемы, а потом применить миграцию на продовую базу?» — everything is built and proven on the stage database first, and the production database receives the result at the end.

---

## Problem

- The old platform lives in several systems — Bubble (system of record), Directual (a mirror plus mail, presence aggregation and Telegram), a Supabase presence log, a GetCourse school, the previous congress operator's base — and files and services around them. While any of it stays outside DS Platform, its data can be lost at switch-off and nothing on DS Platform can use it.
- About 40k people know Doctor.School only from the old platform. They must sign in to DS Platform without registering: «они должны зайти без всяких этих препятствий» (owner, В-7).
- The broadcasts, their history, partners, directions, speakers, participants, moderators, images, content and news are all old-platform data DS Platform has to carry (owner, 2026-12-01).
- The DS Platform production database is nearly empty — about 15 accounts, mostly internal testers (owner, 2026-12-01) — so the migration needs no rules for merging into a populated base.

## Jobs-to-be-done

- **Owner:** have every row of the old platform in one database as soon as possible, provably complete, and switch the old platform off.
- **Doctor from the old platform:** open DS Platform, type the e-mail I used there, enter the code and land in my account with my old-platform data — no form, no password.
- **Platform (partners):** never pass a person's data to a partner without that person's partner data-sharing consent.

## Sources

Counts and gaps: [`legacy-recon.md`](./legacy-recon.md) §1 and the inventory on #4421.

| Source                      | What it holds                                                                                                                                   | State (2026-12-01)                                                   |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Bubble `dctrschl`, Live     | 81 types, 63 non-empty, about 260k rows — people, broadcasts, registrations, НМО codes, speakers, partners, projects, chat, polls, orders, logs | 26 types exported; the other non-empty types are ordered under #4421 |
| Directual `doctorschoolnew` | 127 structures, 104 non-empty, about 1.17M rows — mirror of Bubble plus mail, presence aggregation, Telegram and cron sync logs                 | 39 structures exported; the rest under #4421                         |
| Supabase                    | `views_logs`: 60-second presence pings, 2024-02-06 … 2025-12-30                                                                                 | the owner's dump of 2026-01-06 is the entire database                |
| GetCourse school            | OrthoBioSchool lessons, its users, progress, consents for part of the base, orders                                                              | not inventoried yet (#4421)                                          |
| `congress-ph.ru`            | the previous operator's congress registrations (REQ-86, REQ-105)                                                                                | no export located yet (#4421)                                        |
| Files                       | photos, QR files, programme PDFs, logos on the Bubble CDN                                                                                       | not downloaded yet (#4421)                                           |
| Services                    | mail senders, Telegram bot, payment cabinet, analytics, landing pages, older hosts                                                              | per service under #4421                                              |
| «База общая папка» archive  | 972 files of 2026-12-08: unstructured spreadsheets and documents, the contact bases of agencies, partners and mailings among them               | being classified, then landed raw                                    |
| GetCourse export            | the school's lessons, users and progress, a structured export                                                                                   | expected                                                             |

## Pipeline

1. **Raw landing (#4420).** Each source table lands 1:1 in its own raw schema in the stage database — every column as text, or one `jsonb` document per row for API sources, nothing cast or dropped. Raw is permanent: a row no feature uses yet stays queryable there.
2. **Exports (#4421).** Every non-empty table of every source, logs included, exported and loaded into raw, with the source row count captured at export.
3. **Mapping register (#4449).** One row per source column: an existing DS Platform entity, a DS model change with its product reason, or parked in raw until its feature exists. The left side is generated from the raw schemas, so an unlisted column fails a check. Mechanism: `tools/old-platform/mapping/` (inventory, one register file per raw table, the CI check).
4. **Cleansing, normalisation and deduplication** — a mandatory step between raw and the DS model. Raw never changes; every correction is made in the transform and leaves a trace: source value, rule, result. Three levels: values (whitespace, case, ё/е, Latin look-alikes, quotes and dashes, e-mail, phone to E.164, full-name parsing, dates, service junk — before any comparison); reference values (workplaces, cities, positions, specialties, associations — a normalised key, grouping, merge candidates with a confidence score, and the match to a DS reference book through the value crosswalk «source → key → reference row, method, confidence, who reviewed»); people (exact keys — old ids and the normalised e-mail; probable matches with a threshold per rule; a shared phone or a bare full name never merges people automatically; a merge log that can be undone). **Reference-field rule:** in the DS model the field is a link to a reference book (Ministry of Health, GAR with the FIAS code, FRMO, the editorial association list) with the source string kept beside it; the link is set automatically only at high confidence and disputed values go to a review queue; an unmatched value is shown read-only while matching and cleansing run; there is no free input. Each run prints a cleansing report: values changed per rule, groups merged, items queued, items rejected and why.
5. **SQL transforms per domain.** `INSERT … SELECT` from raw into the DS model, joined through the provenance crosswalk — one table for every entity, (source system, source entity, old id) → DS row, kept for audit (ADR-0016 design §2.20). Code runs only where an external side effect is unavoidable: identity-provider users and file copies to object storage.
6. **Rehearsals.** The whole run — extract, load raw, transform, reconcile — is one re-runnable script; each rehearsal rebuilds the migration schemas and prints the reconciliation report. Rehearsals run on the stage database.
7. **Final run** at the old platform's shutdown: a final full extract and the same script, applied to the production database on the owner's release word; then the old platform is switched off.

## Decomposition by domain

The DS home below is the target model of ADR-0016 design (`adr/0016-core-domain-model-design-en.md`); the mapping register decides each column.

| Domain                      | Old sources                                                                                                                                                                              | DS home                                                                                                                                                                                                                                                                                         |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| People and identity         | Bubble `Users`, additional e-mails and phones, `links`, `roles`; Directual `WebUser`, the 2024 intake (`all_users`, `new_users`, `loose_users`); GetCourse users; the past-congress base | identity-provider users, `users` (full name in three fields, `settlement_id` with its source string), `user_contacts`, `old_platform_people`, `doctor_specialties`, `doctor_workplaces`, professional-association memberships, role grants                                                      |
| Reference books             | cities, positions, specialties, workplaces, associations, partner types, option sets                                                                                                     | settlements → `settlements` (GAR, FIAS code); workplaces → `med_organisations` (FRMO); specialties → `specialties_minzdrav`; associations → `organisations` of the professional-association kind; positions → a field of the workplace; partnership levels → `partnership_levels`; `directions` |
| Broadcasts and programmes   | `events` / `event`, `projects`, programme items, blocks, time blocks, streams, programme files, event specialties                                                                        | `events`, `projects`, `event_projects`, `event_organisations` with the partnership level, `event_specialties`, the programme (day → section → talk), `event_programme_files`, `stream_config`, `event_recordings`, `event_directions`                                                           |
| Participation and presence  | `user-events` / `userevent`, Supabase `views_logs`, Directual `logs_translation`, stream widgets and answers, chat, questions to the lecturer                                            | `registrations` + `participation_outcomes` (the old status and minutes with basis «migrated»); Supabase pings — raw only, never into `presence_beats`, nothing recomputed after the fact; chat, lecturer questions, widgets and answers — raw until the live-interaction decision (#4577)       |
| Speakers and moderators     | `speakers`, `event_people`, supplier contacts, ratings                                                                                                                                   | `experts` (reconciled with existing experts and merged through the merge log), `event_experts`, `project_experts`; the speaker ↔ account link written as confirmed into `experts.user_id`; new contacts from the cards → `user_contacts`                                                        |
| Partners                    | `partners`, `partners_projects`, partner-team fields on people                                                                                                                           | `organisations`, `project_organisations` and `event_organisations` with the partnership level, memberships                                                                                                                                                                                      |
| НМО codes, coins, referrals | `nmoPointsTrasactions` / `nmopointstrasaction`, `old_nmo`, `dsCoinsTransactions`, `refCodes`                                                                                             | НМО codes — deferred by the owner, parked in raw until their model; coins — raw (no «DS coins»: not carried into the 025 points); referrals — the register decides                                                                                                                              |
| Orders and payments         | `orders`, payment notifications                                                                                                                                                          | the register decides                                                                                                                                                                                                                                                                            |
| Content and news            | `news`, `pages`, patient cases, templates; GetCourse lessons and progress (REQ-52, OWD-7)                                                                                                | learning path (023/024), materials                                                                                                                                                                                                                                                              |
| Communications and logs     | outgoing mail, mail and delivery logs, Telegram, support and feedback, session and login logs, cron sync and system logs                                                                 | the register decides; parked in raw at the least                                                                                                                                                                                                                                                |
| Files                       | Bubble CDN files behind image and file columns                                                                                                                                           | object storage                                                                                                                                                                                                                                                                                  |

**Outside the epic, tracked elsewhere:** the account consent notice and showing and editing the carried profile fields, with the profile moving to picking the city, region and workplace from the reference books (В-5, В-7, В-10; #4356); the 044 congress questionnaire moving to picking the city, region and workplace from the reference books (#4593) — both are separate UI tasks outside the migration track; the `doctor.school` root cutover (#4293); the load-test campaign (#873).

## Owner decisions that stand

- **Who moves:** «Все ~40 тыс.» — the 2023 bulk load included (2026-11-30); its import is on the owner's risk (В-10 «б»). The 2024 intake people the old platform lost unintentionally become accounts too: «Так как они попали в таблицу loose_users, то это пользователи у которых были потеряны (не намеренно) данные. Заводим их тоже» (2026-12-03).
- **Profile:** «Перенести всё» (В-5).
- **Consents:** no blocking step at sign-in or before content; a notice in the personal account (В-7). Each person's consent source is recorded; no partner data transfer before the partner data-sharing consent.
- **History:** shown later, with the lessons of 023/024 (В-4) — a display order, not a migration cut.
- **Data model (design review with the owner, 2026-12-08, #4544):** a reference field is a link to a reference book plus the source string, with no free input; a workplace is a link to an FRMO medical organisation; a settlement comes from the FIAS-coded GAR reference book with type-ahead search, DaData only for a venue address; professional associations are organisations of the professional-association kind and a doctor's membership is a link with a role; DS communities are not seeded from old data; speaker links migrate as confirmed; an old broadcast's participation outcome is its status and minutes. The НМО model is deferred: НМО codes migrate later. The external contact bases of the «База общая папка» archive stay in the raw layer only and create no accounts or profiles; if inviting those people is decided later, the invited ones are raised into accounts with source «external base».
- **Order of work:** OrthoBioSchool lessons and learning progress after the school (023) and the learning module (024) (grooming decision 11, 2026-09-03) — order, not scope.

## Success metrics

- Every source table: rows in raw = rows counted at export.
- Every raw table: rows mapped + rows parked = rows in raw; every raw column has a register row.
- Every old-platform person with a primary e-mail signs in on the doctor storefront with the e-mail code — no registration form; a 2024 intake person identified by a phone only signs in with the SMS code once the phone-only account path exists (#4510).
- Zero partner transfers of a person who has not accepted the partner data-sharing consent.

## Prior art — source system

The mined record is [`legacy-recon.md`](./legacy-recon.md) (#4316 inventory, 2026-11-27 exports). In short: Bubble `Users` (39,933 rows) and Directual `WebUser` (10,303) join by `WebUser.bubble_id`, then by e-mail, into 40,158 people; ~29.9k of them are one bulk load of 2023-08-13/14. Every person but 38 carries a primary e-mail; phones recur across people (2,644 shared numbers); additional e-mails often equal another person's primary. The 2024 intake adds about 33.3k accounts — 8,582 by e-mail (`all_users`, `new_users`, 12 intake payloads) plus 6 more from `loose_users`, and 24,752 by a mobile number only (`loose_users`); 2,889 `loose_users` rows merge into people already known. Consents live nowhere as rows: the registration checkbox is the evidence for form registrants. The personal-data operator is the same on both platforms. The recon is a reference for what exists, not a target schema.

---

_This brief is the epic layer of ADR-0014's two-tier product spec: it decomposes, and any co-located `NNN-product.md` PRD a domain needs carries the user stories._
