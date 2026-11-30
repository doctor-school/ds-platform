---
title: "Feature 043 — Old-platform audience migration (PRD)"
description: "Product requirements for moving the people of the old Doctor.School platform to DS Platform: a first import and a cutover re-run of the same import over the union of Bubble Users and Directual WebUser (about 40,158 people), sign-in without registration by the primary e-mail code, the carried profile, and a non-blocking notice in the personal account listing the missing required consents, with no partner data transfer before the partner consent. Source of the 043 EARS triplet (ADR-0014)."
slug: old-platform-migration-043-audience-migration-product
epic: ../../product/old-platform-migration/brief.md
parent_issue: https://github.com/doctor-school/ds-platform/issues/1825
status: Draft
surface: user-facing
storefronts: both
lang: en
---

> **EN (this)** · **RU:** [`043-product-ru.md`](./043-product-ru.md)

> Epic: [Old-platform migration — product brief](../../product/old-platform-migration/brief.md) · Source record: [`legacy-recon.md`](../../product/old-platform-migration/legacy-recon.md) (questions В-1…В-10, §8) · Decisions: #1825. This PRD condenses the recon; field-level facts and counts stay there.

## Feature summary

The owner's goal: people of the old Doctor.School platform sign in to DS Platform **without registering** by late January 2027; the owner runs the data migration. Who moves is the owner's decision «Все ~40 тыс.»: the union of Bubble `Users` and Directual `WebUser`, about **40,158 people**, joined by `WebUser.bubble_id`, then by e-mail — the ~29.9k contacts of the 2023-08-13/14 bulk load included. GetCourse-only people are not moved (В-9).

**Two runs of one import, not a synchronisation** (В-2, ADR-0016 §9). A first import now and a re-run of the same import at cutover, which takes only new and changed accounts. Registration on the old platform stays open in between; nothing is asked of the previous team.

**The DS Platform account wins** (В-3). A person whose primary e-mail already has an account here (a congress registrant, a tester, a 021 registrant) keeps it; old-platform data fills only the fields that are empty. Inside the old platform the fuller `WebUser` profile comes first and Bubble fills its gaps.

**Sign-in is the one that exists.** A migrated person signs in with the e-mail code of feature 003, by their **primary e-mail only**. The account has no password (passwords never migrate) and an unconfirmed address; the first accepted code confirms the address and opens the session (003 EARS-34/41). Additional e-mails and phones move into the profile as contact data and are **never sign-in identifiers**: 18 additional e-mails are another person's primary e-mail. There is no sign-in by phone in January.

**The whole profile moves** (В-5 «Перенести всё», В-4 «Сначала профиль»). In January a person has a profile only: name, primary e-mail, phone, birth date, specialty, and the fields the platform does not have yet — city, workplaces, position, gender, associations, photo, social links — plus the additional contacts. A phone moves unconfirmed, and only when it is unique in the export and not yet taken here (В-6); about 6.1k people share a number and arrive without one. History (broadcasts, attendance, НМО codes) is not shown; it is kept in the pre-shutdown snapshot (brief).

**Consents: a notice, never a gate** (В-7, В-10). There is no consent step at sign-in or in front of content — owner, verbatim: «это точно не жесткая блокировка входа… они должны зайти без всяких этих препятствий». The personal account shows a notice listing the required consents the person lacks, and the person accepts them there:

- for everyone — the medical-worker declaration and the partner data-sharing consent, which the old platform never obtained;
- for the 2023 bulk load, in addition — the personal-data processing consent: those people never went through the registration form, and the owner chose to import them on the owner's risk (В-10, option «б», verbatim «б»).

So each migrated person carries their **consent source** — form registrant or 2023 bulk load. Form registrants gave the personal-data processing consent through the required registration checkbox; the operator is the same on both platforms, ООО «Ивекскон» (В-1). **No partner receives a person's data before that person accepts the partner data-sharing consent**: there is no basis without it, and the old policy promised the opposite.

**This replaces REQ-105's original sign-in rule.** The owner's REQ-105 text ([`two-site-ia/requirements-ru.md:153`](../../product/two-site-ia/requirements-ru.md)) says «При первом входе на новой платформе врач доставляет недостающие галочки… не вошедшие лежат неактивными и партнёрам не показываются». That rule is replaced by the owner's В-7 decision: nothing is asked at first sign-in; the notice in the account carries the missing consents; and what keeps a person's data from partners is the missing partner consent, not a missing sign-in.

