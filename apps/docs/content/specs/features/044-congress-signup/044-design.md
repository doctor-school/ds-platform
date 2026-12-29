---
title: "044 — Congress sign-up (Design)"
description: "Intake cascade over the shared 003 account engine, passwordless IdP user creation, answers and mail-outcome storage on the registration row, consent versioning, the event-registrar authorization boundary and its event binding, and the roster and registration-desk projections."
slug: 044-congress-signup
lang: en
---

# 044 — Congress sign-up (Design)

Requirements: [`044-requirements-en.md`](./044-requirements-en.md) · PRD: [`044-product.md`](./044-product.md).

## Transport boundary

The API has no CORS and gains none. The congress site's own nginx terminates the participant's request and proxies `/api` to the platform API, so the browser only ever talks same-origin to the site. Two consequences the implementation must honour:

- The site's nginx egress address enters `TRUSTED_PROXIES` (`apps/api/src/config/trust-proxy.ts:97-120`). Fastify's `trustProxy` walks `X-Forwarded-For` right-to-left and stops at the first untrusted hop; without this entry the rate-limit key (`apps/api/src/auth/rate-limit/rate-limit.types.ts:57-62`) collapses to the proxy address and the per-IP window becomes a global cap on the whole congress site. The intake scope raises that window from the platform default of 20 submissions per 15 minutes (`DEFAULT_RATE_LIMIT_THRESHOLDS.perIpPer15Min`, `apps/api/src/auth/rate-limit/rate-limit.types.ts:34`) to **60 per 15 minutes per client address**: congress participants register in bursts from a shared clinic or venue NAT address, and every one of those submissions still has to pass the captcha, so the captcha — not the window — is the bot bound here.
- Bot protection is per-route opt-in: the global guard no-ops unless the handler carries `@BotProtected` (`apps/api/src/bot-protection/bot-protection.guard.ts`), and the SmartCaptcha provider reads the token from the `x-smartcaptcha-token` header or the `captchaToken` body field. The intake route declares the decorator explicitly; a rejection throws the generic exception that discloses no reason.

## Registration window

The window is two instants — an opening and a closing one — held as two REQUIRED env keys of the API, `CONGRESS_SIGNUP_WINDOW_OPENS_AT` and `CONGRESS_SIGNUP_WINDOW_CLOSES_AT`, validated next to the other 044 keys in `congress-signup.config.ts`. Configuration rather than code constants because the instants differ per environment: a dev stand and a stage slot each need a window that is open right now for the intake to be exercisable at all, production carries the owner's real dates (2026-10-01 00:00 Europe/Moscow for the opening; the closing date-time is a launch input on #2292), and moving a date the owner approved must not cost an API release. Each value is an ISO-8601 date-time that states its own offset — an offset-less string is refused rather than guessed, because the API runs in UTC and the congress is in Moscow — and the close must be strictly after the open. The pair fails CLOSED: unset, unparseable or inverted refuses the submission through the same generic refusal a missing event id produces, before any side effect, rather than through a window refusal that would announce an opening instant the deployment does not have. There is still deliberately no settings row and no admin screen: a second event needing its own window is the point at which the env key becomes data, and until then a stored window would be a schema, a migration and an admin surface carrying exactly one value (`DEBT.md`, 2026-09-21).

The check is the first thing the intake handler does once the endpoint's guards (`@BotProtected` captcha verification, the rate limiter) and request validation have let the submission through — before the account lookup and before any write — so that a submission outside the window cannot create an account, a registration, a consent row or an email under any branch. Its refusal carries a machine-readable state, `not-yet-open` (with the opening instant, so the caller can render the date) or `closed`, and that refusal is identical for every submitter: it is a property of the clock, never of the submitted email, so it opens no enumeration channel.

Enforcement lives in the API; the congress site only displays the two states. Before the opening instant it renders «Регистрация откроется ДД.ММ в ЧЧ:ММ (мск)» and after the closing instant «Регистрация на конгресс закрыта», in both cases with no form at all — the API refusal is the backstop for a stale page or a direct call, not the participant's normal experience. The dates the site displays and the API's two configured instants are the same instants; keeping them equal is a launch check on #2292, because they live in two repositories — and in the API's case in a deployment env file rather than in a release.

Scope is decided, not open: the window governs the public congress-site intake endpoint only. The signed-in platform path (EARS-16) is deliberately not bound by it and continues to follow the event's own registration rules. The window is also the only bound on intake: no capacity cap, no seat count, no waiting list.

