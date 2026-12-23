# `applications` — the shared application queue (033)

Backend core of the application queue (`033-design.md` «Capability owner»): the
tables `applications` / `application_notes` (`packages/db/src/schema/applications.ts`),
the contract in `packages/schemas/src/applications/`, and this module.

| File                                           | What it owns                                                                                                                 |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `applications.kinds.ts`                        | `APPLICATION_KIND_TABLE` — per kind: payload/contact schema, subject line, intake, consent purpose, `receiptTo`, `retention` |
| `applications-consent.ts`                      | the current consent version tag, stamped from the `@ds/legal-content` document (edition + sha256)                            |
| `applications.service.ts`                      | the author intake and read; `eraseApplication` (EARS-20); `eraseApplicationsOfAccount` (EARS-24); the purge steps            |
| `applications.purge.ts`                        | the daily retention pass: expiry (EARS-23), then erasure one year after closing (EARS-20)                                    |
| `applications.me.controller.ts`                | `POST /v1/me/applications/author` (EARS-6, EARS-7); `GET /v1/me/applications?kind=author` (EARS-10)                          |
| `applications.public.controller.ts`            | `POST /v1/public/applications/investor` (034 EARS-6), `…/clinical-case` (EARS-26)                                            |
| `applications.investor.service.ts`             | the investor intake (034): replay lookup, current consent tag, one row with its contact, both notices                        |
| `applications.clinical-case.service.ts`        | the clinical-case intake (EARS-26…EARS-30): the account through `PasswordlessAccounts`, consent and row in its transaction   |
| `import-partnership-records.ts` (+ `.main.ts`) | the one-off import of the interim form's stored records (EARS-19)                                                            |
| `application-notices.ts`                       | the after-commit sends and their outcomes on the row (EARS-11, EARS-12)                                                      |
| `team-channel.ts`                              | the Mattermost channel «DS Лиды»: the webhook client and the message text (EARS-11)                                          |
| `applications.admin.controller.ts`             | the admin «Заявки» routes `/v1/admin/applications*` (EARS-13…EARS-17, EARS-20)                                               |
| `applications.admin.service.ts`                | the admin list, detail, status move, notes and erasure on request                                                            |
| `applications.admin-view.ts`                   | `APPLICATION_ADMIN_VIEWS` — per kind: the detail's labelled fields and the no-account contact                                |
| `applications.admin.errors.ts`                 | `409 APPLICATION_TRANSITION_NOT_ALLOWED` / `409 ALREADY_ERASED` and the scoped problem filter                                |

## Intake

`POST /v1/me/applications/author` — signed in, `@BotProtected("application")`,
`Idempotency-Key` (canonical lowercase UUID; absent `428`, malformed `400`).
One transaction: a per-key advisory lock, the replay lookup on
`(kind, idempotency_key)`, then the consent version check (`400` on `consent`
when it is not the current tag of `consent-author-application`), the specialty
check (`400` on `specialtyCode` for an unknown code or the «Другое» row), one
`consent_records` row of purpose `author-application-personal-data` and the
`applications` row linked to it. A replay by the same account with the same
body answers the stored `{ id, submittedAt }` and writes nothing; any other
reuse of the key is `422 IDEMPOTENCY_KEY_REUSED`.

The public partnership intake (`POST /v1/public/applications/partnership`,
EARS-18) is retired (#4325): the 029 Academy home has no partnership form and
its partner entries lead to `/investors` (029-design §4). The route answers like
an unknown one. The `partnership` rows it stored stay in the queue, with
`payload { name, companyOrClinic?, role }`, `contact { emailOrTelegram }`, the
subject line (company, else name), consent purpose
`academy_partnership_contact` with tag `academy-partnership-v1` and no
`consent_records` row, and `receipt_notice = not_applicable`; the EARS-19
import below writes the same shape.

`POST /v1/public/applications/investor` — 034's «Инвесторам» form (EARS-4,
EARS-6), no account, `@BotProtected("investor-request")`, the same
`Idempotency-Key` rules. Body `{ contact: { organisation, fullName, role?,
email, phone? }, payload: { task? }, consent: { accepted: true, versionTag } }`
(bounds in `@ds/schemas` `investor.schema.ts`; an empty optional field is stored
absent); a missing or unticked consent is `400` on `consent`, and so is a
`versionTag` other than `INVESTOR_REQUEST_CONSENT_VERSION_TAG`. The row carries
that contact and payload, the organisation as the subject line, consent purpose
`investor-request-personal-data` with the current tag and no `consent_records`
row; both notices follow the commit, the receipt to `contact.email`. The answer
and the replay's is `201 { id }`.

