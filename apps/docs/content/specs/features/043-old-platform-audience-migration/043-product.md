---
title: "Feature 043 — Old-platform audience migration (PRD)"
description: "Product requirements for the data migration of the old Doctor.School platform's people to DS Platform: a first import and a cutover re-run of the same import over the union of Bubble Users and Directual WebUser (about 40,158 people), every profile field stored, additional e-mails and phones as contact data only, each person's consent source recorded, no partner data transfer before the partner consent, and sign-in without registration through the existing e-mail code on the primary e-mail. Backend-only: the account consent notice and the carried profile fields on screen are #4356. Source of the 043 EARS triplet (ADR-0014)."
slug: old-platform-migration-043-audience-migration-product
epic: ../../product/old-platform-migration/brief.md
parent_issue: https://github.com/doctor-school/ds-platform/issues/1825
status: Superseded
surface: backend-only
storefronts: none
storefronts_reason: "A data migration with no screen of its own: migrated people sign in through the existing 003 e-mail code screens, and the account screens that show the consent notice and the carried profile fields are tracked in #4356."
lang: en
---

> **EN (this)** · **RU:** [`043-product-ru.md`](./043-product-ru.md)

> **Superseded by the mapping register and the people-domain SQL transform** (owner's restatement of 2026-12-01; [brief](../../product/old-platform-migration/brief.md), raw landing [#4420](https://github.com/doctor-school/ds-platform/issues/4420), exports [#4421](https://github.com/doctor-school/ds-platform/issues/4421), [#1825](https://github.com/doctor-school/ds-platform/issues/1825)). The whole old platform lands raw in the production database and moves into the DS model through SQL transforms per domain, so this people-only importer is replaced, and its scope cuts are withdrawn: the first run plus a cutover re-run, skipping people with no e-mail (EARS-4), GetCourse-only people left out, and old-platform roles, partner teams and service fields not carried (EARS-5). **Stay in force (landed):** the `old_platform_people` row with its consent-source rule — `no-evidence` for a Bubble `Creation Date` on 2023-08-13/14 (Europe/Moscow) and for every account created from the 2024 intake (no registration form, so no checkbox is proven), `form-checkbox` for every other person (the evidence kinds that replace the shipped `no-evidence` / `form-checkbox`) — and the old registration date (EARS-7), its old ids and run times moving into the provenance crosswalk `migration_crosswalk` (ADR-0016 design §2.1, §2.20); and the exclusion of a migrated person without a `partner-data-sharing` consent from the sponsor presence export (EARS-16). The people-domain transform keeps both; the importer CLI landed for EARS-1…EARS-6 is removed, and its successor is `old-platform:people` (`apps/api/src/old-platform-migration/people/README.md`, [#4490](https://github.com/doctor-school/ds-platform/issues/4490)). What follows describes the replaced importer.

> Epic: [Old-platform migration — product brief](../../product/old-platform-migration/brief.md) · Source record: [`legacy-recon.md`](../../product/old-platform-migration/legacy-recon.md) (questions В-1…В-10, §8) · Decisions: #1825. This PRD condenses the recon; field-level facts and counts stay there.

## Feature summary

043 is a **data migration**, not a product screen. The owner's goal: people of the old Doctor.School platform sign in to DS Platform **without registering**; the owner runs the data migration. Who moves is the owner's decision «Все ~40 тыс.»: the union of Bubble `Users` and Directual `WebUser`, about **40,158 people**, joined by `WebUser.bubble_id`, then by e-mail — the ~29.9k contacts of the 2023-08-13/14 bulk load included. GetCourse-only people are not moved (В-9).

**Two runs of one import, not a synchronisation** (В-2, ADR-0016 §9). A first import now and a re-run of the same import at cutover, which takes only new and changed accounts. Registration on the old platform stays open in between; nothing is asked of the previous team.

**The DS Platform account wins** (В-3). A person whose primary e-mail already has an account here (a congress registrant, a tester, a 021 registrant) keeps it; old-platform data fills only the fields that are empty. Inside the old platform the fuller `WebUser` profile comes first and Bubble fills its gaps.

**Sign-in is the one that exists.** A migrated person signs in with the e-mail code of feature 003, by their **primary e-mail only**. The account has no password (passwords never migrate) and an unconfirmed address; the first accepted code confirms the address and opens the session (003 EARS-34/41). 043 adds no screen to sign-in. Additional e-mails and phones are stored as contact data and are **never sign-in identifiers**: 18 additional e-mails are another person's primary e-mail. There is no sign-in by phone in January.

**Every profile field is stored** (В-5 «Перенести всё», В-4 «Сначала профиль»): name, primary e-mail, phone, birth date, specialty, and the fields the platform does not have yet — city, workplaces, position, gender, associations, photo, social links — plus the additional contacts. Every phone, the primary one included, is stored as contact data only, never as a sign-in identifier (В-6); a number shared by several people is kept for each of them. A person without an e-mail is not imported and stays in the pre-shutdown snapshot. Showing and editing the fields in the account is #4356. History (broadcasts, attendance, НМО codes) is not migrated; it is kept in the pre-shutdown snapshot (brief).

**Consents: a recorded source, never a gate** (В-7, В-10). There is no consent step at sign-in or in front of content — owner, verbatim: «это точно не жесткая блокировка входа… они должны зайти без всяких этих препятствий». Each migrated person carries their **consent source** — form registrant or 2023 bulk load:

- form registrants gave the personal-data processing consent through the required registration checkbox; the operator is the same on both platforms, ООО «Ивекскон» (В-1); none of them gave the medical-worker declaration or the partner data-sharing consent, which the old platform never obtained;
- the 2023 bulk load never went through the registration form and gave no consent at all; the owner chose to import them on the owner's risk (В-10, option «б», verbatim «б»).

**No partner receives a person's data before that person accepts the partner data-sharing consent**: there is no basis without it, and the old policy promised the opposite. The account notice that lists a person's missing consents and lets them accept them is #4356; 043 stores the consent source that notice reads.

**This replaces REQ-105's original sign-in rule.** The owner's REQ-105 text ([`two-site-ia/requirements-ru.md:153`](../../product/two-site-ia/requirements-ru.md)) says «При первом входе на новой платформе врач доставляет недостающие галочки… не вошедшие лежат неактивными и партнёрам не показываются». That rule is replaced by the owner's В-7 decision: nothing is asked at first sign-in; the missing consents are collected later in the account (#4356); and what keeps a person's data from partners is the missing partner consent, not a missing sign-in.

## User stories

- **US-1** — As a **doctor from the old platform**, I open the doctor storefront, type the e-mail I used on the old platform, enter the code I receive, and land in my account — no registration form, no password.
- **US-2** — _Retired → #4356._ Seeing the carried profile in the account is an account screen; storing the fields is US-12. Id kept to preserve numbering.
- **US-3** — As a **doctor from the old platform**, only my primary e-mail signs me in; an additional e-mail or phone of mine never opens an account, mine or anyone else's.
- **US-4** — As a **doctor who already had a DS Platform account** under the same e-mail, I keep my account as it is; the old platform fills only what I had left empty, and I never get a second account.
- **US-5** — As a **doctor from the old platform**, I sign in and use content without any consent step in my way.
- **US-6** — _Retired → #4356._ The account notice listing the missing consents, and accepting them there, is an account screen. Id kept to preserve numbering.
- **US-7** — _Retired → #4356._ The notice's extra personal-data processing consent for the 2023 bulk load belongs to that screen; recording the consent source it reads is US-13. Id kept to preserve numbering.
- **US-8** — As a **doctor from the old platform**, my data reaches no partner until I accept the partner data-sharing consent.
- **US-9** — As the **owner running the migration**, I run the import now and run the same import again at cutover; the re-run takes only the people who are new or changed on the old platform since the first run, and creates nobody twice.
- **US-10** — As the **owner**, I know, in counts only, how many people each run created, filled, skipped and why — never a personal value.
- **US-11** — _Retired → #4356._ Counting acceptance of the notice's consents belongs with the notice. Id kept to preserve numbering.
- **US-12** — As the **owner running the migration**, every profile field a person has on the old platform is stored on their DS Platform account (В-5) — every phone and every additional e-mail as contact data only — so nothing they filled in is lost when the old platform is switched off.
- **US-13** — As the **platform team**, every migrated person carries their consent source — form registrant or 2023 bulk load — so each person's missing required consents are known without going back to the old platform.

## Flows

**Import runs (US-4, US-9, US-10, US-12, US-13):**

1. First run: the owner runs the import over the old-platform exports. People join across the two bases by `WebUser.bubble_id`, then by e-mail. Each migrated person is created as a credential-less account with an unconfirmed address and the default doctor role, marked as migrated from the old platform with their consent source, and with every profile field stored.
2. Cutover re-run: the same import over fresh exports takes only new and changed old-platform accounts. A person whose account already exists here — from the first run or otherwise — keeps their values; old data fills only empty fields.
3. Each run reports counts only.

**First sign-in of a migrated doctor (US-1, US-3, US-5):**

1. The doctor opens the doctor storefront and chooses to sign in — the existing 003 screens.
2. They type their primary e-mail from the old platform and request a code.
3. They enter the code; the address is confirmed and the session opens on the first accepted code. Nothing about consents stands between them and content.

**Branches:**

- **E-mail already on DS Platform (US-4)** — the existing account wins; old data fills only its empty fields; no second account, no message.
- **Additional e-mail equals someone's primary (US-3)** — it is stored as a contact on its own profile and never signs anyone in.
- **Shared phone** — a number found on several people, or already held by an account here, is still carried: every phone is stored as contact data in `user_contacts` and is never a sign-in identifier, so a shared number is not a conflict.
- **No primary e-mail** — 38 old-platform rows have neither an e-mail nor a phone; see open questions.

## Product acceptance criteria

Every criterion is verified on the stored data and the existing sign-in, without a new screen.

- Row counts reconcile: the people each run created, filled and skipped add up to the people in its input; the first run's input is the union of Bubble `Users` and Directual `WebUser` (about 40,158 people).
- Nobody is duplicated: after either run, one primary e-mail, compared regardless of letter case, belongs to at most one account, and re-running over the same exports creates no account.
- An account that already exists on DS Platform under the same primary e-mail is not overwritten by either run: every value it held before the run is unchanged after it, and old-platform data fills only its empty fields.
- Between the two old bases, the `WebUser` value is taken where it exists and Bubble fills the gaps.
- Every imported person with a primary e-mail can request a sign-in code on that e-mail through the existing 003 sign-in; the first accepted code confirms the address and opens the session — no registration form, no password.
- An additional e-mail or phone is stored as contact data only: requesting a code on it never resolves to an account. No migrated person signs in by phone in January.
- No password or password hash from the old platform reaches DS Platform.
- The fields of В-5 are stored for every migrated person whose source has them: name, primary e-mail, phone, birth date, specialty, city, workplaces, position, gender, associations, photo, social links and additional contacts. Every phone is stored as contact data only; sign-in is by the primary e-mail only.
- Every migrated person has the default doctor role; no staff or partner role is carried from the old platform.
- Every migrated person has the consent-source flag — form registrant or 2023 bulk load; no migrated person lacks it.
- Sign-in and content show no consent step to a migrated person.
- No data of a person who has not accepted the partner data-sharing consent is passed to any partner.
- The cutover re-run takes only people who are new or changed on the old platform since the first run.
- Each run reports, in counts only, how many people it created, filled and skipped, with the reason for each skip.
- Each run's report and every artifact of this feature carry counts only — no e-mail, phone, name or other personal value.

## Capability owner

043 is a backend capability with no host projection. The import is a new shared-API capability in `apps/api` that writes the existing account records; the EARS spec adds its row to [`capability-ownership.md`](../../product/two-site-ia/capability-ownership.md). Sign-in is the existing 003 core (`@ds/auth-flow`), unchanged. Consent purposes and `consent_records` are 021's; the partner-consent check reads them. 043 adds no host route, host-config field or `@ds/account` change — the account screens for the notice and the carried fields are #4356.

## Out of scope

- **The account consent notice** — listing the missing required consents, accepting them in the account, and counting acceptance per consent source (В-7, В-10) — #4356.
- **Showing and editing the carried profile fields** in the account (В-5) — #4356.
- **Old-platform history** — broadcasts, attendance, НМО codes and views (В-4); they come later with 023/024, from the pre-shutdown snapshot.
- **The pre-shutdown snapshot itself** — the owner's export operation (brief; recon §9), including downloading the profile photo files before switch-off.
- **Sign-in by phone or by an additional e-mail** (В-6, lead decision of 2026-11-30).
- **A synchronisation with the old platform** — two runs of one import only (В-2).
- **GetCourse-only people** (В-9) and the consultant-network CSV (В-8).
- **The past-congress registration base** (`congress-ph.ru`, REQ-86 historical part) — the brief tracks it separately.
- **Carrying old-platform roles, partner teams, DS coins, orders, ratings and other records unrelated to sign-in** (recon §3, §5).

## Open questions

1. **Telling people about the move** — owner: the Product Lead (owner's team message, point 6: the December–January transition period «предоставит возможность оповестить пользователей о переходе»). Whether DS Platform or the old platform tells them, and how, is not decided; 043 sends nothing.
2. **Case-equal primary e-mails** — four groups (8 people) share an address up to letter case, and one address holds one account. Which record the account takes is the EARS spec's rule (recon §7 proposes the most recently changed).
3. **The 38 rows with neither e-mail nor phone** — recon §7 proposes not migrating them; the EARS spec settles it.
4. **The account's creation date** — the migration date or the old-platform date (recon §3).
5. **Speaker ↔ account pairs** of the old platform as candidates for the REQ-106 account ↔ expert link (recon §5, a proposal) — not in 043 unless decided.