## Contact-phone normalisation and the possible-duplicate derivation

The submitted contact phone is kept twice on the registration's answers: exactly as the participant typed it, and in a normalised form — a leading `+7` or `8` unified to one form, spaces, brackets and dashes stripped (`normaliseContactPhone`, `packages/schemas/src/congress/contact-phone.ts`). The normalised form is the comparison key of the «возможный дубль» marker and the only value the admin API returns as `phone` (roster row, participant card, 046 submission card); the admin renders it through `formatContactPhone` in one format — `+7 (XXX) XXX-XX-XX` for a Russian number, plain E.164 otherwise (EARS-36). The typed value is stored and never displayed. Neither value ever reaches `users.phone`, which is UNIQUE and a login identifier (`packages/db/src/schema/users.ts:29-101`); an unverified typed phone there would either refuse the registration or attach it to the wrong account.

The «возможный дубль» marker is **derived at read time**, not stored: the roster query groups the event's registrations by the normalised phone and marks every registration whose normalised phone is shared by at least one other registration of the same event. Two consequences follow, and both are the reason for the choice. When the team removes one of the sharing registrations through its manual deletion-on-request, the survivor stops being marked with no write and no sweep — a stored flag would have to be recomputed by someone. And a registration with no answers payload (the platform-origin path, EARS-16) has no contact phone at all, so it falls out of the grouping and is never marked.

The marker changes nothing about intake: submissions sharing a phone are accepted exactly like any other, with the same identical success response of EARS-7. A refusal or any hint of a shared phone would both break that response identity and leak that some other person registered with that number.

## Name-answer normalisation

The surname, first name and patronymic are normalised in the intake contract itself (`packages/schemas/src/congress/name-answer.ts`, applied by `congress-signup.schema.ts` to those three fields and no others): surrounding whitespace removed, every internal whitespace run collapsed to one space, and each segment capitalised, where a segment ends at a space, a hyphen or an apostrophe — « иван » becomes «Иван», «анна-мария» becomes «Анна-Мария», «ПЕТРОВ» becomes «Петров». These answers are read by an organiser off the roster and the participant card, and `users.display_name` of EARS-4 is derived from them, so the casing a phone keyboard happened to produce is noise rather than evidence.

Server-side rather than an input mask on the congress site, for two reasons. The intake endpoint is public and accepts any well-formed body, so site JavaScript is not part of the trust boundary — a mask would be a suggestion, not a guarantee. And a mask fights the participant mid-word while they are still typing their own name, which is the one field where that is least welcome. The congress site may mirror the same rule on blur as a courtesy; the contract does not depend on it.

Unlike the contact phone above, only the normalised value is stored: there is no comparison job here, and keeping both would give the roster two spellings of one name to choose between. The transform is therefore **idempotent** by construction, and has to be — `answerFields` validates the stored `registrations.answers` column with the very declaration that validates the intake request, so the normalisation runs again on every read-back of a row it already normalised. The bounds are re-checked on the normalised value, so a name that survives `.min(1)`/`.max()` on intake can never fall outside that shape on read. `workplace`, `city` and `region` are deliberately left alone: institution and place names («НМИЦ им. В. А. Алмазова», «Ростов-на-Дону») do not obey a two-rule capitalisation pass, and corrupting them would be worse than uneven casing.

## Intake cascade — new account

```mermaid
sequenceDiagram
    autonumber
    participant V as Participant browser
    participant N as Congress-site nginx (/api proxy)
    participant A as apps/api intake handler
    participant C as SmartCaptcha
    participant I as IdP (Zitadel)
    participant D as Postgres
    participant M as Mailer

    V->>N: POST /api/... (answers + consent + captcha token)
    N->>A: same-origin proxy, X-Forwarded-For = participant
    A->>C: verify(token, action, forwarded ip)
    C-->>A: ok
    A->>A: Zod validate (packages/schemas), specialty = taxonomy id | other
    A->>A: registration window check (first thing the handler does; before any side effect; refuses not-yet-open / closed)
    A->>I: create human user WITHOUT credential
    I-->>A: subject id (the address was unknown)
    A->>D: BEGIN
    A->>D: upsert users on zitadel_sub (sub, email, guest role, prefilled display name)
    A->>D: insert registrations (user, event, answers)
    A->>D: insert consent_records (congress personal-data purpose, version)
    A->>D: COMMIT
    A-->>V: generic success (shape/status/timing identical to existing-account path)
    A-)M: dispatch confirmation email (off the response path)
    M-->>A: sent
    A->>D: update registration mail outcome = sent, at = now
```