`POST /v1/public/applications/clinical-case` — the one-step form of the expert
landing (EARS-26…EARS-30): it files the application and creates, or finds, the
account behind it. `@BotProtected("clinical-case")`, its own rate-limit scope
(`applications:clinical-case`, 60 per 15 minutes per address), the timing floor
of the congress sign-up, the same key rules. Body: `surname`, `firstName`,
`email`, `contactPhone`, one of `specialtyCode` / `specialtyOther`, `caseText`
(1–2000), `personalDataConsent: true`. Answer, the same for a new account, an
existing one and a replay: `200 { status: "accepted", handoff }`, `handoff`
being the 003 EARS-44 sign-in reference. Refusals that need no account run
before the IdP create, so a refused form leaves no account. The typed contacts
stay in `payload` and never change the account; `contact` is null. The route
runs under `SubmittedDataFilter` (`src/observability`): whatever step fails, the
log and the error tracker get the error class, its code and the stack frames,
never its message or arguments. The investor and the author intake run under the
same filter.

The `support` kind (EARS-31) has no intake: it holds the support requests of
the old platform (ADR-0016 design §2.22), written by
`src/old-platform-migration/requests/`. `payload
{ number?, subject?, message }`, `contact { name?, email?, phone? }` as typed
(at least one value), the subject line = subject, else «Обращение № …», else the
kind's name, no consent (`applications_consent_check` refuses one), `team_notice
= imported`, `receipt_notice = not_applicable`. A row may also have
`applicant_user_id`: the admin then shows the live account as the applicant and
the typed contact after the payload fields.

## Import of the interim records (EARS-19)

`pnpm --filter @ds/api applications:import-partnership <dir>` (in the image:
`node dist/applications/import-partnership-records.main.js <dir>`) reads every
`<id>.json` the retired portal store wrote and inserts one `partnership` row per
valid record with `legacy_record_id = id`, `submitted_at` = the record's
`acceptedAt`, its consent tag, status `new` (the EARS-23 clock runs from the
original submission), `team_notice = imported` (never notified, no «Команда не
уведомлена» mark) and `receipt_notice = not_applicable`; on a known
`legacy_record_id` it does nothing. It prints `{ imported, alreadyPresent,
invalid: [file names] }`. It has no production input: the store held no
record when it was retired on 2026-12-10, and its volume is gone from the prod
Compose (#4262).

## Applicant read

`GET /v1/me/applications?kind=author` — signed in, `no-store`, writes nothing.
The caller's own `author` applications that are not `closed` and not erased,
newest first, each `{ id, submittedAt, topic, state: "received" }` — the topic
from the stored payload; no status, outcome or note reaches the applicant
(EARS-10, EARS-16). A missing or other `kind` is `400`.

## Retention and erasure

- **Expiry (EARS-23).** An open application whose `coalesce(status_changed_at,
submitted_at)` is a year old is closed with outcome `expired`,
  `status_changed_by = null`. `expired` is not an admin outcome.
- **Erasure (EARS-20).** One year after `closed_at`, or on an administrator's
  request: `payload = {"erased": true}`, `contact`/`subject_line`/
  `applicant_user_id` `null`, every note body `[стёрто]`, `pd_erased_at` set.
  Kind, status, outcome and times stay; no row is deleted. A second erasure is
  a no-op (`false`).
- **Support requests (EARS-32).** Both terms reach only the kinds whose
  `retention` in the kinds table is `timed`. `support` is `account-life`: the
  purge passes it by, and it stays until an erasure on request or the erasure of
  its account.
- **Account erasure (EARS-24).** `eraseApplicationsOfAccount(userId, tx)` runs
  the tombstone on every not-yet-erased application of the account in the
  caller's transaction. It is the `applications` mechanism of the ADR-0009
  design §3 matrix; the ADR-0009 erasure executor, tracked in #816, calls it.
  Until #816 lands an account-erasure request is served by the administrator
  erasure of EARS-20 on each of the subject's applications.

The purge runs one minute after boot and then every 24 hours (a release
restarts the api, so an interval alone could never fire); both steps are
idempotent conditional updates.

## Admin queue (EARS-13…EARS-17)

`platform_admin` in the 011 admin session with the second factor, CSRF on the
mutations (the global admin guards, before validation); the 012 admin problem
shape (`TaxonomyProblemFilter`, extended for the two queue codes).

- `GET /v1/admin/applications?kind&status&cursor&limit` — `{ items, nextCursor, kinds }`,
  newest first by `(submitted_at, id)`; the cursor is opaque (microsecond
  keyset, `400 CURSOR_INVALID` otherwise). `teamNotified` is `false` for any
  team notice that is not `sent` («Команда не уведомлена»). `kinds` is the
  kinds table's `{ kind, label, filterLabel }`: rows carry `label`
  («Инвестор»), the «Вид» filter offers `filterLabel` («Инвесторы»).
- `GET /v1/admin/applications/{id}` — the labelled fields, the consent (`null`
  for `support`), the notice outcomes, the applicant (an author's account read LIVE: current
  display name, email, phone — never copied), the notes oldest first, the
  subject's other applications; `ETag: W/"<version>"`; unknown id `404`.
- `POST …/{id}/status` — `Idempotency-Key` + `If-Match`; `{ status, outcome? }`;
  only `new → in_review`, `new → closed`, `in_review → closed`, otherwise
  `409 APPLICATION_TRANSITION_NOT_ALLOWED`; outcome exactly on `closed`
  (`400`); stale `412`. Stores the actor (`users.id`) and the time.
- `POST …/{id}/notes` — `Idempotency-Key`; `{ body }` trimmed 1–2000; append
  only. An erased application takes no note (`409 ALREADY_ERASED`): a note
  written after the erasure would never be erased.
- `POST …/{id}/erase-personal-data` — `Idempotency-Key`; the EARS-20
  tombstone (`eraseApplication`) in any status; a second call
  `409 ALREADY_ERASED`.

Every command locks the row, writes in the request audit context (the 010
row carries the administrator) and completes its `idempotency_keys` record
in the same transaction; the two `409`s are stored for replay.

## Audit

Both tables carry the 010 capture trigger; `payload`, `contact`,
`subject_line` and `application_notes.body` are in `AUDIT_PD_COLUMNS` and
`audit_pd_columns()` (migration `0073`), so the ledger records them as
`{masked: true}` (EARS-25).

## Adding a kind (the 034 seam)

Extend `APPLICATION_KINDS` in `@ds/schemas`, add the kind's entry to
`APPLICATION_KIND_TABLE` (its admin `label` and «Вид» `filterLabel` too),
widen `applications_kind_check` in a migration, and add the kind's entry to
`APPLICATION_ADMIN_VIEWS` (its labelled fields and contact for the admin
detail) and the kind's intake. Choose its `retention`: `timed` puts it under the
two yearly terms of the purge, `account-life` leaves it until an erasure. A kind
without an intake sets `intake`, the consent fields and `receiptTo` to `null`;
every kind but `support` must name its consent (`applications_consent_check`).
Storage, erasure and audit need no change.

## Notifications (EARS-11, EARS-12)

`application-notices.ts` runs after an intake commits a NEW row (a replay sends
nothing), off the response path — no send, lookup or record failure changes the
intake's answer. It sends, once each:

- the **team notice** (`team-channel.ts`) — one message to the team's Mattermost
  channel «DS Лиды» through the incoming webhook
  `ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL`: the kind label, the Moscow submission
  time and the admin detail link. One attempt, 5 seconds. Outcome `team_notice`:
  `sent`, `failed` (any non-2xx answer, a timeout, an unreachable or malformed
  address, or a link that could not be built), or `skipped` while the variable is
  unset. The URL is the credential: no log line or error carries it. A test binds
  `test/setup/team-channel.ts`; a local api run must not have the real value set;
- the **receipt** «Заявка получена» (`applicationReceiptMessage` through the mailer chain's failover, the owner's
  Stage-A copy on #4029) to the kind's `receiptTo` recipient — the account
  email for `author` and `clinical_case`, the contact's `email` for `investor` (`contact-email`).
  Outcome `receipt_notice`: `sent`, `failed`, or `not_applicable` for a kind
  without a receipt (`partnership`).

Neither builder takes the application: no topic, name, company or contact can
reach the channel or the receipt (033-design decisions 8, 19). Links come from
`ACADEMY_PUBLIC_ORIGIN` at send time: the receipt links `/projects` on it, the
team notice `/applications/<id>` on its `admin` sibling host
(`academy.doctor.school` → `admin.doctor.school`, `academy-<slot>.…` →
`admin-<slot>.…`). An outcome that could not be recorded stays `pending`, which
the admin list marks «Команда не уведомлена» like `failed` and `skipped`.

## Sibling slices

Notifications (EARS-11, EARS-12) — #4029 (above); admin queue API (EARS-13…17,
EARS-20 action; above) and its «Заявки» screens — #4030; the «Подать заявку»
page and `GET /v1/me/applications` — #4031; the home form re-pointed at the
partnership intake and the file store retired — #4032 (its portal slice); the
partnership intake retired — #4325; the browser journeys — #4034; the
clinical-case intake — #4816.
