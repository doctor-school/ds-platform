---
title: "033 — Author application: the «Подать заявку» page and the shared application queue (Design, slice 1)"
description: "Where the application queue lives, what exists today and what slice 1 replaces, the applications / application_notes model with closed request kinds that 034 extends, the author and partnership intakes with idempotency, consent and bot protection, the notification sequence that never loses an application, the admin lifecycle, the retention row and the erasure tombstone, the one-off import of the interim partnership files, the endpoints, the capability owner, the canvas and approved-non-canvas UI composition, the dependencies, the delivery slices and the lead decisions."
slug: 033-author-application
lang: en
---

# 033 — Author application: the «Подать заявку» page and the shared application queue (Design, slice 1)

Requirements: [`033-requirements-en.md`](./033-requirements-en.md) · PRD: [`033-product.md`](./033-product.md) · Domain: ADR-0016 §1 (one account), §7 (consent per purpose), §8 (storefront ownership) · PD lifecycle: ADR-0009 §2.3, §2.6 and its design §3 · Sibling: [`034-product.md`](../034-investment-marketplace/034-product.md) (adds the investor kind) · Access: [`047-design.md`](../047-staff-access/047-design.md).

## Current behaviour → replacement delta

| Today                                                                                                                                                                                                                                                                                                                | Slice 1                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The Academy home «Экспертам → Подать заявку» entries have no page behind them.                                                                                                                                                                                                                                       | `apps/portal` route `/apply` (EARS-1…EARS-10, EARS-21); the home entries point at it (EARS-2).                                                                            |
| The interim home partnership form (`apps/portal/app/academy-partnership-action.ts`, `lib/academy-partnership-{schema,store}.ts`) writes one private JSON file per request to the portal volume `academy_partnership_submissions` (`/var/lib/ds-platform/academy-submissions`). Nobody is notified; there is no list. | The form posts to the queue's partnership intake (EARS-18); the stored files are imported once (EARS-19); the store module, the volume mount and the ops doc are removed. |
| No request queue exists in `apps/api` or `apps/admin`.                                                                                                                                                                                                                                                               | New `apps/api/src/applications/` module, `packages/schemas/src/applications/`, `packages/db/src/schema/applications.ts`, admin «Заявки».                                  |

## Production amendment — the Academy home form is retired by 029 (2026-11-27, #4243)

