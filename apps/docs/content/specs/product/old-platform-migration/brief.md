---
title: "Old-platform migration epic — product brief"
description: "Thin product brief for the migration of the old Doctor.School platform's people (Bubble + Directual + Supabase) to DS Platform: problem, jobs-to-be-done, cross-cutting information architecture, the feature decomposition (043, the backend data migration with sign-in without registration; the pre-shutdown history snapshot; the history on the platform; the past-congress base; the account notice and profile UI tracked outside the epic in #4356), success metrics and the condensed prior art. Source layer for the per-feature PRDs and their EARS triplets (ADR-0014)."
slug: old-platform-migration-brief
milestone: https://github.com/doctor-school/ds-platform/milestone/32
parent_issue: https://github.com/doctor-school/ds-platform/issues/1825
status: Draft
features:
  - 043-old-platform-audience-migration
lang: en
---

> **EN (this)** · **RU:** [`brief-ru.md`](./brief-ru.md)

> **Scope (owner, 2026-11-26).** People of the old Doctor.School platform sign in to DS Platform **without registering**; from late January 2027 broadcasts run only on DS Platform. The owner runs the data migration. Who moves (owner, 2026-11-30): «Все ~40 тыс.» — the union of Bubble `Users` and Directual `WebUser`, about 40,158 people. In January a person has a profile only; their history follows later (owner, В-4 «Сначала профиль»).

---

## Problem

- About 40k people know Doctor.School only from the old platform (Bubble + Directual + Supabase). From late January 2027 its broadcasts move here, and the old platform is switched off after that.
- Today none of them has an account here. A person who comes for a broadcast would have to register again — the friction the owner wants gone: «они должны зайти без всяких этих препятствий».
- The old platform keeps only part of the consents DS Platform needs. Form registrants gave the personal-data processing consent; nobody gave the medical-worker declaration or the partner data-sharing consent; the 2023 bulk load (~29.9k contacts) gave none at all.
- The old platform's history (broadcast registrations, attendance, НМО codes, the viewing log) is lost at switch-off unless it is captured first.

## Jobs-to-be-done

- **Doctor from the old platform:** open DS Platform, type the e-mail I used there, enter the code, and land in my account with my old-platform data carried over — no form, no password.
- **Owner (data migration):** run the import now and once more at cutover, with no person duplicated and no existing DS Platform account overwritten.
- **Platform (partners):** never pass a person's data to a partner without that person's partner data-sharing consent.

## Cross-cutting information architecture

- **One account, both storefronts** (REQ-95, OWD-1). A migrated person is an ordinary DS Platform account. They arrive on the doctor storefront — the old platform's audience is doctors (OWD-5) — and the same account works on the Academy through the shared sign-in.
- **Sign-in is the existing one.** The e-mail code of feature 003, on the credential-less account path congress accounts already use (044); the first accepted code confirms the address and opens the session. Nothing new stands at the door.
- **043 adds no screen.** It stores every profile field (В-5 «Перенести всё») and each person's consent source (В-10); nothing blocks sign-in or content (В-7). The account consent notice and showing and editing the carried profile fields are account screens tracked outside the epic in #4356.
- **History is not shown in January.** It is captured in a snapshot before switch-off and shown later, with the lessons of 023/024 (В-4).

## Feature decomposition

| #   | Feature                                                                                                | One-liner                                                                                                                                                                                                                                                                                      | Status                                                                                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 043 | [`old-platform-audience-migration`](../../features/043-old-platform-audience-migration/043-product.md) | Backend-only data migration: the people import (first run plus a cutover re-run of the same import), every profile field stored, each person's consent source, no partner data transfer before the partner consent, and sign-in without registration through the existing primary e-mail code. | **This PRD** — Draft, backend-only; next `author-ears-spec` (#1825).                                                                                                         |
| —   | Pre-shutdown history snapshot                                                                          | A full export of the old platform's history and the profile photo files before switch-off (recon §9), so nothing is lost.                                                                                                                                                                      | **Owner's operation, not a platform feature** (В-4). Most tables are exported already (recon §9); Directual `event` and a fresh Supabase dump are pending. Tracked on #1825. |
| —   | History on the platform                                                                                | Broadcast history and НМО codes shown to the doctor, from the snapshot.                                                                                                                                                                                                                        | **Deferred by the owner** (В-4 «Сначала профиль»): «История эфиров и коды НМО появятся позже, вместе с уроками (023/024)». No PRD until 023/024 ship. Tracked on #1825.      |
| —   | Past-congress registration base                                                                        | The historical congress registrations of the previous operator (`congress-ph.ru`, REQ-86 historical part).                                                                                                                                                                                     | **Not in this epic's January scope.** REQ-105 names it the second people source; no export has been received. Tracked on #1825; new congress registrations are 044.          |

**Outside the epic, tracked elsewhere:** the account consent notice and showing and editing the carried profile fields (В-5, В-7, В-10; #4356); the `doctor.school` root cutover (#4293); the load-test campaign (#873); OrthoBioSchool lessons from GetCourse (REQ-52, OWD-7 — content, not people; #4352); doctor documents, verification and the consent lifecycle (037, #1797).

## Success metrics

- By late January 2027 every migrated person with a primary e-mail can sign in on the doctor storefront with the e-mail code — no registration form — and has every profile field of the old platform stored.
- No existing DS Platform account is overwritten by the import; no person is created twice across the two runs.
- Zero partner transfers of a person who has not accepted the partner data-sharing consent.
- Zero sign-ins through an additional e-mail or phone.
- Every migrated person carries their consent source: form registrant or 2023 bulk load.

## Prior art — source system

The full mined record is [`legacy-recon.md`](./legacy-recon.md) (#4316 inventory, 2026-11-27 exports). In short: Bubble `Users` (39,933 rows) and Directual `WebUser` (10,303, the active audience with the fuller profile) join by `WebUser.bubble_id`, then by e-mail, into 40,158 people; ~29.9k of them are one bulk load of 2023-08-13/14, and only 537 of those were ever active. Every person but 38 carries a primary e-mail; phones recur across people (2,644 shared numbers); additional e-mails often equal another person's primary. Consents live nowhere as rows: the registration checkbox is the evidence for form registrants. The personal-data operator is the same on both platforms. The recon is a reference for what exists, not a target schema — the 043 model is designed fresh on ADR-0016.

---

_This brief is the epic layer of ADR-0014's two-tier product spec: it decomposes, the co-located `NNN-product.md` PRDs carry the user stories, and the EARS triplets are authored from those PRDs — never the other way around._