## User stories

- **US-1** — As a **doctor from the old platform**, I open the doctor storefront, type the e-mail I used on the old platform, enter the code I receive, and land in my account — no registration form, no password.
- **US-2** — As a **doctor from the old platform**, my account already holds my profile from the old platform — name, phone, birth date, specialty, city, workplaces, position, gender, associations, photo, social links and my additional contacts — so I do not fill it in again.
- **US-3** — As a **doctor from the old platform**, only my primary e-mail signs me in; an additional e-mail or phone of mine never opens an account, mine or anyone else's.
- **US-4** — As a **doctor who already had a DS Platform account** under the same e-mail, I keep my account as it is; the old platform fills only what I had left empty, and I never get a second account.
- **US-5** — As a **doctor from the old platform**, I sign in and use content without any consent step in my way.
- **US-6** — As a **doctor from the old platform**, my account shows a notice listing the required consents I have not given yet, and I can accept them there; once I have accepted them all, the notice is gone.
- **US-7** — As a **doctor from the 2023 bulk load**, my notice also lists the personal-data processing consent, since I never went through the old platform's registration form.
- **US-8** — As a **doctor from the old platform**, my data reaches no partner until I accept the partner data-sharing consent.
- **US-9** — As the **owner running the migration**, I run the import now and run the same import again at cutover; the re-run takes only the people who are new or changed on the old platform since the first run, and creates nobody twice.
- **US-10** — As the **owner**, I know, in counts only, how many people each run created, filled, skipped and why — never a personal value.
- **US-11** — As the **platform team**, we see how many migrated people have accepted the notice's consents, per consent source, so the open question on reminders is decided on numbers.

## Flows

**First sign-in of a migrated doctor (US-1, US-5):**

1. The doctor opens the doctor storefront and chooses to sign in.
2. They type their primary e-mail from the old platform and request a code.
3. They enter the code; the address is confirmed and the session opens on the first accepted code.
4. They land where sign-in normally lands them, with their profile filled. Nothing about consents stands between them and content.

**The consent notice (US-6, US-7, US-8):**

1. In the personal account, the doctor sees a notice listing the required consents they have not given: the medical-worker declaration and the partner data-sharing consent; for the 2023 bulk load, also the personal-data processing consent.
2. The doctor accepts them in the account. Each accepted consent is recorded with the text version then in force (021, `consent_records`).
3. Once every listed consent is accepted, the notice disappears. Until the partner data-sharing consent is accepted, the person's data is excluded from anything passed to partners.

**Import runs (US-9, US-10):**

1. First run: the owner runs the import over the old-platform exports. People join across the two bases by `WebUser.bubble_id`, then by e-mail. Each migrated person is created as a credential-less account with an unconfirmed address and the default doctor role, marked as migrated from the old platform with their consent source.
2. Cutover re-run: the same import over fresh exports takes only new and changed old-platform accounts. A person whose account already exists here — from the first run or otherwise — keeps their values; old data fills only empty fields.
3. Each run reports counts only.

**Branches:**

- **E-mail already on DS Platform (US-4)** — the existing account wins; old data fills only its empty fields; no second account, no message.
- **Additional e-mail equals someone's primary (US-3)** — it is stored as a contact on its own profile and never signs anyone in.
- **Shared phone** — a number found on several people, or already taken here, is not carried; the person arrives without a phone.
- **No primary e-mail** — 38 old-platform rows have neither an e-mail nor a phone; see open questions.

## Product acceptance criteria