This amendment overrides only the home-form row of the delta table above («The form posts to the queue's partnership intake (EARS-18)») and the «Placement» sentences on the browser client `apps/portal/lib/academy-partnership-client.ts`. The running-production baseline is kept in both. [029-design §4](../029-academy-home-relaunch/029-design.md) removes the home form, its browser client and its schema from the portal. The partner entries lead to `/investors` (034). `applications.public.controller.ts` keeps the partnership intake with no client, until [#4325](https://github.com/doctor-school/ds-platform/issues/4325) retires it together with the stage pieces that observe it: the slot fixture, the stage-edge route, the deploy `observe academy-partnership` verb and `packages/e2e/lib/stage-partnership-observation.ts`. The EARS-18 browser journeys left with the form ([requirements amendment](./033-requirements-en.md)). The import (EARS-19) and the stored `partnership` rows are unchanged.

## Production amendment — the public partnership intake is retired (2026-12-09, #4325)

This amendment overrides the partnership-intake parts of the 2026-11-27 amendment above, the «Placement» items for `packages/schemas/src/applications/` (intake bodies) and `applications.public.controller.ts` (partnership intake), and the `POST /v1/public/applications/partnership` row of «Endpoints». The running-production baseline is kept in all three. After [029-design §4](../029-academy-home-relaunch/029-design.md) the intake had no client, so it is retired ([requirements amendment](./033-requirements-en.md)):

- `applications.public.controller.ts` serves only 034's investor intake. `applications.partnership.service.ts`, the `"partnership"` bot-protection action, `PartnershipRequestIntake` / `PartnershipRequestIntakeResult` in `@ds/schemas` and their generated client entries are removed. The route answers like an unknown one.
- The stage observation of #4121 is removed: the slot fixture `portal-partnership-unavailable`, the stage-edge host `academy-partnership-unavailable-<slot>`, the deploy `observe academy-partnership` verb and `packages/e2e/lib/stage-partnership-observation.ts`.
- Kept: the `partnership` row of the kinds table (`applications.kinds.ts`), its payload and contact schemas, the admin view and the «Партнёрство» filter, and the EARS-19 import `import-partnership-records.ts`. They serve the stored rows; the import never ran on production, because the store held no record when it was read on 2026-12-10 ([#4262](https://github.com/doctor-school/ds-platform/issues/4262)), and stays per the `DEBT.md` line on EARS-19.

## Production amendment — the clinical-case intake (2026-12-15, #4816)

This amendment adds the kind `clinical_case` to «Request kinds», one row to «Endpoints» and the typed contacts to «Retention». The running-production baseline of all three is kept below ([requirements amendment](./033-requirements-en.md), EARS-26…EARS-30).

### The clinical-case intake

`POST /v1/public/applications/clinical-case` is `POST /v1/congress/sign-up` (044) with an application in place of the event registration. It reuses that route's parts and adds none: `PasswordlessAccounts` for the account, the 003 EARS-44 hand-off store, `@BotProtected`, `@RateLimited`, `@TimingEqualized`.

1. The bot-protection proof of the action `clinical-case`, the rate-limit scope `applications:clinical-case` (60 per 15 minutes per client address) and the timing floor of the congress route. Both routes hide the same work, an IdP create, so one setting calibrates both.
2. Every refusal that needs no account runs before the IdP is called: the body, the key, a replay, the consent document, the specialty. A refused form leaves no account.
3. `PasswordlessAccounts` creates or finds the account. In its transaction the intake takes a per-key advisory lock, re-reads the key and inserts the consent and the application.
4. Two simultaneous sends of one new form race for the account row. The loser finds the winner's application under the key and answers as accepted.
5. After the commit: both notices, then a fresh hand-off reference. If the reference store is down the visitor retries, and the retry is a replay.

**Payload.** `{ surname, firstName, email, contactPhone, specialtyCode | specialtyOther, caseText }`. The typed contacts are payload, not `contact`: `contact` is the column of a kind without an account, and this kind has one. The admin detail therefore shows both what was typed and the live account. The names are normalised as in 044 EARS-33; the subject line is the typed surname and name, never a piece of the case. `applications_author_check` covers the kind: until erasure the row has its account and its consent.

**Failures.** A drizzle error carries the bound parameters, a Postgres error the row and an ioredis error the command with its arguments, and the global filter logs and reports what it is given. The route therefore runs under its own filter (`apps/api/src/observability/submitted-data.filter.ts`): the answer is the same, and the log and the error tracker get the error class, its code, the constraint name and the stack frames, whichever step failed. The schema refuses a NUL character and a lone surrogate, which `jsonb` cannot store.

**Sign-in.** The landing's button opens `/login?method=code&handoff=<ref>&returnTo=<path>` on the Academy host. 003 EARS-44 serves the reference on both storefronts.

**Client address.** The landing posts through its own origin's nginx, so the browser needs no CORS. The window of step 1 keys on `request.ip`. It separates visitors only when the production edge passes the forwarded address on: Caddy names the landing's nginx in `trusted_proxies`, and `TRUSTED_PROXIES` names it for the api. Until then all visitors of the landing share one window (#4830).

**Captcha key.** The allowed domains of the SmartCaptcha key include `case.doctor.school`. Without it the widget gives the form no token, and every submission is a 403.

## Production amendment — the team notice goes to the Mattermost channel (2026-12-16, #4847)

This amendment overrides the team-notice parts of «Placement» (the email body), of «Intake and notification sequence» with its «Egress» paragraph, and of decisions 8, 9 and 19. The running-production baseline is kept in all of them ([requirements amendment](./033-requirements-en.md)).

- **Channel (decision 8).** One message to the team's Mattermost channel «DS Лиды», the owner's choice. `apps/api/src/applications/team-channel.ts` is the only code that posts: one `POST` to the incoming webhook, 5 seconds, no redirect. `applicationTeamNoticeMessage` and the mailer's team-notice method are removed, and nothing reads the `platform_admin` holders at send time any more.
- **Configuration.** The optional api variable `ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL`, set on production through `pnpm prod:api-secret` (`infra/deploy/README.md`). Unset — a stage slot, CI outside the browser journeys, a local run — the row records `skipped`. Its shape is not checked at boot: a malformed value is a `failed` notice, never a refused start. The deploy tooling's `MATTERMOST_WEBHOOK_URL` is another channel and is never read by the api.
- **Failures (decision 9).** One attempt, no failover. The api logs the application id and the reason (the HTTP status, «timeout», «could not be reached»); a caught fetch error is dropped, because it can quote the URL.
- **Content (decision 19).** The builder takes the kind label, the submission time and the admin link, never the application, so no application content can reach the channel and nothing in the message needs escaping. The link is built as before.
- **Egress.** The channel is row 14 of [ADR-0011 §2.2](../../../adr/0011-egress-control-plane-en.md) (its amendment A2): no personal data. The receipt stays on channel 7.

```mermaid
sequenceDiagram
  participant A as apps/api applications
  participant DB as Postgres
  participant C as Mattermost «DS Лиды»
  participant M as mailer chain
  A->>DB: COMMIT (team/receipt = pending)
  par
    A--)C: kind, Moscow time, admin link (once, 5 s; not sent without the webhook)
  and
    A--)M: «Заявка получена» to the kind's receipt recipient
  end
  A->>DB: team_notice = sent | failed | skipped, receipt_notice = sent | failed | not_applicable
```

## Production amendment — support requests of the old platform (2026-12-22, #4613)

This amendment adds the kind `support` to «Request kinds» and overrides, for that kind only, the consent columns of «Data model», the terms of «Retention» and the two purge steps of «Lifecycle». The running-production baseline of all of them is kept below ([requirements amendment](./033-requirements-en.md), EARS-31, EARS-32).

- **Kinds table.** `support` has `intake: null`: no route, no bot-protection action, no consent purpose, document or version tag, and `receiptTo: null`. Its rows are written by an import with `team_notice = imported` and `receipt_notice = not_applicable`. A kind with an intake keeps a non-null consent purpose in the type.
- **Payload and contact.** `{ number?, subject?, message }` and `{ name?, email?, phone? }` with at least one value. The contact was a free-text field, so its values are trimmed and bounded and never checked as an address or a phone number.
- **Account and contact together.** A `support` row may have `applicant_user_id` and `contact` at once. The list and the detail's applicant then come from the live account, and the detail shows the typed contact after the payload fields.
- **Consent.** `consent_purpose` and `consent_version_tag` are nullable. `applications_consent_check` requires both, with `consent_record_id`, to be null for `support`, and purpose and tag to be present for every other kind. The admin contract serves `consent: null`, and the detail then has no «Согласие» section.
- **Retention.** Each kind names its `retention` in the kinds table: `timed` for the four kinds with an intake or an import of their own forms, `account-life` for `support`. Both purge steps select the `timed` kinds only. The erasure on request and `eraseApplicationsOfAccount` do not read it and reach every kind.

## Placement

- `packages/db/src/schema/applications.ts` — `applications`, `application_notes`; forward migration in `apps/api/drizzle/`.
- `packages/db/src/audit.ts` — `AUDIT_PD_COLUMNS` gains `applications: ["payload", "contact", "subject_line"]` and `application_notes: ["body"]`; the same migration regenerates the SQL `audit_pd_columns()` from it, so the 010 trigger masks those columns in every ledger row of an insert, update or erasure (EARS-25). `applicant_user_id` stays unmasked, like `registrations.user_id`: it is the structural link the ledger answers for, and the erasure unlinks it on the row.
- `packages/schemas/src/applications/` — `ApplicationKind` enum, per-kind payload schemas (`AuthorApplicationPayload`, `PartnershipRequestPayload`), intake bodies, the applicant read item, admin list / detail / status / note contracts, the problem codes.
- `apps/api/src/applications/` — `applications.me.controller.ts` (author intake + applicant read), `applications.public.controller.ts` (partnership intake; 034 adds its investor intake here), `applications.admin.controller.ts`, `applications.service.ts`, `applications.repository.ts`, `application-notices.ts` (after-commit sends), `applications-retention.purge.ts` (daily, precedent `apps/api/src/sign-in-host/sign-in-host-record.purge.ts`), `import-partnership-records.ts` (the one-off command), README.
- Email bodies in `apps/api/src/mailer/notice-emails.ts` (`applicationTeamNoticeMessage`, `applicationReceiptMessage`) in `email-layout.ts`. Neither takes the application as an argument: the team notice takes kind, time and admin URL, the receipt takes nothing but the projects URL, so no body can carry application content (EARS-11, EARS-12). The look of «Заявка получена» is an applicant-facing email: its Stage A is recorded — the owner's pick on #4029 (2026-11-26): subject «Академия Doctor.School — заявка получена», the text that an Academy administrator will review the application and get in touch, the action «Проекты Академии» and the footer «Команда Академии Doctor.School»; the team notice is internal (lead's call). Both links come from the configured `ACADEMY_PUBLIC_ORIGIN`, read at send time: the receipt's is its `/projects`, the team notice's is `/applications/<id>` on the admin host, which every deployed environment serves as the `admin` sibling of the `academy` host (`academy.doctor.school` → `admin.doctor.school`, `academy-<slot>.…` → `admin-<slot>.…`), so the send needs no configuration of its own; an Academy host without the `academy` label records the team notice `failed`, never a guessed link. The sends live in `apps/api/src/applications/application-notices.ts`.
- `apps/portal/app/apply/page.tsx` (route file) mounting the page from the application package (below). The home partnership form posts from the browser: `apps/portal/lib/academy-partnership-client.ts` sends the attempt same-origin through the portal's `/v1/*` rewrite to `POST /v1/public/applications/partnership` with `Idempotency-Key` and `x-smartcaptcha-token`, so the intake's bot guard sees the visitor's own request, as at the auth doors. The portal server action (`apps/portal/app/academy-partnership-action.ts`) and its file store (`apps/portal/lib/academy-partnership-store.ts`) are deleted.
- `apps/admin/app/applications/` — list and detail.

### Capability owner (ADR-0013 §A1)

The queue is one capability with one owner: **`apps/api/src/applications/` + `packages/schemas/src/applications/`** (the backend core) and **`packages/applications`** (`@ds/applications`: RU copy, the browser transport for `/v1/me/applications*`, the form, gate, states and banner UI, the route component taking a host config). The Academy is its only storefront consumer; 034 consumes the backend core by adding a kind and its own page. The row «Application queue (033 + 034)» is added to [`capability-ownership.md`](../../product/two-site-ia/capability-ownership.md) in this PR; the shared project card of «Пока не готовы?» stays the 030 row's (EARS-21 consumes it, never re-implements it).

## Data model

```mermaid
erDiagram
  users ||--o{ applications : "applicant_user_id (author kind)"
  consent_records ||--o| applications : "consent_record_id"
  specialties_minzdrav ||--o{ applications : "specialty_code (author payload)"
  applications ||--o{ application_notes : "application_id"
  applications {
    uuid id PK
    text kind "author | partnership (034 adds investor)"
    text status "new | in_review | closed"
    text outcome "accepted | declined | expired | null"
    uuid applicant_user_id "nullable FK users"
    jsonb payload "per-kind schema"
    jsonb contact "no-account kinds: name, company, contact, email"
    text subject_line "topic or company/name, admin list only"
    uuid consent_record_id "nullable FK consent_records"
    text consent_purpose
    text consent_version_tag
    uuid idempotency_key "unique with kind"
    uuid legacy_record_id "unique, import only"
    timestamptz submitted_at
    text team_notice "pending | sent | failed | skipped | imported"
    text receipt_notice "pending | sent | failed | not_applicable"
    timestamptz status_changed_at
    uuid status_changed_by "admin user id, null for expiry"
    timestamptz closed_at
    timestamptz pd_erased_at
    int version
  }
  application_notes {
    uuid id PK
    uuid application_id FK
    uuid author_admin_id
    text body "1-2000; erasure sentinel on erasure"
    timestamptz created_at
  }
```

Checks: `kind = 'author'` ⇒ `applicant_user_id` and `consent_record_id` not null until erasure; `status = 'closed'` ⇔ `outcome` not null ⇔ `closed_at` not null; the author payload holds exactly one of `specialtyCode` (FK-by-value to `specialties_minzdrav.code`, precedent `packages/db/src/schema/registrations.ts:72`) or `specialtyOther`, or neither (specialty optional). Indexes: `(submitted_at desc, id)`, `(kind, status, submitted_at desc)`, `(applicant_user_id) where status <> 'closed'`, `(coalesce(status_changed_at, submitted_at)) where status <> 'closed'` (the expiry scan), unique `(kind, idempotency_key)`.

**Idempotency on the row.** The intake's result is the row itself (`{ id, submittedAt }`), so the key lives on `applications` and the replay is one lookup inside the intake transaction, with no second stored response needing its own retention row; the admin mutations use 012's `idempotency_keys` as every admin endpoint does. The key is unique per kind, and a replay counts only for the same caller: for `author` the stored `applicant_user_id` must equal the session's user, for a public kind the stored payload must equal the body; anything else is `422 IDEMPOTENCY_KEY_REUSED`.

**Erasure tombstone.** `payload = {"erased": true}` (each kind's schema admits that form only together with `pd_erased_at`), `contact = null`, `subject_line = null`, `applicant_user_id = null`, every note `body = '[стёрто]'` (the sentinel satisfies the 1–2000 check; no row is deleted, ADR-0009 §2.3), `pd_erased_at = now()`. The `author` not-null check holds «until erasure», i.e. while `pd_erased_at` is null.

### Request kinds (the 034 seam)

`ApplicationKind` is a closed `z.enum` in `packages/schemas`; each kind owns `{ payloadSchema, contactSchema, subjectLine(payload, contact), intake: "me" | "public", consentPurpose, receiptTo: "account-email" | "contact-email" | null, label, filterLabel }` (`label` the admin row text, `filterLabel` the «Вид» filter text) in one `APPLICATION_KINDS` table in `apps/api/src/applications/`. The receipt resolver reads `receiptTo`: `account-email` resolves the applicant's `users.email` live, `contact-email` the `email` field the kind's `contactSchema` requires, `null` records `receipt_notice = not_applicable`. Slice 1: `author` → `account-email`; `partnership` → `null` (the interim form promises no letter). 034 adds `investor` → `contact-email` (the representative's work email of 034 US-7) by extending the enum and the table, adding its public intake (`@BotProtected`) beside the partnership one, and a migration widening the `kind` check — the list, detail, status, notes, notifications, retention and erasure work unchanged. The admin kind filter and labels come from the same table.

A kind without a `consent_records` row (`partnership`, live or imported) gives its consent with the single submission, so the admin detail serves `submitted_at` as its consent time (the import writes the interim record's `acceptedAt` there).

### Retention (ADR-0009 §2.6 row)

| Table               | PD fields                                                        | Legal basis                                                                                     | Retention                                                                                                                            | Retained-row erasure mechanism                                                                 | Audit exception                                              |
| ------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `applications`      | applicant_user_id, payload (about, topic), contact, subject_line | 152-FZ art. 6 p. 1 — consent `author-application-personal-data` / `academy_partnership_contact` | open: closed as `expired` after 1y with no status change (EARS-23); closed: 1y after `closed_at`; account erasure: at once (EARS-24) | value erasure + tombstone (EARS-20): payload, contact and subject_line replaced, user unlinked | none — the PD columns are masked in the 010 ledger (EARS-25) |
| `application_notes` | body (may name the applicant)                                    | operational (legitimate interest) under the application's purpose                               | follows its application                                                                                                              | body replaced with the erasure sentinel with the application's erasure                         | none — `body` masked in the 010 ledger (EARS-25)             |

The consent row itself follows `consent_records` (ADR-0009 matrix rows 4–5: proof retained). The queue-core Issue adds both rows to the master matrix (ADR-0009 design §3) in the same PR as the migration, as that matrix requires.

## Intake and notification sequence (EARS-7, EARS-11, EARS-12)

```mermaid
sequenceDiagram
  participant P as apps/portal /apply
  participant A as apps/api applications
  participant DB as Postgres
  participant M as mailer chain (Postbox → mail.ru → Resend)
  P->>A: POST /v1/me/applications/author (Idempotency-Key, x-smartcaptcha-token)
  A->>A: session → 401; BotProtectionGuard → 403 codes; Zod → 400
  A->>DB: BEGIN; idempotency lookup; insert consent_records + applications (team/receipt = pending); COMMIT
  A-->>P: 201 { id, submittedAt }
  A->>DB: emails of active staff accounts with role platform_admin (047)
  A--)M: team notice (kind, time, admin link) to each, or none
  M--)A: ok | error
  A->>DB: team_notice = sent | failed | skipped (no recipient)
  A--)M: «Заявка получена» (generic) to the kind's receipt recipient
  A->>DB: receipt_notice = sent | failed | not_applicable
```

The sends run after the response, on the request's process (no outbox, no scheduler — the congress precedent of `apps/api/src/congress/README.md`): the row is the record of truth, a crash between commit and send leaves `pending`, which the admin list shows like `failed` and `skipped` («Команда не уведомлена»); `imported` marks a row the one-off partnership import brought in, which no notice is owed for and the list marks nothing on. An idempotent replay returns the stored `{ id, submittedAt }` and sends nothing. The team is read at send time from 047: the active staff accounts holding `platform_admin`, the same people who can open the queue. There is no team-list config, no env and no prod step; zero recipients records `skipped` and never touches boot.

**Egress (ADR-0011 §2, channel 7).** Email is a channel whose processors must be RF-located; the 003 chain's Resend reserve is outside the RF and is admitted only for «the recipient address and short-lived code, never medical/profile payload», any wider scope reopening the decision (`003-design.md` §14, line 887). The queue emails stay inside that scope: the recipient address plus non-personal text — the kind, the submission time, an admin link carrying the application's opaque id, the projects link. No topic, name, company, contact, about or note is ever in a body, so a reserve send carries nothing the 003 posture does not already admit, and ADR-0011 is not reopened. The team recipients are the `platform_admin` accounts' own emails, the same class of address the 003 chain already sends sign-in codes to.

## Lifecycle (EARS-15, EARS-20, EARS-23, EARS-24)

```mermaid
stateDiagram-v2
  [*] --> new: intake / import
  new --> in_review: «Взять в работу»
  new --> closed: «Закрыть» + outcome
  in_review --> closed: «Закрыть» + outcome
  new --> closed: purge, 1y without status change (expired)
  in_review --> closed: purge, 1y without status change (expired)
  closed --> [*]
  note right of closed: closed + 1y → purge erases PD (tombstone)
```

The daily purge runs two steps in one pass: first it closes every open application whose `coalesce(status_changed_at, submitted_at)` is a year old with outcome `expired`, `status_changed_by = null`, `closed_at = now()` (EARS-23); then it erases every application closed for a year (EARS-20). An expired application so carries PD at most two years from its last status change. One year without a status change means the team never took it up; the imported interim partnership rows enter as `new` and fall under the same clock from their original `submitted_at`. `expired` is not in the admin status contract: the admin can choose only `accepted` / `declined`.

Erasure is orthogonal to status: it can run in any status, sets `pd_erased_at`, and the row keeps kind, status, outcome and times. The subject's request reaches the team by any channel; the administrator runs «Стереть персональные данные заявителя» on each of that subject's applications (the detail lists the subject's other applications for an author account).

**Account erasure (EARS-24).** `applications.service.ts` exports `eraseApplicationsOfAccount(userId, tx)`: it applies the EARS-20 tombstone to every application whose `applicant_user_id = userId` that is not yet erased, in the caller's transaction, and is idempotent. It is the queue's per-table step of the ADR-0009 §2.3 erasure execution and is named as the erasure mechanism of the `applications` row the core Issue adds to the ADR-0009 retention matrix (design §3), the per-table policy the erasure executor follows. #4028 delivers the step, its matrix registration and its test. The executor itself (ADR-0009 §2.3 forward reference, the `pd-lifecycle` `erasure-execute` job) is ADR-0009's delivery, not 033's, tracked in #816; until #816 lands an account-erasure request reaches the team like any subject request and the administrator erases each listed application (EARS-20), so no application PD is left without a path to erasure.

## Import of the interim records (EARS-19)

`pnpm --filter @ds/api applications:import-partnership <dir>` reads each `<id>.json` record of the retired portal file store (`id`, `acceptedAt`, `name`, optional `companyOrClinic`, `contact`, `role` and the consent snapshot `consent { purpose, versionTag, accepted, … }`; the snapshot's text, hash and policy are read leniently), validates it against `PartnershipRequestPayload`, inserts `kind = partnership`, `legacy_record_id = id`, `submitted_at` from the record, consent purpose / version tag from the record, status `new`, `team_notice = imported`, `receipt_notice = not_applicable`, on conflict of `legacy_record_id` do nothing; prints `imported / already present / invalid` and the invalid names. On production the store held no record when it was retired (read on 2026-12-10, #4262), so the import has no production input and never ran there; the volume mount, the volume declaration and the image's store directory are removed, and the ops doc with them.

## Endpoints

| Method + path                                          | Caller                                            | Contract                                                                                                                                                                                        |
| ------------------------------------------------------ | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/me/applications/author`                      | signed-in account, `@BotProtected("application")` | `Idempotency-Key`; body `AuthorApplicationIntake` → `201 { id, submittedAt }` (EARS-6, EARS-7)                                                                                                  |
| `GET /v1/me/applications?kind=author`                  | signed-in account                                 | `{ items: [{ id, submittedAt, topic, state: "received" }] }` — own, not closed (EARS-10)                                                                                                        |
| `POST /v1/public/applications/partnership`             | anyone, `@BotProtected("partnership")`            | `Idempotency-Key`; body `PartnershipRequestIntake` → `201 { id }` (EARS-18)                                                                                                                     |
| `GET /v1/admin/applications?kind&status&cursor`        | `platform_admin` + 2FA                            | `AdminDataList` page `{ items, nextCursor, kinds }` (EARS-13); `kinds` is the kinds table's `{ kind, label, filterLabel }` list, offered by `filterLabel` (034 EARS-10)                         |
| `GET /v1/admin/applications/{id}`                      | `platform_admin` + 2FA                            | detail + notes + `ETag` version (EARS-14)                                                                                                                                                       |
| `POST /v1/admin/applications/{id}/status`              | `platform_admin` + 2FA, CSRF                      | `Idempotency-Key`, `If-Match`; `{ status, outcome? }` (EARS-15)                                                                                                                                 |
| `POST /v1/admin/applications/{id}/notes`               | `platform_admin` + 2FA, CSRF                      | `Idempotency-Key`; `{ body }` (EARS-16); `409 ALREADY_ERASED` on an erased application — EARS-20 turns only the notes that exist at erasure into the sentinel, and no purge reaches a later one |
| `POST /v1/admin/applications/{id}/erase-personal-data` | `platform_admin` + 2FA, CSRF                      | `Idempotency-Key`; `409 ALREADY_ERASED` on a second call (EARS-20)                                                                                                                              |

Admin endpoints use `AdminAuthorityGuard` (`apps/api/src/auth/admin-session/admin-authority.guard.ts`) and the 012 EARS-16/17 envelope; every mutation writes a 010 change-audit row. The doctor storefront imports none of these contracts (EARS-2).

## UI composition

### Academy (canvas, Stage A recorded — owner 2026-11-25, #4031)

Canvas `design-source/academy-apply.dc.html`, switch «Объём» = «срез 1», and the «Экспертам» entries of `design-source/academy-home.dc.html`.

| State           | Canvas branch                              | Notes                                                                                                         |
| --------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `page`          | hero, «Что будет дальше», «Условия автора» | slice-1 path: administrator, then programme, production, medical expertise, publication; no producer sentence |
| `gate`          | guest                                      | account gate in place of the form (EARS-3)                                                                    |
| `form`          | «заполнено» / empty                        | «Отправите как», fields, required tags, consent row (EARS-4, EARS-6)                                          |
| `form-errors`   | attempted                                  | inline errors, consent error (EARS-5)                                                                         |
| `network-error` | «сбой сети»                                | banner + «Попробовать ещё раз» (EARS-8)                                                                       |
| `sent`          | `scr = sent`                               | «Заявка отправлена», «Пока ждёте — посмотрите», «Отправить ещё одну заявку» (EARS-9, EARS-21)                 |
| `repeat`        | `repV = on`                                | «Ваша предыдущая заявка в работе…» (EARS-10)                                                                  |
| `not-ready`     | «Пока не готовы?»                          | projects link + first catalog card; no expert card in slice 1 (EARS-21)                                       |

The specialty select lists the whole `specialties_minzdrav` book (the canvas shows a sample of five) with search, from `@ds/design-system` `Combobox`; «Другое» stays the last option.

### Admin (approved-non-canvas)

| State                | Composition                                                                                                                                                                                                                                                                                                |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `applications-list`  | «Заявки»: `AdminDataList` — «Вид», «Получена», «Заявитель», «Тема / компания», «Статус»; filters «Вид» (Все / Автор / Партнёрство / …) and «Статус» (Новые / На рассмотрении / Закрытые); closed outcomes «Принята» / «Отклонена» / «Истекла»; marks «Команда не уведомлена», «Персональные данные стёрты» |
| `application-detail` | sent fields with labels; applicant card (account name, email, phone, or the given contact); consent purpose / version / time; notice outcomes; «Взять в работу», «Закрыть» (dialog with «Принята» / «Отклонена»); notes list + «Добавить заметку»                                                          |
| `application-erase`  | «Стереть персональные данные заявителя» → confirm dialog naming what is erased and what stays                                                                                                                                                                                                              |
| `stale`              | `412` → reload notice, nothing changed                                                                                                                                                                                                                                                                     |

## Dependencies

- **030 #3505** (public catalog read) — merged; EARS-21 reads it.
- **030 #3506** (shared project card, `/projects`) — the «Project links of the page» package (#4033) is `blocked_by` #3506: the card and its target page must exist before the page links to them.
- **030 #3506 / #3507 edges on #1802** — 030 blocked its catalog and project-page packages on this parent so no link points at a missing `/apply`. Kept on the parent they would deadlock with the project-links package (which waits for #3506 and must close before #1802 does); they are rewired to the «Подать заявку» page Issue #4031, the precise prerequisite.
- **034 #1824** — `blocked_by` the queue-core Issue #4028 (034 slice 1 adds its kind to the queue). #3506 / #3507 are `blocked_by` the 034 «Инвесторам» page Issue #4238, not the 034 parent #1824: the 034 projects-link child (#4239) waits for #3506, so edges on the parent would return the same deadlock this spec removed from #1802.
- **003 / 021** sign-in and registration with a return target, **bot protection** (`apps/api/src/bot-protection/`), the **mailer** chain, **047** admin access, **010** audit, **`specialties_minzdrav`** — on `main`, no edge.

## Delivery slices

1. **Queue core** (EARS-6, 7, 20, 23, 24, 25) — schema, migration, PD columns in `AUDIT_PD_COLUMNS` / `audit_pd_columns()`, kinds table, author intake, consent, idempotency, bot protection, erasure handler, expiry and purge, the account-erasure step, the ADR-0009 matrix rows. Head.
2. **Notifications** (EARS-11, 12) — after core; carries the Stage A of «Заявка получена».
3. **Admin queue** (EARS-13…17, the admin screens of 22) — after core.
4. **«Подать заявку» page** (EARS-1…5, 8, 9, 10, the page screens of 22) — after core; creates `packages/applications`.
5. **Interim partnership form into the queue** (EARS-18, 19) — after core.
6. **Project links of the page** (EARS-21) — after the page and 030 #3506.
7. **Browser journeys** (V-9, V-10, V-11, V-13) — integration, after 2, 3, 4.

## Lead decisions

The PRD's _agent-proposed — UNCONFIRMED_ items, specified as the PRD writes them, plus the design choices made here:

1. **Sign-in before the form** (US-2): the guest sees the account gate, never a fillable form; the draft across sign-in is the later slice (EARS-3).
2. **Repeat applications** (US-7): an expert with an open application sees «Ваша предыдущая заявка в работе. Новую можно отправить, если это другой проект.» and can send another; no limit in slice 1 (EARS-10).
3. **Double submission** (Flows): one idempotency key per form instance, the button disabled in flight, retry reuses the key; the server returns the stored result on replay (EARS-7, EARS-8).
4. **Statuses** (US-11): `new → in_review → closed` with `new → closed` allowed, outcome `accepted` / `declined` required at close, closed final in slice 1 (EARS-15).
5. **Notes** (US-11): append-only, internal, never on an applicant read or email (EARS-16).
6. **Attribution** (product AC): status changes store the actor and time on the row and in the 010 audit (EARS-15, EARS-17).
7. **Consent** (US-8, lead-asserted 152-ФЗ constraint): separate purpose `author-application-personal-data`, recorded in `consent_records` in the intake transaction (046 precedent) (EARS-6).
8. **Team-notification channel** (US-12): email through the platform's existing mailer chain to every active staff account holding the 047 `platform_admin` role — the people who work the queue; no team-list config, no env, no prod step, and zero recipients records `skipped` («Команда не уведомлена») instead of failing boot. The email carries only the kind, the submission time and the admin link. ADR-0011 §2 channel 7 admits RF-located email processors only, and the 003 chain's foreign Resend reserve may carry only the recipient address and a short-lived code (`003-design.md` §14); a body with no application content keeps the queue emails inside that scope, which is why no topic, name, company or contact is in it (EARS-11, «Intake and notification sequence»).
9. **Notification failures**: one attempt after commit through the chain's provider failover, outcome recorded and marked in the list; no outbox or scheduler (congress precedent) (EARS-11, EARS-12).
10. **Bot protection on both intakes**: the signed-in author intake is `@BotProtected` too, so «every public intake» holds without a per-kind exception (EARS-7, EARS-18).
11. **Applicant read**: open author applications only, each «received»; a closed one disappears from the banner, because the slice shows no outcome to the applicant (EARS-10).
12. **Field bounds and optionality** follow the canvas: «Тема» and «Формат» required, «Специальность» and «О себе» optional; formats «курс-сериал», «отдельный урок», «подкаст», «выступление» (EARS-4).
13. **Specialty** = the whole Минздрав book with search plus «Другое» with its text (EARS-4, EARS-7).
14. **Route** `academy.doctor.school/apply` (EARS-1, EARS-2).
15. **Interim form kept on the home and re-pointed** at the queue (kind `partnership`); its fields, copy and states do not change; the bot-protection widget it gains follows the platform posture of every `@BotProtected` intake (the congress precedent), and if the widget renders visibly the change is a visible difference that #4032 takes through Stage-B; the stored files are imported once and the volume removed after the owner's go (EARS-18, EARS-19).
16. **Retention**: an open application with no status change for one year is closed as `expired` by the daily purge; every application is erased to a tombstone one year after closing; erasure on request by an administrator action and on account erasure (EARS-20, EARS-23, EARS-24). One year without a status change is a bounded clock long enough for a team that takes up applications in weeks, and it gives the imported interim rows the same end.
17. **Applicant contact is read live** from the account, not copied, so account edits and account erasure reach the queue (EARS-14, EARS-20).
18. **Project links ship as their own package** after 030 #3506 so neither feature ships a link to a missing page; the 030 edges are rewired from #1802 to the page Issue (Dependencies).
19. **No application content in any email**: the «Заявка получена» receipt is generic and names no topic; the team notice is kind + time + admin link; the recipient address is the only personal data in a queue email (decision 8, EARS-11, EARS-12).
20. **Receipt recipient per kind**: `receiptTo` in the kinds table — the account email for `author`, the contact email for a no-account kind with a receipt (034's investor), none for `partnership` — so 034 adds its receipt without reshaping notifications (EARS-12, «Request kinds»).
21. **PD masked in the audit ledger**: the queue's PD columns join `AUDIT_PD_COLUMNS` / `audit_pd_columns()` in the core migration, so the 010 trigger never copies application content into the 5-year ledger (EARS-25, «Placement»).
22. **Account erasure**: the queue delivers its per-table erasure step and registers it in the retention matrix; the ADR-0009 executor calls it (EARS-24, «Lifecycle»).
23. **Idempotency on the row**, unique per kind and bound to the caller (author) or the body (public kinds) («Data model»).
24. **Stage A split**: the page look is the owner's pick on #4031; the «Заявка получена» email look on #4029, which builds it.