## Intake cascade — existing account

```mermaid
sequenceDiagram
    autonumber
    participant V as Participant browser
    participant A as apps/api intake handler
    participant I as IdP (Zitadel)
    participant D as Postgres
    participant M as Mailer

    V->>A: POST intake (same shape)
    A->>I: create human user WITHOUT credential
    I-->>A: the address is already known + its subject id
    A->>D: BEGIN
    A->>D: select users.id where zitadel_sub = subject id
    alt mirror row present
        Note over A,D: taken as is — no displayName, phone, role or updated_at write (EARS-6)
    else mirror row absent (IdP↔mirror divergence)
        A->>D: insert users (sub, email, guest role) — heals the divergence (EARS-19)
    end
    A->>D: insert registrations (user, event, answers) ON CONFLICT (user_id,event_id) DO NOTHING
    alt published consent version differs from the recorded one
        A->>D: insert consent_records (new acceptance row)
    else same version already recorded
        Note over A,D: no second consent row
    end
    A->>D: COMMIT
    A-->>V: the SAME generic success body and status
    alt registration was newly inserted, or its recorded outcome is failed
        A-)M: dispatch confirmation email
    else outcome already sent
        Note over A,M: no second email
    end
```

Both paths ask the IdP to create the account FIRST and learn from its answer which branch they are on; there is no prior lookup by email, so the two diagrams differ only after that one hop. From `BEGIN` onwards they run the SAME callback in the same audited transaction — which is what makes the written state and the response identical by construction rather than by two code paths agreeing. The response the participant observes is byte-identical in shape and status.

The remaining leak is latency: the new-account branch really does create a user in the IdP, and the existing-account branch does not. That difference is closed at the route, not inside the handler — the intake carries a route-specific timing floor (`CONGRESS_SIGNUP_TIMING_FLOOR_MS`, default one second) that both branches are padded to, so the wire time no longer answers «does this address already have an account?». The platform-wide 40 ms auth-door floor is far below either branch and would pad neither.

## Mail failure

```mermaid
sequenceDiagram
    autonumber
    participant A as apps/api intake handler
    participant D as Postgres
    participant M as Mailer

    A->>D: COMMIT (account + registration + consent)
    A-->>A: HTTP response already returned
    A-)M: dispatch confirmation email
    M--xA: ChannelRejection after failover
    A->>D: update registration mail outcome = failed, at = now
    Note over A,D: the registration is NOT rolled back and NOT retried on a schedule
    Note over A: recovery = the participant resubmits the form; the idempotent path re-sends
```

The existing mailer throws a typed rejection only to a caller that awaits it (`apps/api/src/mailer/smtp-mailer.ts:207-244`); the 003 auth callers deliberately never await on the response path (`auth.service.ts:550-556`, `:618-628`). 044 keeps that isolation but, unlike 003, does not merely log: the outcome becomes a column on the registration row so the registrar sees it in the roster and the resubmission path has something to decide on. No outbox, no scheduled sweep — the recovery mechanism is the participant resubmitting, which the `(user_id, event_id)` uniqueness already makes safe.

The mail's «{место}» has no column to come from: `events` carries a title and a start instant, not a venue, and 044 adds no admin-editable settings. The venue is therefore a per-deployment constant of THIS congress, exactly as the registration window is — a fourth allow-listed key, `CONGRESS_SIGNUP_EVENT_VENUE`, validated beside the event id and REQUIRED: a missing value refuses the intake generically rather than sending a confirmation with a blank place. «{дата}» is `events.starts_at` rendered in `Europe/Moscow`, the zone the congress, the organiser and the audience are all in; rendering an instant in the server's local zone would shift an owner-approved date the day the API runs anywhere else.