- Every migrated person with a primary e-mail signs in on the doctor storefront with the e-mail code and lands in their account without a registration form or a password; the first accepted code confirms the address.
- Only the primary e-mail signs a migrated person in. An additional e-mail or phone is shown as profile contact data and never resolves to an account at sign-in. No migrated person signs in by phone in January.
- No password or password hash from the old platform reaches DS Platform.
- An account that already exists on DS Platform under the same primary e-mail is never overwritten by either run; old-platform data fills only its empty fields. Neither run creates a person twice.
- Between the two old bases, the `WebUser` value is taken where it exists and Bubble fills the gaps.
- The migrated profile carries the fields of В-5: name, primary e-mail, phone, birth date, specialty, city, workplaces, position, gender, associations, photo, social links and additional contacts. The phone is carried unconfirmed and only when it is unique in the export and not already taken on DS Platform.
- Every migrated person gets the default doctor role; no staff or partner role is carried from the old platform.
- No history of the old platform (broadcasts, attendance, НМО codes, views) is shown in 043.
- Every migrated person carries their consent source: form registrant or 2023 bulk load.
- Sign-in and content show no consent step to a migrated person.
- The personal account shows a migrated person a notice listing exactly the required consents they lack: the medical-worker declaration and the partner data-sharing consent for everyone, plus the personal-data processing consent for the 2023 bulk load. Accepting a consent records it with its current text version; when none is missing, there is no notice.
- No data of a person who has not accepted the partner data-sharing consent is passed to any partner.
- The cutover re-run takes only people who are new or changed on the old platform since the first run.
- Each run reports, in counts only, how many people it created, filled and skipped, with the reason for each skip.
- Each run's report and every artifact of this feature carry counts only — no e-mail, phone, name or other personal value.
- The team can see, in counts only, how many migrated people have accepted each of the notice's consents, split by consent source.
- The notice and the carried fields are the same on both storefronts: a migrated person sees them in the account on the doctor storefront and on the Academy `/account`. The doctor storefront stays the primary entry for sign-in without registration.
- The notice and the carried profile fields are doctor-facing surfaces; their look is the owner's Stage A pick before they are built.

## Capability owner

The [`capability-ownership.md`](../../product/two-site-ia/capability-ownership.md) row «Account profile surface» names the owner: `packages/account` (`@ds/account`) with the `packages/design-system` `account-profile-card` composition. The notice and the carried fields extend that shared account page, which both hosts mount; a host adds only thin host-config defaults (ADR-0013 §A1). Sign-in is the existing 003 core (`@ds/auth-flow`), unchanged. The import is a new shared-API capability in `apps/api`; the EARS spec adds its row.

## Approved-mockup reference

`TODO(Stage A)` — two doctor-facing surfaces await the owner's pick via `author-design-mockup`: the **consent notice** in the personal account (В-7), and the **profile with the carried fields** (В-5: city, workplaces, position, gender, associations, photo, social links, additional contacts). Sign-in reuses the approved 003 code screens unchanged.

## Out of scope

- **Showing old-platform history** — broadcasts, attendance, НМО codes and views (В-4); they come later with 023/024, from the pre-shutdown snapshot.
- **The pre-shutdown snapshot itself** — the owner's export operation (brief; recon §9), including downloading the profile photo files before switch-off.
- **Sign-in by phone or by an additional e-mail** (В-6, lead decision of 2026-11-30).
- **A synchronisation with the old platform** — two runs of one import only (В-2).
- **GetCourse-only people** (В-9) and the consultant-network CSV (В-8).
- **The past-congress registration base** (`congress-ph.ru`, REQ-86 historical part) — the brief tracks it separately.
- **The optional newsletter opt-in** — the decisions name only the required consents for the notice.
- **Other accounts lacking these consents** (congress-origin, Academy-origin) — the notice in 043 is for migrated people.
- **Carrying old-platform roles, partner teams, DS coins, orders, ratings and other records unrelated to sign-in** (recon §3, §5).

## Open questions

1. **Reminders about the missing consents** (В-7: «Может быть, будем как-то им напоминать там отдельно»). **Lead recommendation:** no separate reminder in 043 — the notice stays in the account until accepted. The team watches acceptance per consent source (US-11), and the question is decided before the first partner report, the moment the partner consent starts to matter (REQ-105). A reminder e-mail would also need a basis of its own for the 2023 bulk load, who gave no consent at all.
2. **Telling people about the move** — owner: the Product Lead (owner's team message, point 6: the December–January transition period «предоставит возможность оповестить пользователей о переходе»). Whether DS Platform or the old platform tells them, and how, is not decided; 043 sends nothing.
3. **Case-equal primary e-mails** — four groups (8 people) share an address up to letter case, and one address holds one account. Which record the account takes is the EARS spec's rule (recon §7 proposes the most recently changed).
4. **The 38 rows with neither e-mail nor phone** — recon §7 proposes not migrating them; the EARS spec settles it.
5. **The account's creation date** — the migration date or the old-platform date (recon §3).
6. **Speaker ↔ account pairs** of the old platform as candidates for the REQ-106 account ↔ expert link (recon §5, a proposal) — not in 043 unless decided.
7. **Editing the new profile fields** — whether the doctor edits city, workplaces, position and the rest, or only sees them, is settled with the profile's Stage A look.