**Production amendment (2026-10-19, #2517).** The paragraph above is the running-production baseline. After the amendment the mail's «{место}» is the registered event's own venue, `events.venue` — the optional «Место проведения» field of the admin event form (free text up to 300 characters, trimmed; an emptied field stores null), so an administrator's change reaches the next email with no deployment (044-requirements, «Production amendment — the venue comes from the event»). It is read on the same hop as the event's title and start instant, before any account is created, and REQUIRED for a congress event: a null or blank venue of the configured event refuses the intake generically rather than sending a confirmation with a blank place. Migration 0049 adds the column and sets the production congress event's venue, so production never meets that refusal after the deploy. The allow-listed key `CONGRESS_SIGNUP_EVENT_VENUE` is removed from the deployment environment; `CONGRESS_SIGNUP_EVENT_DAYS` (Registration and mail state, `registration_attendance`) stays a per-deployment key validated beside the event id alone. «{дата}» is unchanged.

## Registration and mail state

```mermaid
stateDiagram-v2
    [*] --> Absent
    Absent --> Registered: intake committed (account + registration + consent)
    Registered --> Registered: repeat submission (ON CONFLICT DO NOTHING)

    state Registered {
        [*] --> MailPending
        MailPending --> MailSent: dispatch succeeded
        MailPending --> MailFailed: dispatch rejected after failover
        MailFailed --> MailSent: resubmission re-dispatch succeeded
        MailFailed --> MailFailed: resubmission re-dispatch rejected again
        MailSent --> MailSent: resubmission (no second email)
    }

    note right of Registered
        Registered is terminal for this feature:
        no edit, no delete surface (owner decision).
        Deletion on request is a manual, out-of-band action.
    end note
```

## IdP acceptance of a credential-less human user

`IdpClient.createUser` types `password: string` as mandatory (`apps/api/src/auth/idp/idp.types.ts:84`, port at `:279`), and the Zitadel adapter always nests a `password` inside the `human` body of `POST /v2/users/new` (`apps/api/src/auth/idp/zitadel.idp.ts:302`, body at `:316-341`). No code path constructs the human without it, and no bulk-import or Academy path creates a credential-less user today — so 044 adds the first one: the input type gains a passwordless variant and the adapter omits the `password` member entirely (not an empty string) for that variant. The adapter's existing placeholder `givenName`/`familyName` fabrication (`:325-341`) is replaced on this path by the submitted surname and first name, which 044 actually collects.

Whether our Zitadel configuration accepts a human user created with no credential — and whether such a user can subsequently complete the verification-code path and then log in by one-time code — is an environment fact, not a code fact, and is settled by a live check against the dev-stand IdP rather than assumed.

Evidence: live dev-stand check 2026-09-21 — `POST /v2/users/new` with the adapter body minus `human.password` → 200, user `USER_STATE_ACTIVE`; probe user deleted. The vendor API reference marks the `password` oneof as required in error (zitadel/zitadel#12699).

> **Production amendment — sign-up hands back a sign-in reference (2026-10-06, #2626).** The accepted sign-up response also carries `handoff` (EARS-39); its format, redemption and sequence are in `003-design.md`, «Congress hand-off».

## First platform entry

> **Production amendment — the sign-in host (2026-10-21, [#3006](https://github.com/doctor-school/ds-platform/issues/3006)).** The storefront `/login?method=code&returnTo=/account/congress` and `/login?method=code&handoff=<ref>&returnTo=/account/congress` are entries that render no form: each stores `/account/congress` as the return path of an interactive transaction, carries `method` (and `handoff`) only in the server-held entry intent, and redirects as the doctor client to the sign-in host, which renders the doctor storefront's code step and redeems the reference once for that intent; the callback lands on `/account/congress`. A sign-in-host session of the participant's own account passes with no form and no code; one of another account is not used, and the accepted code replaces it, ending its storefront sessions on both storefronts. Requirements: EARS-14 amended — entry, EARS-39 amended, EARS-40 (044 «Production amendment — the sign-in host»); mechanism: `003-design.md` → «Production amendment — the sign-in host and one sign-out on both storefronts», «Entry intent».

> **Production amendment — one email code (2026-10-02, #2552 / #2553).** The two paragraphs below describe the deployed baseline. Target: the first entry is «email → code» through 003 EARS-41 — the sign-in code request for the unverified congress account mails the verification code in the sign-in code mail (003 EARS-34 amended), and submitting it on the one code step verifies the address and establishes the session in the same BFF operation (Zitadel email verify, then a `returnCode` `otp_email` challenge armed and completed server-side; `003-design.md`, production amendment of the same date). There is no separate «verify, then log in» step and no eight-cell step. Entry from the congress site is `/login?method=code&returnTo=/account/congress` (003 EARS-43); the confirmation letter carries no link (046 EARS-15 amended).

Email-OTP login is not a verification mechanism. For an email-unverified account the port silently re-issues the verification code instead of an `otp_email` login code, and the synchronous acknowledgement is identical for verified, unverified and nonexistent addresses (`apps/api/src/auth/auth.service.ts:216-239`); a successful OTP login never flips `email_verified` — the only writers are the dedicated verify path (`:684`) and password-reset completion (`:413`).

So the congress account's first entry is the existing verification-code path: the participant requests a code for the email they typed, enters it, `email_verified` flips, and from then on the existing email-OTP login works. This is exactly the owner's «Укажешь чужую — не попадёшь»: address ownership is proven the first time the platform is actually used, and nothing gates the sign-up itself. 044 introduces no parallel verification flow — the endpoints are the ones 003 already ships.

## Data model

```mermaid
erDiagram
    users ||--o{ registrations : "has"
    users ||--o{ consent_records : "granted"
    events ||--o{ registrations : "collects"
    specialties_minzdrav ||--o{ registrations : "referenced by answers.specialtyId"

    users {
        uuid id PK
        citext email UK
        text zitadel_sub UK
        text phone UK "never written by 044"
        text display_name "prefilled on a NEW account only"
        bool email_verified "flipped by the verify path, not by OTP login"
        text role
    }

    registrations {
        uuid id PK
        uuid user_id FK
        uuid event_id FK
        timestamptz registered_at
        jsonb answers "NEW - null for platform-origin rows; carries the phone as typed and normalised"
        text confirmation_mail_status "NEW - sent | failed; null until dispatched"
        timestamptz confirmation_mail_at "NEW"
        bool account_created_by_intake "NEW - null for platform-origin rows"
        text record_status
    }

    consent_records {
        uuid id PK
        uuid user_id FK
        text purpose "NEW value: congress personal-data"
        text version "publication date + sha256 of the published text"
        timestamptz captured_at
    }

    specialties_minzdrav {
        uuid id PK
        text code UK
        text name UK
        bool is_other "the «Другое / не медицинский работник» row"
    }
```

**`registrations.answers`** (`packages/db/src/schema/registrations.ts:42-93` gains the column) holds surname, first name, optional patronymic, the contact phone both as typed (stored, never displayed) and normalised (compared and displayed), email, specialty reference (a `specialties_minzdrav` id or the `is_other` row), workplace, city and region. The shape is owned by a Zod schema in `packages/schemas` — the same schema validates the intake request, so the column can never hold a shape the API would reject. The column is nullable because the platform-origin path (a signed-in doctor registering from the feed) writes no answers; the roster renders those rows from the account's profile and leaves a cell empty where the profile has no value.

**`registrations.confirmation_mail_status` / `_at`** make the send outcome a queryable fact rather than a log line, which is what lets the roster show it, the roster filter on it and the resubmission path decide whether to re-send. The `failed` write is conditional on the row not already reading `sent`, so two overlapping dispatches cannot downgrade a delivered email.

**`registrations.account_created_by_intake`** records which of the two account paths this registration was taken on, written inside the account transaction and frozen at the first submission alongside the answers. It exists because the confirmation email's paragraph — «для вас создан аккаунт» or «регистрация добавлена в ваш аккаунт» — is a fact about the first submission and not about the state of the IdP when a dispatch happens to run: after a failed send the participant resubmits, the account now exists, and a variant derived from that later call would send the existing-account text to someone whose account the intake had created. Nullable, and `NULL` is the platform-origin row: no intake ran, no confirmation is owed, no paragraph has to be chosen.

**Production amendment (2026-09-24, #2369).** The paragraph rationale above is the running-production baseline. The product owner removed the account paragraph and the «Войти» action from the confirmation email (044-requirements, «Production amendment — confirmation email copy»): every participant now receives one copy, and the email takes no input from the account path. `registrations.account_created_by_intake` is audit-only after this change — it still records, frozen at the first submission, which account path the intake took, for the roster and for audit, and neither the confirmation email nor its re-send reads it. The column, its nullability and its write are unchanged.

**Production amendment (2026-10-02 / 2026-10-06, #2557 / #2634).** The confirmation email carries no action, link, button or URL — the 2026-09-29 link «Подать материалы в кабинете» (#2385) is removed — for the site form and the desk alike; the account paragraph stays removed and the email still takes no input from the account path. One line tells in text where the cabinet entry is: «Подать материалы — устные и постерные доклады, тезисы — можно в личном кабинете. Как войти: на сайте Конгресса orthobio.ru в разделе «Участникам» найдите «Как подать материалы» и нажмите «Войти в кабинет».», `orthobio.ru` as plain text. The api reads no storefront origin for it. The handler is 046 EARS-15 amended (044-requirements, «Production amendment — first entry by one email code»).

**`consent_records`** stays append-only and immutable (`packages/db/src/schema/consent-records.ts:26-36`): every acceptance is its own row, and the version is server-stamped exactly as the doctor-storefront door stamps its own purposes (`doctor-register.service.ts:38-63`), never taken from the caller. The new purpose constant joins the closed list in `@ds/schemas`; the DB column stays free text.

**Production amendment (2026-09-25, #2377) — registration desk data.** The product owner added a registration desk (044-requirements, «Production amendment — congress registration desk»). The model above is the running-production baseline; the desk adds three facts and one binding, all in audited tables so spec 010 supplies who and when:

```mermaid
erDiagram
    registrations ||--o{ registration_attendance : "marked on"
    users ||--o{ event_role_grants : "holds"
    events ||--o{ event_role_grants : "scopes"

    registration_attendance {
        uuid registration_id PK "FK registrations, part of PK"
        date day PK "one of the congress days, part of PK"
        bool present
    }

    event_role_grants {
        uuid id PK
        uuid user_id FK
        text role "event-registrar; later the partner role (#2379)"
        uuid event_id FK
    }
```

- **`registration_attendance`** — one row per `(registration_id, day)`, `present` toggled in place; no row means «not marked». Rows were chosen over a jsonb map on `registrations` because (1) the 010 trigger `audit_row_change()` records a row-level before/after diff, so a per-day row makes each audit entry name exactly one day's mark and its actor, where a jsonb document would log the whole map on every tick; (2) two desk registrars marking the same participant on different days write different rows and cannot lose each other's update, where a jsonb read-modify-write can; (3) the per-day «присутствие» filter is a plain `EXISTS` on an indexed key rather than a jsonb path predicate. The table carries no author or time column — that is the 010 audit ledger's job, and the card reads the mark history from it. The allowed days are `CONGRESS_SIGNUP_EVENT_DAYS` (`2027-04-23,2027-04-24`), a fifth allow-listed per-deployment key beside the event id and the venue, REQUIRED and validated at boot, exactly as the venue is: congress days are a fact of this congress, not an admin setting.
- **`registrations.intake_origin`** — `site` | `desk` | `platform`, `NOT NULL DEFAULT 'platform'` with a check constraint over the three values. The intake use-case writes `site` for the congress-site form and `desk` for manual registration; the signed-in platform path (EARS-16) writes nothing and takes the default. `NULL` is not a state: every row written before this column exists would otherwise read as one origin regardless of where it came from, and the site intake is live. The same migration therefore adds the column nullable, backfills `site` where `answers IS NOT NULL` (only the site intake has ever written answers) and `platform` for every remaining row, and only then sets the default and `NOT NULL`. The backfill runs outside an API request, so the 010 trigger records it as `db-direct`. The card shows the origin; the roster does not.
- **`consent_records.origin`** — nullable; `paper` for a consent the registrar recorded from a paper form at the desk, `NULL` for a consent the subject gave online (every existing row). The table stays append-only and PD-free; purpose and version are unchanged, so a paper consent is the same accepted text, just captured differently.
- **`event_role_grants`** — the binding of an event-scoped role to one event, unique per `(user_id, role)` for `event-registrar`. A platform table was chosen over Zitadel role or user metadata because (1) the event id is platform data with a real foreign key to `events`, which IdP metadata cannot hold; (2) the authorization check reads it in the same request transaction as the data it guards, with no IdP round trip and no custom token claim to maintain; (3) a grant is itself an audited mutation, so 010 records who bound whom and when; (4) the future partner role (#2379) and the grants screen (#2378) write the same table instead of a second mechanism. This is ADR-0001 §1's hybrid RBAC as written: the coarse role stays in the IdP claim, the resource binding lives in the platform. Until #2378 ships, a grant is inserted by the tech lead on the product owner's request; that write runs outside an API request, so 010 honestly records it as `db-direct`.

**Production amendment (2026-12-21, #4921) — whose days.** «The allowed days are `CONGRESS_SIGNUP_EVENT_DAYS`» in the list above is the running-production baseline and now holds only for the configured congress (`CONGRESS_SIGNUP_EVENT_ID`). Any other event has its own Moscow calendar days, computed from `events.starts_at` and `events.duration_min` at read time and stored nowhere, so a rescheduled event gets its new days at once. A mark standing on a day it no longer has stays in `registration_attendance`; the roster row and the card return it after the event's days with `former: true`, and the same `PUT … { present: false }` clears it through the same transaction, so 024 `syncOffline` counts the marks that are left. After the clear the roster row drops the day, while the card still returns it with `present: false` and its history. Setting one there stays 422. `CongressAttendanceService.findEventWithDays` is the one resolver behind the roster, the presence filter, the card and the mark; the wire names (`congressDays`, `CONGRESS_DAY_UNKNOWN`) are unchanged. Requirements: «Production amendment — attendance on the event's own days»; verification: V-41 and V-42.

**Production amendment (2026-12-29, #2547 / #4986) — whose zone.** The days of the paragraph above are counted in `events.venue_time_zone` for an in-person event, and in Europe/Moscow for the other formats and for an in-person event without a city. `eventMoscowDays` (`apps/api/src/registration/event-days.ts`) takes the zone as a parameter and walks calendar days instead of steps of 24 hours, because a zone abroad may have a day of 23 or 25 hours. «{дата}» of the confirmation email comes from the shared event-time formatter with the event's zone and length.

## Specialties list endpoint

EARS-15 is realised by the public read the platform already serves: `GET /v1/public/specialties` (`apps/api/src/storefront/specialties.public.controller.ts`, 017 EARS-3, #1479) — unauthenticated, read-only, `Cache-Control: public, max-age=300`, serving every `specialties_minzdrav` row including the reserved «Другое» one. The congress site reaches it through the same same-origin nginx `/api` proxy as the intake, so 044 adds no route of its own. No build-time snapshot is produced: a snapshot baked into the congress site would drift from the taxonomy silently and would make a taxonomy correction require a site redeploy. The per-browser choice cookie (`specialty-choice.public.controller.ts:84-97`, `:136-194`) is a different surface — it remembers one selection, it does not enumerate the book.

## Authorization boundary

The role set in `apps/api/src/authz/authz.types.ts:18-27` gains `event-registrar`. Authorization reads the Zitadel project-roles claim (`zitadel.idp.ts:119`), not the `users.role` mirror, which stays a downstream projection. The `Authz` decorator on each endpoint remains the Layer-1 single source of truth, so the role's reach is expressed as matrix rows, not as scattered checks:

- the roster route → allowed for `event-registrar` and the platform administrator;
- every other endpoint → explicitly refused for a principal holding only `event-registrar`, including all mutations of the admin surface.

`apps/admin`'s access gate is binary today — one trusted role, and the nav renders seven static links with no filtering (`apps/admin/providers/access-control-provider.ts:6-41`, `apps/admin/components/app-shell.tsx:64-117`). 044 makes both role- and binding-aware (EARS-20): the admin reads the bound event id from its session projection and draws, for a principal holding only `event-registrar`, exactly one nav link — that event's roster — and for such a principal with no binding no roster link at all. The client-side gate is a projection: it decides what to draw, never what is permitted. A registrar who types another section's or another event's URL is refused by the server, and the admin simply has nothing to render.

**Production amendment (2026-09-25, #2377) — event-bound registrar.** The two-row boundary above is the running-production baseline. After the amendment `event-registrar` is bound to one event through `event_role_grants` (EARS-38). The role check stays in the `Authz` decorator (Layer 1); the event check is a second, server-side step on every desk route, each of which names its event in the path — the roster, the participant card, the attendance mark and the manual registration. The step loads the principal's grant and refuses when the path's event is not the bound one, and for the card and the attendance mark it also refuses a registration that does not belong to that event, so a guessed registration id of another event reads nothing. A principal with the role and no grant row is refused on every route except the session endpoints; the event list and every other admin section stay refused. The platform administrator bypasses the event step. In the ADR-0001 endpoint-authz matrix (`apps/api/docs/endpoint-authz-matrix.md`) the desk routes — card, attendance mark, manual registration — and the roster route, which moves from `fast-path`, are `auth_check: policy` rows without `object_attrs`: the role is necessary but not sufficient, and the classified handler enforces the event binding as the resource-scoped domain rule in-service.

## Roster projections

The roster is an HTTP route over the existing in-process `eventRoster()` read model (`apps/api/src/registration/registration.service.ts:178-181`), widened from its current PII-free `(doctor, event, registeredAt)` fact to the answers the registrar needs. It renders on `AdminDataList` (`apps/admin/components/admin-data-list.tsx:62-371`), whose query state today carries `q`, `status`, `includeRetired`, `page` and `pageSize` and no sort field at all. 044 adds sort and filter to that query state and to the server query, one pair per roster column: a case-insensitive contains-search on ФИО, место работы and email, and on телефон by digits against the normalised number (the EARS-22 phone sort key, the term normalised under the intake's `8 → 7` rule); a searchable directory selector on город and область — the bundled ОКТМО values the intake forms already offer, matched by case-insensitive equality with the stored free text, so a stored value outside the directory is simply never offered — and on специальность, matched by the `specialties_minzdrav` id the row resolves its name from (owner refinement, #2316 issuecomment-6077817101); a select on статус письма (`sent`, `failed`, `none` = never attempted); and a range of Moscow calendar days on дата регистрации, inclusive at both ends. Every filter reads the same coalesced cell expression the row projects, so a filter never disagrees with what the row or the card shows; sort accepts any of the same columns, in both directions. № is a row counter and carries neither sort nor filter. The «возможный дубль» marker joins that query state as one more server-side filter — a yes/no predicate over the read-time derivation above, composable with the search, the column filters, the sort and the page like any other. It is not an eleventh column: it is an indicator on the row — the participant card's «Возможный дубль» label as a second line under the ФИО (owner Stage-A, #2328 issuecomment-6126073287) — so the column order stays exactly the one EARS-25 fixes and only a marked row grows. The marker counts participants only: a staff account's registration is never a roster row (#2456), so it never marks one. Because sort and filter are server-side, ordering and scope hold across pages (owner-approved scope, #2287 issuecomment-5756369423: «Сортировка и фильтрация должна быть по всем полям вообще»).

**Production amendment (2026-10-19, #2518) — staff registrations are roster rows.** The sentence «The marker counts participants only: a staff account's registration is never a roster row (#2456), so it never marks one» above is the running-production baseline. A staff account's registration is a roster row by default and counts toward «возможный дубль» like any other shown row: the marker population is every shown registration. The roster query state gains one more filter, «Скрыть сотрудников» (`hideStaff`, off by default); when it is on, staff accounts' registrations leave the rows, the total and the duplicate population together, so a hidden staff row neither shows nor marks a shown row. Requirements: 003 EARS-26, production amendment 2026-10-19; verification: 044 `EARS-31.7` in `apps/api/test/congress/roster-filters.e2e-spec.ts`.

**Production amendment (2026-09-25, #2377) — desk projections.** The paragraph above is the running-production baseline. The roster now shows №, ФИО, специальность, город, телефон, дата регистрации, присутствие (EARS-37); workplace, region, email and mail status move into the card and stay in the query state as filters, so the server filter scope is unchanged and only the rendered column set shrinks. Sort narrows to the visible columns and per-day присутствие: the four moved fields stay filterable but not sortable, a recorded narrowing of «по всем полям вообще» because the card carries them per participant. The query state gains one more filter, `attendanceDay` + `present`, answered by an `EXISTS` over `registration_attendance`. The **participant card** is a separate read model keyed by registration id inside the bound event: the stored answers, `intake_origin`, consent rows (purpose, version, captured-at, origin), mail outcome, the read-time «возможный дубль» derivation, and per-day attendance joined to its 010 audit history (actor and time of each change). It opens from the row; its fields are read-only and its only control is the attendance mark. **Manual registration** is a form over the same Zod intake schema as the site, plus the required paper-consent tick; it posts to an admin route that calls the same intake use-case with origin `desk` and without the public route's captcha, rate limiter and window check, so account creation, consent stamping, idempotency and the confirmation email are the site's code path, not a copy. Where the pair is already registered, the desk response carries that registration's id so the admin opens its card — the public route's anti-enumeration shape is not needed behind an event-bound authorization. That carve-out is about this event's registration only: `registrations.account_created_by_intake` stays out of the desk response and out of the card, so neither tells the registrar whether the email had a platform account before.
