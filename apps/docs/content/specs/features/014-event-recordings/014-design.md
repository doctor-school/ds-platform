---
title: "014 — Event recordings and the archived-event page (Design)"
description: "Design for retained event_recordings, the ended-only definition of a finished event plus the separate two-state legacy broadcast lifecycle that gives pre-platform эфиры their own machine and renames the broadcast terminal state to hidden, the derived edited-over-raw projection, the two-layer public/authenticated read split that implements the login gate, the operator-dated preparing plaque, the platform-wide post-login return-to-origin mechanism, «Мои события» tabs over the registration history, and the shared event card/list/pagination unit with its URL-persisted state and facet capability."
slug: 014-event-recordings-design
status: In dev
tracker: https://github.com/doctor-school/ds-platform/milestone/12
lang: en
---

# 014 — Event recordings and the archived-event page (Design)

Requirements: [`014-requirements-en.md`](./014-requirements-en.md) · PRD: [`014-product.md`](./014-product.md) · Canvases: `design-source/event-page.dc.html` (`phase: прошло`), `design-source/unit-events-filter.dc.html`, `design-source/account-my-events.dc.html`.

Every EARS clause in the requirements carries a `wave: core | facets` tag. This design marks each section the same way, so an implementation Issue reads its layer boundaries and its wave from one place.

## 1. Architecture

014 is one vertical spanning `packages/db` (the retained `event_recordings` table, the `events.recording_expected_by` column and their migration), `packages/schemas` (the Zod/OpenAPI SSOT for recording admin commands, the source-free public projection and the authenticated playback contract), `apps/api` (admin commands, public reads, playback read, archive listing, facet reads), the generated `@ds/api-client`, `apps/admin` (the recordings panel on the existing feature-007 event detail) and `apps/portal` (the post-live page state, «Мои события», the `/webinars` tabs, and the shared list + facet units).

It adds no second content store and no new provider abstraction: the playable source reference reuses the `stream_provider` / `embed_ref` shape that `stream_config` already uses for the live room in feature 006. **[Amended 2026-12-30 ([#4988](https://github.com/doctor-school/ds-platform/issues/4988)) — uploaded recordings and copies of broadcasts lie in the private bucket, through the upload of 024; parts A and D.]**

```mermaid
flowchart LR
  ADM[apps/admin — tabbed feature-007 event detail + «Записи» tab]
  PORTAL[apps/portal — /webinars, /webinars/slug, /account/events]
  APIA["apps/api /v1/admin — platform_admin"]
  APIP["apps/api /v1/public — zero-auth reads"]
  APIU["apps/api /v1 — authenticated reads"]
  SCH[packages/schemas — Zod + OpenAPI]
  DB[(Postgres — events, event_recordings, registrations, audit_ledger)]
  TAX["012 public taxonomy reads — projects, experts, topics"]
  MEDIA[[Video provider / CDN — poster + embed source]]

  ADM -->|"attach, publish, retire; Idempotency-Key + If-Match"| APIA
  APIA --> SCH
  APIP --> SCH
  APIU --> SCH
  APIA --> DB
  APIP --> DB
  APIU --> DB
  PORTAL -->|announcement, tabs, listing| APIP
  PORTAL -->|playable source, my-events| APIU
  APIP -.->|facets wave| TAX
  APIU -->|embed ref only| MEDIA
  PORTAL -->|poster + player| MEDIA
```

The single hard boundary in this design is the one drawn by the login gate: **`APIP` never emits a playable source.** That is a contract fact, asserted on the response body, not a rendering rule in the portal.

### 1.1 «Finished» is one state

Every 014 rule keyed on «finished» reads `EventLifecycleState = ended` on a `platform` event and nothing else; on a `legacy` event it reads `in_archive` (§3.1). `hidden` — the broadcast terminal state renamed from `archived` by EARS-28 — is deliberately excluded: it renders as a notice with no CTA, absent from every public listing (`004-design.md` visibility policy, owner variant «а»). So is `cancelled` — the terminal state a cancelled event takes from `draft` or `published` through `CancelEvent` (007 EARS-17), never through `hidden`. Treating either as post-live would hand a player to a broadcast that never happened and would contradict a merged contract. 014 therefore supersedes no 004 clause; the requirements carry the full state table. **[Amended 2026-12-01 ([#4412](https://github.com/doctor-school/ds-platform/issues/4412), [#1814](https://github.com/doctor-school/ds-platform/issues/1814)) — no `published → hidden` route was ever defined or built; a cancelled event is the state `cancelled` (`published → cancelled`, 007 EARS-17), which is not finished either and never gets a player. See [007 «Amendment — 2026-12-01»](../007-event-admin-minimal/007-design.md).]**

That leaves one real gap, which §3.1 closes with a second lifecycle: the platform's own `ended` is unreachable for a broadcast the platform never hosted — `ended` sits behind `OpenRoom` + `CloseRoom`, so every эфир held before features 006/007 existed could never become finished and its recording could never be published. Such an эфир is not a platform event pushed into `ended` by a backfill command; it is a `legacy` event with its own two-state machine.

## 2. Data model (`wave: core`)

```mermaid
erDiagram
  events ||--o{ event_recordings : "has (RESTRICT)"
  events ||--o{ registrations : "has"
  events ||--o| stream_config : "live room (006)"

  events {
    uuid id PK
    text slug UK
    event_lifecycle_state state
    timestamptz starts_at
    date recording_expected_by "NEW — nullable, operator-set"
  }
  event_recordings {
    uuid id PK
    uuid event_id FK "RESTRICT"
    recording_kind kind "edited | raw"
    stream_provider provider
    text embed_ref
    text poster_ref "nullable"
    integer duration_sec "nullable"
    recording_status status "draft | published | retired"
    timestamptz first_published_at "nullable, set once"
    timestamptz deleted_at "nullable"
    integer version "monotonic"
    timestamptz created_at
    timestamptz updated_at
  }
```

- New enums: `recording_kind ('edited','raw')`, `recording_status ('draft','published','retired')`.
- Partial unique index — the LD-1 at-most-one-per-kind rule, written so a retired row frees the slot:
  `CREATE UNIQUE INDEX event_recordings_event_kind_active_uniq ON event_recordings (event_id, kind) WHERE deleted_at IS NULL;`
- Read index for the projection and the listing badge:
  `CREATE INDEX event_recordings_event_published_idx ON event_recordings (event_id, kind) WHERE status = 'published' AND deleted_at IS NULL;`
- `events.recording_expected_by` is a `date`, not a timestamp: the plaque promises a day, and a timezone-bearing instant would invite a false precision the operator never entered.
- `event_id` is `RESTRICT` / `NO ACTION` per ADR-0003 §3.6. No 014 path issues `DELETE`.
- The table joins feature 010's generic audit trigger; there is no 014-specific audit table and no technical-table exclusion.

**Migration order.** One migration adds the two enums, the table, both indexes and the `events` column. It is additive and backward-compatible: existing event reads are unaffected until the projection ships, so the schema Issue can land ahead of the API Issue without a partial-deployment hazard.

## 3. Recording lifecycle (`wave: core`)

```mermaid
stateDiagram-v2
  [*] --> draft : AttachRecording (kind slot free)
  draft --> published : PublishRecording (event state = ended)
  published --> draft : UnpublishRecording
  draft --> retired : RetireRecording
  published --> retired : RetireRecording
  retired --> draft : RestoreRecording (kind slot free again)
  note right of published
    first_published_at set once here.
    Unpublish / retire / restore never clear it.
  end note
  note left of retired
    deleted_at set. Row retained and
    addressable; the (event_id, kind)
    slot is released.
  end note
```

Refusals:

| Attempt                                                                      | Result                                                                                                             |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Attach a kind that already has a non-retired row                             | 409 `RECORDING_KIND_OCCUPIED` naming that row                                                                      |
| Publish while a `platform` event is `draft`, `published`, `live` or `hidden` | 409 `EVENT_NOT_FINISHED` — publishing requires exactly `ended`; on a `legacy` event the gate does not apply (§3.1) |
| Restore while the kind slot is taken by another row                          | 409 `RECORDING_KIND_OCCUPIED`                                                                                      |
| Any transition not on the diagram                                            | 409 `INVALID_TRANSITION`                                                                                           |
| Stale `If-Match`                                                             | 412 `PRECONDITION_FAILED`, no mutation                                                                             |
| Any Delete attempt                                                           | No route exists — 404 from the router, never a soft delete                                                         |

### 3.1 The `legacy` broadcast lifecycle (`wave: core`)

Feature 007's transition set is closed and server-enforced, and `ended` sits behind `OpenRoom` + `CloseRoom`. An эфир held before features 006/007 existed never passed through the platform's room, so it can never legally reach `ended` — and under the §3 publish gate its recording could never be published. That is not an edge case: it is the launch content of the archive.

014 does **not** loosen the guard and adds no edge to 007's machine. The owner rejected that model on 2026-09-02, before it reached production: «Трансляция не может пройти вне платформы. […] у них же должен быть отдельный жизненный цикл, а не развилка из двух вариантов в одном ЖЦ.» and «сам дизайн жизненного цикла неправильный. Если это эфир, который прошёл ДО запуска платформы, то зачем там кнопка "Выйти в эфир"? Для него должен быть другой жизненный цикл!». Instead, a **second lifecycle** stands beside 007's, selected by a discriminator.

**The discriminator.** `events.origin: platform | legacy` is set once at creation and rejected by every update path (EARS-23). It picks the machine and never changes; no command moves an event between machines, and no event ever holds a state of the other machine.

**Machine 1 — `platform` (feature 007, unchanged by this design):**

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> published : PublishEvent (007)
  published --> live : OpenRoom (007)
  live --> ended : CloseRoom (007)
  ended --> hidden : HideEvent (007 — renamed from ArchiveEvent by EARS-28)
  %% Amended 2026-12-01 (#4412, #1814): this edge was never built; a cancelled event goes published --> cancelled (007 EARS-17).
  draft --> cancelled : CancelEvent (007 EARS-17)
  published --> cancelled : CancelEvent (007 EARS-17 — cancelled / never aired)
```

**Machine 2 — `legacy` (this design), the owner's shape verbatim, «два состояния — "Архивирован" (отображается в Архиве) и "Скрыто"»:**

```mermaid
stateDiagram-v2
  [*] --> hidden : created with «Это архивный эфир» checked (born hidden)
  hidden --> in_archive : ArchiveLegacyBroadcast («Архивировать»)
  in_archive --> hidden : HideLegacyBroadcast («Скрыть»)
```

A `legacy` эфир is **born `hidden`**: the operator creates it with a title, a held-at instant, a duration, speakers and a recording, and it appears on no public surface until it is archived by an explicit act. It never acquires a room record, a stream config, a presence window or a `live` state, so its lifecycle bar can never offer «Выйти в эфир».

`ArchiveLegacyBroadcast` — admin label «Архивировать»:

| Aspect        | Contract                                                                                                                                                                   |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Preconditions | `origin = legacy` **and** `state = hidden` **and** the эфир already carries a published, non-retired recording under 014's own recording rules                             |
| Effect        | `hidden → in_archive` in one transaction; from that instant the эфир is listed in the public archive exactly like an `ended` platform broadcast with a published recording |
| Authorization | ordinary `platform_admin` on the dedicated admin session — no new role, no elevation                                                                                       |
| Protocol      | `If-Match` on the event ETag + `Idempotency-Key`, exactly like every other lifecycle transition                                                                            |
| Refusals      | 409 `EVENT_NOT_FINISHED` when no published recording exists; 409 `INVALID_TRANSITION` from any other state or on a `platform` event — no mutation in either case           |
| Audit         | exactly one feature-010 row                                                                                                                                                |
| Admin UI      | derived from `EventAdminDetail.validTransitions` as 007 already does, so the control appears only when the precondition holds                                              |

`HideLegacyBroadcast` — admin label «Скрыть»:

| Aspect        | Contract                                                                                                              |
| ------------- | --------------------------------------------------------------------------------------------------------------------- |
| Preconditions | `origin = legacy` **and** `state = in_archive`                                                                        |
| Effect        | `in_archive → hidden`; the эфир leaves every listing, tab and count, and its direct link renders feature 004's notice |
| Authorization | ordinary `platform_admin`                                                                                             |
| Protocol      | `If-Match` + `Idempotency-Key`                                                                                        |
| Refusals      | 409 `INVALID_TRANSITION` from any other state or on a `platform` event, no mutation                                   |
| Audit         | exactly one feature-010 row                                                                                           |
| Admin UI      | derived from `EventAdminDetail.validTransitions`                                                                      |

**Mutual exclusion (both directions).** Every broadcast command — `PublishEvent`, `OpenRoom`, `CloseRoom`, `HideEvent`, `ConfigureStream` — invoked on a `legacy` event is refused with 409 `INVALID_TRANSITION` and no mutation; every legacy command — `ArchiveLegacyBroadcast`, `HideLegacyBroadcast` — invoked on a `platform` event is refused the same way. The admin lifecycle bar renders only the commands of the event's own machine, so the two vocabularies never appear together on one screen.

**The `archived → hidden` rename (EARS-28).** The broadcast terminal state is renamed `archived → hidden`, labelled «Скрыто», with its command `ArchiveEvent → HideEvent` labelled «Скрыть». Owner ruling, 2026-09-02: «Архивировать означает ровно одно — поместить в архив. […] Архив мы ПОКАЗЫВАЕМ и это легитимное название статуса. Явно надо переименовать этот статус в "Скрыто с платформы" или что-то вроде того, но точно не "Архивирован".» The meaning is unchanged — no platform surface lists the event, it stays admin-only, and a direct link renders feature 004's notice — so this is a data migration plus a contract rename, executed as one cutover across the database enum, the Zod contract, the generated SDK and both admin and portal copy, with no dual-read shim and no compatibility alias. With the word «Архив» freed, «Архивировать» is the legacy command and means precisely «поместить в архив».

Because feature 007 runs in production, the discriminator, the second machine and the rename are recorded across the 007 triplet as the **«Amendment — 2026-09-02»** block naming 014 as the source (AGENTS.md §6 amendment rule) rather than as an inline rewrite of its state machine — `007-design.md` §2, `007-requirements-en.md` and `007-requirements-ru.md` (inline pointers at the closed-set constraint, the transition policy, EARS-7, the invariant and verification row 7) and an annotated `007-scenarios.feature` example — so 007 does not contradict itself across files. The 2026-08-17 `published → ended` amendment is removed with it: it never reached production.

### 3.2 Recording backfill for platform-born эфиры (`wave: core`, EARS-29)

The эфиры this platform ran itself are already `ended` with a real `live_at`; only their recordings are missing. The backfill is therefore **a driver over the §3 commands, not a new mechanism**: no new table, no new enum, no schema migration, no second write path. It reads a manifest — one row per event (id or slug, an `edited` and/or a `raw` source as `provider` + `embed_ref`, an optional poster) — and for each row issues the ordinary `AttachRecording` + `PublishRecording` calls, each under its own fresh `Idempotency-Key` lease (the same per-request fencing the admin recordings controller reserves), exactly as an operator would through the «Записи» tab. Everything the §3 diagram, the §11 error set and feature 010's audit capture already guarantee holds unchanged, because the same handlers execute.

```mermaid
sequenceDiagram
  participant Op as platform_admin
  participant BF as Backfill driver
  participant API as 014 recording commands
  participant DB as Postgres
  Op->>BF: run(manifest, dryRun?)
  loop per manifest row
    BF->>API: read event (origin, state, existing recordings)
    alt origin != platform or state != ended
      API-->>BF: refusal code
      BF-->>Op: refused with that code, run continues
    else published non-retired recording of that kind exists
      BF-->>Op: skipped
    else dryRun
      BF-->>Op: would-attach
    else
      BF->>API: AttachRecording (kind, provider, embed_ref, poster?)
      API->>DB: insert draft + audit row
      BF->>API: PublishRecording
      API->>DB: publish + audit row
      BF-->>Op: attached+published
    end
  end
  BF-->>Op: per-row report
```

Refusals and outcomes, per manifest row:

| Row condition                                                    | Outcome                                                                                                                          |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `origin: platform`, `state: ended`, kind slot free               | `attached+published` — two audit rows                                                                                            |
| The kind already has a published non-retired recording           | `skipped` — no write, no duplicate                                                                                               |
| The kind has a non-retired **draft**                             | `published` only — attach is skipped, publish runs                                                                               |
| `origin: platform`, state ≠ `ended` (incl. a passed `published`) | `refused(EVENT_NOT_FINISHED)` — 409, reported, the run continues                                                                 |
| `origin: legacy`                                                 | `refused(INVALID_TRANSITION)` — 409, per EARS-27; that path is [#1879](https://github.com/doctor-school/ds-platform/issues/1879) |
| Unknown event id or slug                                         | `refused` carrying the 404 the existing event read already returns — reported, the run continues                                 |
| Dry-run, any of the above                                        | The same verdict as `would-attach \| skipped \| refused(<code>)`, zero mutations                                                 |

**Idempotency.** The re-run guard is the LD-1 partial unique index on `(event_id, kind) WHERE deleted_at IS NULL` plus the eligibility read that precedes every command — a re-run of the same manifest produces `skipped` on every row and writes nothing, and a partially failed run is safely resumed by re-running the whole manifest. The `Idempotency-Key` is fresh per attempt, not derived from `(event, kind)`: it fences one command against a concurrent or crashed attempt, exactly as it does over HTTP, and never replays a stored outcome — a deterministic key would also fence the legitimate second command of the same slot (the «publish the existing draft» row above) and silently write nothing. The driver never writes `live_at`, `starts_at`, `state` or `origin`; the honest timestamps are the ones the room recorded.

**Not decided here.** A `published` platform event whose date has passed and which never went live is refused, not repaired: its exit is 007 EARS-17's `CancelEvent` (`published → cancelled`). The delivery form of the run is the owner’s Stage-A choice recorded in the requirements Scope (2026-09-05, «1»): **an operator CLI in `apps/api`** — a `tsx` script under `apps/api/scripts/` in the pattern of the existing `reconcile:sweep` / `seed:events` commands, taking the manifest path and a dry-run flag. It boots the HTTP-less Nest application context and calls the `AttachRecording` / `PublishRecording` handlers of the recording service **in-process** — the same handlers that serve the admin routes, with no HTTP hop, no admin session and no second write path. Audit attribution follows feature 010’s request-less door: the driver opens the audit context itself with `actorSub` = the `platform_admin` named on the command line and `source: system:recordings-backfill`, so every captured row names the operator, never `db-direct`; the per-row `Idempotency-Key` is a fresh lease per attempt, exactly as over HTTP (see «Idempotency» above) — the re-run guard is the LD-1 index plus the eligibility read, never a replayed outcome. No admin action, no admin route; the §3 diagram and §11 error set are unchanged by that choice. **[Amended 2026-12-01 ([#4412](https://github.com/doctor-school/ds-platform/issues/4412), [#1814](https://github.com/doctor-school/ds-platform/issues/1814)) — no `published → hidden` route was ever defined or built; a cancelled event is the state `cancelled` (`published → cancelled`, 007 EARS-17), which is not finished either and never gets a player. See [007 «Amendment — 2026-12-01»](../007-event-admin-minimal/007-design.md).]**

## 4. The derived projection (`wave: core`)

One resolver, `resolveRecordingProjection(eventId | eventIds)`, is the only place the display rule lives.

```mermaid
flowchart TD
  A["published, non-retired rows for the event"] --> B{edited present?}
  B -- yes --> C{raw present?}
  C -- yes --> D["state = montage<br/>primary = edited<br/>secondary = raw"]
  C -- no --> E["state = montage<br/>primary = edited<br/>secondary = null"]
  B -- no --> F{raw present?}
  F -- yes --> G["state = raw-only<br/>primary = raw<br/>secondary = null"]
  F -- no --> H["state = preparing<br/>primary = null<br/>expectedBy = events.recording_expected_by"]
```

Four consumers, one resolver:

| Consumer                                  | What it takes from the projection                                  |
| ----------------------------------------- | ------------------------------------------------------------------ |
| `GET /v1/public/events/:idOrSlug`         | `state`, `primaryKind`, `secondaryKind`, `posterUrl`, `expectedBy` |
| `GET /v1/events/:idOrSlug/recordings`     | `primaryKind` / `secondaryKind` → the playable rows                |
| `GET /v1/public/events` (archive listing) | `state` only, as `PublicEventSummary.recordingState`               |
| `GET /v1/me/events`                       | `state` only, per registered past event                            |

The batch form takes an id array and returns a map, so a listing page resolves every card's badge in one statement — the LD-8 bounded-query rule. A per-card call is the N+1 shape review refuses.

## 5. The login gate as a read split (`wave: core`)

```mermaid
sequenceDiagram
  participant G as Guest browser
  participant P as apps/portal (RSC)
  participant PUB as "/v1/public/events/:idOrSlug"
  participant AUTH as "/v1/events/:idOrSlug/recordings"

  G->>P: GET /webinars/finished-slug
  P->>PUB: read announcement + recording projection
  PUB-->>P: full announcement, {state: montage, posterUrl, no source}
  P-->>G: post-live page, guest gate in the player position
  G->>P: click «Войти, чтобы смотреть»
  P-->>G: 302 to /login?returnTo=/webinars/finished-slug
  Note over G,P: registration / login / email verification
  G->>P: authenticated navigation, returnTo consumed
  P->>PUB: announcement (same public read)
  P->>AUTH: playable source
  AUTH-->>P: {primary: {kind: edited, provider, embedRef}, secondary: {kind: raw, ...}}
  P-->>G: player + «Смотреть оригинал трансляции» spoiler
```

- The public read is identical for a guest and for a signed-in doctor, which keeps it cacheable and keeps one announcement projection under test.
- The authenticated read is the only source-bearing response in the feature. Its guard is `access: authenticated`; it checks no registration, no role, no attendance. **[Amended 2026-12-30 ([#4988](https://github.com/doctor-school/ds-platform/issues/4988)) — it also carries the viewer token of a Kinescope source; part C.]**
- A `preparing` event returns 200 with `{primary: null, secondary: null}` on the authenticated read too — the plaque is not an error.
- The API hands out an embed reference and never fetches the media, so it has no way to know the provider is unreachable. Player unavailability is therefore a **client** branch: the portal's player boundary treats a load error or a load timeout as the honest «запись временно недоступна» state with a retry action. There is no server status for it, and there must be no fake one.
- The portal renders the player in a client boundary that receives the `embedRef` from the server component; the source never lands in a public HTML payload for a guest.

## 6. Return-to-origin (`wave: core`, platform-wide rule)

The owner's rule is broader than 014: _any_ login-gated content returns the user to the page they were consuming. This design implements it once, as a portal-auth mechanism, and 014 is its first consumer. **[Cross-reference 2026-10-21 ([#3006](https://github.com/doctor-school/ds-platform/issues/3006)) — `/login` and `/register` are now storefront entries that redirect to the sign-in host; the validated `returnTo` is stored as the return path of the storefront's server-side sign-in transaction instead of the short-lived cookie below, and the storefront callback consumes it once with a `303` (003 EARS-61, EARS-62; [003 production amendment 2026-10-21](../003-user-authentication/003-design.md)).]**

```mermaid
flowchart LR
  GATE["gated surface<br/>builds returnTo = current path"] --> ENTRY["/login or /register<br/>?returnTo=…"]
  ENTRY --> VALID{"same-origin<br/>relative path?"}
  VALID -- no --> DEF["drop it; use the surface default landing"]
  VALID -- yes --> COOKIE["short-lived returnTo cookie<br/>re-validated at the moment of use"]
  COOKIE --> FLOW["registration → email verification → login"]
  FLOW --> FIRST["first authenticated navigation"]
  FIRST --> CONSUME["consume once, redirect, clear"]
```

Rules the mechanism must satisfy:

- Accept only a relative path on this origin. An absolute URL, a protocol-relative `//host`, a backslash-escaped variant or a path escaping the app are dropped in favour of the default landing — the mechanism must never become an open redirect.
- The cookie carries no signature; its integrity control is re-running the same same-origin guard at the moment of consumption — a tampered value fails validation and falls back to the default landing, so a signature would add no property the guard does not already enforce.
- Survive the interruption of email verification, because the registration branch leaves the browser and comes back.
- Consume exactly once, then clear, so a later unrelated login does not teleport the user into an old page.
- Have a per-surface default landing when no target exists. For 013 that default is `/webinars` ([#1324](https://github.com/doctor-school/ds-platform/issues/1324)) — a default, never an override of a present target.

014 owns the mechanism and its `/webinars/[slug]` consumer. Carrying it into the 003/008 auth triplets and the 013 default is tracked outside this spec.

## 7. Operator surface (`wave: core`)

Recording poster and existing Event program-PDF authoring use shared file uploaders. Both support upload, replace and explicit remove, submit bytes rather than storage references, and atomically enqueue retained cleanup for superseded objects. Recording duration is extracted and validated from provider/file metadata after ingestion; it is read-only and never operator-authored. Until the uploader ships ([#1611](https://github.com/doctor-school/ds-platform/issues/1611)), the panel shows the picture of an already linked poster, and the source dialog removes it with «Убрать постер» ([#5213](https://github.com/doctor-school/ds-platform/issues/5213)).

All recording lists/selectors use the shared paginated combobox/list contract: every filter including text search applies immediately, active values render as chips, one Reset all clears them, and a control with no possible state change is disabled or absent.

The recordings panel is an own **«Записи» tab** of the existing feature-007 event detail in `apps/admin`, which this feature turns into a tabbed detail — not a new Refine resource tree. An operator attaches a recording while looking at the event, which is where they already are; the tab keeps the recording work out of the announcement fields it has nothing to do with.

The tabbed composition is the Product Lead's Stage-A pick — option B, 2026-08-17, recorded in [`014-product.md`](./014-product.md) → Approved mockup — and matches the 012 admin decision ([#1282](https://github.com/doctor-school/ds-platform/issues/1282)) so both admin verticals compose the same way. The surface stays stock Refine plus `@ds/design-system` primitives (admin carries no canvas by design, ADR-0004 §3). Every status-changing action — the lifecycle commands and the panel's publish / unpublish / retire / restore alike — confirms in a modal before it fires.

**The lifecycle bar renders the event's own machine and nothing else** (§3.1). On a `platform` event it offers 007's commands, with «Скрыть» as the terminal one; on a `legacy` event it offers exactly «Архивировать» and «Скрыть», derived from `EventAdminDetail.validTransitions` as 007 already does, so «Выйти в эфир» is never on a `legacy` эфир and the two vocabularies never share a screen.

**«Это архивный эфир» — a checkbox on the ordinary create-event form**, not a second entry and not a second page. There is ONE admin creation surface; checking the box switches it to the legacy variant: the date field reads «Дата и время проведения (МСК)», the partner field and the «Программа (PDF)» section disappear, and a mandatory «Запись» section appears (kind, provider, embed reference — and those only: a poster is a file to upload and a duration is read off the recording's metadata, per §7's opening paragraph and EARS-20, never typed on this form). Checked, the form posts `POST /v1/admin/legacy-broadcasts` instead of the ordinary multipart create; unchecked, the form behaves exactly as 007 authored it. The client never sends `origin` or `state` — the server selects the machine by route and creates the эфир with `origin: legacy` in `hidden`, and the operator archives it by the explicit «Архивировать» command once the recording is published. Owner decision, 2026-09-03: «Просто при создании мероприятия должна быть галочка "Это архивный эфир" и всё.» The automated import of old-platform broadcasts ([#1879](https://github.com/doctor-school/ds-platform/issues/1879)) lands events through this same route, never a second one. **[Amended 2026-12-30 ([#4988](https://github.com/doctor-school/ds-platform/issues/4988)) — the «Запись» section also takes a file to upload, chosen by default; part A.]**

```mermaid
sequenceDiagram
  participant OP as Operator (platform_admin)
  participant RF as apps/admin (Refine)
  participant API as "/v1/admin/events/:id/recordings"
  participant DB as Postgres

  OP->>RF: open event detail → Recordings panel
  RF->>API: POST (kind, provider, embedRef, poster?) + Idempotency-Key
  API->>DB: insert draft; partial unique index guards the kind slot
  DB-->>API: row v1
  API-->>RF: 201 + ETag
  OP->>RF: Publish
  RF->>API: POST :recordingId/publish + If-Match + Idempotency-Key
  API->>DB: check event finished; set published + first_published_at once
  API-->>RF: 200 + ETag v2
  Note over OP,RF: the public page changes by itself — no page edit
```

Panel contract: inside the «Записи» tab, one row per kind with its status chip, the source and poster fields, the action set from §3 behind modal confirmation, and the event-level readiness-date field beside it. No Delete control exists anywhere in the panel; retire is the terminal action and it is reversible.

**The two named slots and the history are two different reads of one envelope** (EARS-22). The admin collection read is paginated and filterable (`page` / `pageSize` / `q` / `status` / `kind` / `includeRetired`; §10) and answers `{ data, total, slots, eventState, recordingExpectedBy }`: `data` is the filtered history page, while `slots` is the server's UNFILTERED current row per kind — so no search term or facet can ever empty the operator's primary surface. `includeRetired` defaults to `false`, so retained rows are out of the default admin read exactly as in 012. The filters apply instantly per the shared list contract above, which means the panel must stay MOUNTED across those refetches: the previous page is kept on screen while the next loads, and the busy state renders inside the history region alone.

## 8. Portal surfaces (`wave: core`)

The archived-event speaker projection consumes only 012's canonical eligible `event_experts` ordered by relation position after migration. It has no `event_speakers` fallback and performs no name matching.

### 8.1 `/webinars/[slug]` post-live state

Built from `design-source/event-page.dc.html` `phase: прошло`, whose props map one-to-one onto the projection:

| Canvas prop                                         | Source                                                   |
| --------------------------------------------------- | -------------------------------------------------------- |
| `auth: гость \| вошёл`                              | session presence                                         |
| `recording: монтаж \| только оригинал \| готовится` | `RecordingProjection.state`                              |
| the drawn spoiler «▸ Смотреть оригинал трансляции»  | fixed — the canvas default is the operative Stage-A pick |

The page is the same route and the same layout as the pre-live state; the hero, meta row, «О чём эфир» timecode rows, speaker/materials aside and bottom CTA are the canvas composition. The player card holds exactly one of: the player, the guest gate, the plaque, or the unavailability message.

**Content fields split across the two waves.** The `core` page renders every field of feature 004's existing `PublicEventPage` allow-list — title, school, start instant, duration, description, `speakers[]`, `specialties[]`, `partners[]`, `programPdfUrl?` — and is complete on its own. The event's **project(s) and topics** are 012 entities that the 004 projection does not carry, so they are EARS-19 in the `facets` wave; until it lands those two blocks are simply absent, never a placeholder or a «скоро» stub. This is why the `core` wave's «no 012 dependency» claim holds for the page as well as for the listing. **[Amended 2026-12-22 ([#4985](https://github.com/doctor-school/ds-platform/issues/4985)) — the public read has no `partners` field; only a signed-in user sees the partners. See [004](../004-event-page-listing/004-requirements-en.md) «Amendment — 2026-12-22».]**

### 8.2 The shared event card / list / pagination unit

014 builds it (epic decision #7) because 014 starts before the 013 build. Two controlled, fetch-free components:

- `EventList` — props `items`, `tab`, `counts`, `pageCursor`, `onTabChange`, `onPageChange`; renders the `ВебинарКарточка` card, the tab bar and the pager.
- `EventFilters` — props `project`, `expert`, `topic`, `projects`, `experts`, `topics`, `counts`, `onChange`; the `unit-events-filter.dc.html` shape exactly (`wave: facets`).

```mermaid
flowchart TD
  UNIT["EventList + EventFilters<br/>(controlled, no fetching)"]
  W["/webinars — core tabs, facets wave"] --> UNIT
  MY["/account/events — «Мои события»"] --> UNIT
  PP["project page (015)"] --> UNIT
  EP["expert page (016)"] --> UNIT
  H["home (013)"] --> UNIT
```

Because the unit does not fetch, the `facets` wave adds a capability to it without touching the `core` surfaces already consuming it — that is the whole reason for the controlled shape.

### 8.3 «Мои события»

Exactly two tabs — «Предстоящие» (default) and «Записи» — per the owner's canvas decision; the canvas's third «Сертификаты» tab is a review miss and is not built. Each tab is the full registration history for its side over `registrations ⋈ events`, with the projection's `state` supplying the per-row badge. The two tabs order in opposite directions, because each leads with the row the doctor came for: **Предстоящие** is nearest-first (`starts_at ASC`) so the most imminent эфир is on top — the order feature 005 already ships for this surface — while **Записи** is newest-first (`starts_at DESC`) so the most recently attended эфир leads. A single «newest first» rule across both would bury the next эфир under the furthest-future one. A past registered event with no recording is present and carries the preparing badge.

«Записи» holds `ended` platform events and `in_archive` legacy events, the same pair as the past tab of §8.4. `hidden` events are in neither tab, and neither are a retired registration and a registration of a retired event (ADR-0003 design §3.6 rule 3). One membership predicate serves the rows and both counts.

### 8.4 `/webinars` tabs

«Предстоящие · N | Прошедшие · N», mirroring the tab pattern already drawn on `academy-project.dc.html` / `academy-expert.dc.html`. Tab membership for the past tab is `ended` on a `platform` event and `in_archive` on a `legacy` one — the two are indistinguishable in the tab, its count and its cards (§3.1); feature 004's existing upcoming rule fills the other. `draft` and `hidden` are in neither tab and in neither count, whichever machine they belong to. The «Неделя | Месяц» views' rendering and the upcoming discovery behaviour are untouched — this is a refinement, not a redesign.

**State persistence follows LD-11** (requirements → Lead technical decisions): the selected tab, every facet value, the page cursor **and** the week/month view are query parameters of `/webinars`. One surface, one persistence rule — the week/month switcher moves onto the same mechanism rather than keeping its own, because mixed persistence on one page is a fidelity trap. The rationale (linkable filtered archive, reload and back/forward survival, and the fact that a deliberately fetch-free unit leaves the URL as the only place a server component can read the selection from) is recorded there as a lead decision, since the PRD left URL persistence to Stage A and no canvas carries it.

## 9. Facets (`wave: facets`)

```mermaid
sequenceDiagram
  participant V as Visitor
  participant P as apps/portal
  participant L as "/v1/public/events?timeframe=past&projectId=…&expertId=…"
  participant F as "/v1/public/events/facets?timeframe=past&…"
  participant DB as Postgres (012 taxonomy joins)

  V->>P: pick Проект, then Эксперт
  P->>L: one bounded paginated query, AND-composed
  P->>F: one companion facet-option query
  L->>DB: filtered page
  F->>DB: option lists + counts
  F-->>P: zero-yield options included, count = null
  P-->>V: filtered list + active-filter badges + «Сбросить всё»
```

- AND across facets: project ∧ expert ∧ topic. Single-select per facet, per the canvas.
- A facet's option counts reflect the _other_ facets' current selections, not its own — otherwise selecting a value collapses its own list to one option.
- A zero-yield option is returned with `count: null` and stays selectable; the resulting empty page is a successful terminal-pagination response, not a 404.
- Filtering happens in SQL over 012's join tables with its published/active allow-lists at every hop. 014 stores no taxonomy and issues no per-card taxonomy call.
- An unknown or ineligible facet id is 404 `RESOURCE_NOT_FOUND` — it must not distinguish a draft or retired taxonomy record from a nonexistent one.

## 10. API surface

| Method | Path                                             | Access           | Wave   |
| ------ | ------------------------------------------------ | ---------------- | ------ |
| POST   | `/v1/admin/events/:id/recordings`                | `platform_admin` | core   |
| PATCH  | `/v1/admin/events/:id/recordings/:rid`           | `platform_admin` | core   |
| POST   | `/v1/admin/events/:id/recordings/:rid/publish`   | `platform_admin` | core   |
| POST   | `/v1/admin/events/:id/recordings/:rid/unpublish` | `platform_admin` | core   |
| POST   | `/v1/admin/events/:id/recordings/:rid/retire`    | `platform_admin` | core   |
| POST   | `/v1/admin/events/:id/recordings/:rid/restore`   | `platform_admin` | core   |
| GET    | `/v1/admin/events/:id/recordings`                | `platform_admin` | core   |
| PATCH  | `/v1/admin/events/:id` (`recordingExpectedBy`)   | `platform_admin` | core   |
| GET    | `/v1/public/events/:idOrSlug`                    | `public`         | core   |
| GET    | `/v1/public/events` (`timeframe`, cursor)        | `public`         | core   |
| GET    | `/v1/public/events/facets`                       | `public`         | facets |
| GET    | `/v1/events/:idOrSlug/recordings`                | `authenticated`  | core   |
| GET    | `/v1/me/events` (`tab=upcoming\|recordings`)     | `doctor_guest`   | core   |
| POST   | `/v1/admin/legacy-broadcasts`                    | `platform_admin` | core   |
| POST   | `/v1/admin/events/:id/archive-legacy`            | `platform_admin` | core   |
| POST   | `/v1/admin/events/:id/hide-legacy`               | `platform_admin` | core   |

No Delete route exists for any 014 resource. `/v1/public/events` and `/v1/public/events/:idOrSlug` are extensions of the existing feature-004 controllers, not new ones; `/v1/me/events` extends the existing feature-005 controller and keeps that feature's `doctor_guest` classification, so the endpoint-authz matrix carries one wording for it rather than two. EARS-29 adds no row to this table: the backfill calls, in-process, the same `AttachRecording` / `PublishRecording` handlers that serve `POST …/recordings` and `POST …/recordings/:rid/publish`, and its entry point is the operator CLI of §3.2 (owner Stage-A choice, 2026-09-05) — not an admin route and not an HTTP client of those routes. The three legacy routes extend the feature-007 admin controller: `/v1/admin/legacy-broadcasts` is the «Архивный эфир» creation entry (EARS-24), and `/v1/admin/events/:id/archive-legacy` / `…/hide-legacy` carry the two commands of the legacy machine (EARS-25).

## 11. Errors

RFC 7807 Problem Details with `traceId` and an exact `errorCode`, per ADR-0002 §9.

| Status | Codes                                                                                           |
| ------ | ----------------------------------------------------------------------------------------------- |
| 400    | `VALIDATION_FAILED`, `CURSOR_INVALID`, `IDEMPOTENCY_KEY_INVALID`                                |
| 401    | `AUTHENTICATION_REQUIRED` (playback), `ADMIN_SESSION_REQUIRED` (admin)                          |
| 403    | `PLATFORM_ADMIN_REQUIRED`                                                                       |
| 404    | `RESOURCE_NOT_FOUND` (unknown/ineligible event, recording or facet id — one shape)              |
| 409    | `RECORDING_KIND_OCCUPIED`, `EVENT_NOT_FINISHED`, `INVALID_TRANSITION`, `IDEMPOTENCY_KEY_REUSED` |
| 412    | `PRECONDITION_FAILED`                                                                           |
| 428    | `IDEMPOTENCY_KEY_REQUIRED`, `PRECONDITION_REQUIRED`                                             |

014 defines **no 5xx of its own**, and deliberately no `RECORDING_SOURCE_UNAVAILABLE`: the API returns an embed reference and never fetches the media, so a server status for «source unreachable» would have no producer. The portal's player boundary owns the honest «запись временно недоступна» message and its retry action (§5, EARS-7 second branch); a dead or forever-spinning player is never an acceptable rendering of it. **[Amended 2026-12-30 ([#4988](https://github.com/doctor-school/ds-platform/issues/4988)) — the new codes are in part F.]**

## 12. Design-system and Stage gates

- Every new surface runs the `build-ui-from-design-system` gate first. Portal composition comes from the vendored canvases, read from the files rather than from prose; admin composition comes from the #1282/#1337 tabbed Refine decisions plus #1578 blocks/state matrices.
- The recorded canvas defaults are decisions, not questions: `secondaryUi: spoiler`; «Мои события» = two tabs; the `/webinars` past control = tabs mirroring the project and expert pages.
- The original portal-surface Stage A is recorded in `014-product.md` → «Approved mockup», and those portal surfaces continue to use the vendored canvases. Shared Stage A #1605 separately confirms that #1282/#1337 tabbed Refine compositions and #1578 design-system blocks are the baseline for the revised admin rework; Stage B remains a live-stand owner confirmation per changed surface before merge.
- `design-source/README.md` carries the note that the canvas's «Сертификаты» tab is out of 014's scope (owner, 2026-08-17, canvas review miss) — the vendored copy is not edited here, since it is a verbatim mirror of the owner's canvas.

## 13. Sequencing

Revised shared Stage A [#1605](https://github.com/doctor-school/ds-platform/issues/1605) completes before runtime rework. Delivery then stays within three bounded waves: **model/migration** [#1606](https://github.com/doctor-school/ds-platform/issues/1606) → [#1607](https://github.com/doctor-school/ds-platform/issues/1607) → [#1608](https://github.com/doctor-school/ds-platform/issues/1608) (EARS-21; blocked until 012's speaker cutover to `event_experts`); **reversible media/relations** [#1609](https://github.com/doctor-school/ds-platform/issues/1609), [#1610](https://github.com/doctor-school/ds-platform/issues/1610), [#1611](https://github.com/doctor-school/ds-platform/issues/1611) (EARS-20); then **shared UX** [#1297](https://github.com/doctor-school/ds-platform/issues/1297) before [#1612](https://github.com/doctor-school/ds-platform/issues/1612) (EARS-22). The first two waves are each at most three PRs.

```mermaid
flowchart LR
  S["schema + migration (EARS-1/2)"] --> A["admin panel + readiness date"]
  LEG["legacy lifecycle + hidden rename (EARS-23…EARS-28)"] --> A
  S --> R["resolver + public/auth read split (EARS-3/4/5)"]
  R --> PG["post-live page + plaque + spoiler (EARS-7/8)"]
  RT["return-to-origin mechanism (EARS-6)"] --> PG
  U["shared list unit (EARS-10 build)"] --> TB["/webinars tabs (EARS-11)"]
  U --> ME["«Мои события» (EARS-9)"]
  R --> TB
  R --> ME
  TWELVE["012 relations wave"] --> FA["facet unit + AND filtering (EARS-12/13/14)"]
  CUTOVER["012 speaker cutover to event_experts #1607"] --> SP["canonical archived speakers #1608 (EARS-21)"]
  TWELVE --> PT["projects + topics on the page (EARS-19)"]
  PG --> PT
  U --> FA
  PG --> AX["mobile + axe sweep (EARS-15)"]
  TB --> AX
  FA --> AX
```

The original `core` runs end to end without the 012 track. The two taxonomy `facets` boxes wait on 012's relations wave, and the revised archived-speaker projection #1608 separately waits on #1607's cutover, after which it simply reads `event_experts`; it never reads a legacy free-text speaker row.

**The rename lands first, then the legacy lifecycle.** EARS-28 is a single cutover — migration, contract, generated SDK and labels in one step — and it is sequenced before EARS-23…EARS-27 so no two names for the terminal state ever coexist in the tree. The legacy lifecycle follows immediately: without it there is nothing in the archive but the platform's own room history, so the archive the PRD premises ships empty. It touches the `origin` discriminator, two command handlers, the «Архивный эфир» create surface and the 007 amendment, and it unblocks every downstream demonstration of the feature.

Two clauses are **process gates rather than code Issues** and must not be opened as implementation work: EARS-10's «the unit exists once and everyone consumes it» ownership rule (the unit's actual build lands with the first consuming surface, and the rule is verified by the unit contract test) and EARS-16's Stage-A/Stage-B gate (verified by the recorded owner artifacts).

## Amendment — 2026-11-09 — recording chapters ([#3014](https://github.com/doctor-school/ds-platform/issues/3014))

> **Status:** the recording table, the admin «Записи» tab and the post-live page are live in production; this is recorded as an amendment rather than an inline rewrite of §2, §4, §7 and §10 (AGENTS.md §6). The requirements-side counterpart is [`014-requirements-en.md`](./014-requirements-en.md) / [`014-requirements-ru.md`](./014-requirements-ru.md) → «Amendment — 2026-11-09» (EARS-30, EARS-31); the page display and the seek are [`020-design.md`](../020-event-page-two-storefronts/020-design.md) → «Amendment — 2026-11-09».

**Data (§2).** One additive migration adds `event_recordings.chapters jsonb NOT NULL DEFAULT '[]'` — an array of `{ startSec: integer, title: text, description?: text }` sorted by `startSec` (the optional `description` is the canvas's per-chapter `c.desc`, `design-source/event-page.dc.html` :351, :357). A column on the row, not a child table: the list is edited and versioned as one value with the row's ETag, the generic audit trigger already captures the row, and no query ever reads a single chapter. The Zod schema `RecordingChapters` in `packages/schemas/src/recordings/recordings.schema.ts` is the one validator (EARS-30 limits: ≤ 50 items, unique non-negative offsets, offset < `duration_sec` when known, title 1–120 trimmed, description ≤ 280); the API answers its failure as 422 `RECORDING_CHAPTERS_INVALID` with the item index of each reason. No expiry or availability column is added: a recording stays until retired (owner decision 2026-11-09).

**Projection (§4).** The resolver of EARS-3 already picks the main-player row; the public announcement projection copies that row's `chapters` (empty → `null`). Chapters ride the public read, not the authenticated source read of §5: they carry no `embed_ref` and are what a guest reads in the canvas too.

**Operator surface (§7).** Each kind row in the «Записи» tab gains a «Главы» editor: a list of time (`ММ:СС` / `Ч:ММ:СС`, parsed to seconds client-side and re-validated by the schema) + title + optional description rows, «Добавить главу» and per-row remove, sorted by time on save. It is stock Refine + `@ds/design-system` primitives like the rest of the panel (admin carries no canvas). Saving sends the whole list in the existing `PATCH /v1/admin/events/:id/recordings/:rid` body as `chapters` with `Idempotency-Key` + `If-Match` (EARS-17); 412 on a stale ETag reloads the row as every other panel field does.

**API (§10).** No new route: `PATCH /v1/admin/events/:id/recordings/:rid` accepts `chapters`; the admin row read and the public read carry them. The generated SDK is regenerated from the schema.

## Amendment — 2026-12-30 — recordings are uploaded, kept and measured ([#4988](https://github.com/doctor-school/ds-platform/issues/4988))

Read with the requirements «Amendment — 2026-12-30» and EARS-32…EARS-47, which hold the rules; this section says how they are built. Feature 014 is live in production, so this is recorded as an amendment of §2, §3, §5, §7, §10 and §11. The upload and handoff are 024 design §10, the Kinescope event is 007 design «Amendment — 2026-12-30», the decisions are ADR-0017 A2 and ADR-0011 A4.

### A. One upload mechanism with several targets (EARS-32…EARS-35)

`apps/api/src/learning/video` moves to `apps/api/src/video` and stops knowing lessons. What depends on the target goes behind one port, `VideoTarget`, with an implementation in the learning module and one in the recordings module:

| The port answers                                       | A step or a part (024)           | A recording (014)                                                                |
| ------------------------------------------------------ | -------------------------------- | -------------------------------------------------------------------------------- |
| may a file be uploaded here now                        | `assertVideoTarget`, as today    | the recording exists and is not `retired`                                        |
| ceiling and part size                                  | 8 GiB, 16 MiB, as today          | 32 GiB, 64 MiB                                                                   |
| does `done` need the length                            | a series part only, as today     | yes                                                                              |
| take the source, inside the transaction of the handoff | `applyKinescopeSource`, as today | the source and the length, `version + 1`, if this upload is still the latest act |
| folder and title in Kinescope                          | 024 §10.6                        | «Записи мероприятий» (EARS-42)                                                   |

The admin field `VideoUploadField` stays the one component; its port takes a target instead of a step id. The part repeat and the warning on leaving go into its shared code, so lessons get them too.

**Data** (additive; the tables keep their names, because a rename would break the version that is still running during a release):

- `event_recordings.provider` and `embed_ref` become nullable, both or neither (`CHECK`); a `published` row has both (`CHECK`). New `source_set_at timestamptz`: when a source was last set or a link saved.
- `learning_video_masters.step_id` becomes nullable; new `recording_id uuid` → `event_recordings`, on delete restrict; exactly one target per row (`CHECK`). `origin`: `upload` (default) or `copy` (part D).
- `learning_video_handoffs.applied_at timestamptz`: when the video became the source of a recording.

**A rollback of slice 1.** The schema is additive, the behaviour is not: the sweep of the earlier version takes the handoff of a recording too, finds no step for it and closes it as `done` without a source. So the sweep also takes the `done` handoffs of recordings that have no `applied_at` and are still the latest act, reads the length again and applies them; nobody uploads the file twice. The migration's register entry names this case.

**Sources saved by the earlier version,** after a rollback or while a release is switching, set neither `source_set_at` nor a row in `recording_sources`. One rule covers them: where the source of a recording differs from its current row there, the row is written when the difference is met, by the sweep, an upload or a report, and the source counts as saved after every handoff that exists by then.

**The files a recording has had** (slice 1) are kept in `recording_sources`: `id`, `recording_id`, `provider`, `embed_ref`, `duration_sec`, `replaced_at` (null for the current one); one row per recording, provider and reference. The row is written in the transaction that sets or replaces a source, a source that comes back takes its row again, a corrected length goes to the current row only, and the migration fills the table from the present sources. Without it the length of an earlier file would be lost (EARS-45).

**The latest act wins.** An upload applies its video only if it is the newest master of the recording and its act is later than `source_set_at`. The act of an upload is its start, `created_at` of the master: the first handoff is created by the server hours later, when the last part has arrived, and is nobody's act. Only a resend counts by the time of its own handoff. Uploading, saving a link and choosing a broadcast recording lock the event first and then the recording, the order of `recordings.service.ts`, so two of them never interleave. A video that comes too late stays in Kinescope and its master stays in storage; nothing points at them.

**The size ceiling.** 8 GiB is about 7 Mbit/s over 160 minutes, the longest recording today. 32 GiB is about 28 Mbit/s over the same time, enough for an edited 1080p file.

| Limit                                              | Value                                                                                                              | Known from                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Parts of one multipart upload, size of a part      | 10,000; 5 MiB to 5 GiB                                                                                             | Amazon S3 documentation. Timeweb's own gives the same part sizes  |
| Life of a presigned address                        | 7 days at most                                                                                                     | Timeweb documentation                                             |
| Largest object in Timeweb storage                  | **not confirmed**: no figure found                                                                                 | a 32 GiB test upload on stage in slice 1                          |
| Largest file Kinescope takes by address            | **not confirmed**: its API reference says that no figure is published; its site says that paid plans have no limit | the same test                                                     |
| How long Kinescope takes before it starts to fetch | **not confirmed**                                                                                                  | the same test; hence an address that lives as long as the handoff |

- With parts of 64 MiB a 32 GiB file has 512 parts, as many as an 8 GiB lesson has today, so the answer that carries their addresses does not grow.
- A 32 GiB file takes about 4 hours at 20 Mbit/s and about 8 at 10 Mbit/s, within the 24 hours of the upload.
- The address for Kinescope lives 15 minutes today (`SIGNED_URL_TTL_SECONDS`): `VideoHandoffService.send` uses the general `urlFor`. That is too short for a large file read in pieces. The handoff asks for an address of its own with the life of EARS-35, for lessons as well.
- If the test shows a lower limit on either side, `RECORDING_UPLOAD_MAX_BYTES` is lowered to it.

**In the panel.** The kind row shows the upload field beside «Ссылка». A row without a source says «Файл загружается», «Kinescope обрабатывает видео» or the error. On a published recording a new file asks for a confirmation: viewers see the new file as soon as it is ready.

**The create form (EARS-36).** The body of `POST /v1/admin/legacy-broadcasts` takes in `recording` either today's link or `{ kind, source: "upload" }`. The file is picked on the «Записи» tab, after the event exists: an upload needs a recording to belong to, and a form that holds hours of sending would lose it with any refusal of another field.

### B. The recording of a broadcast (EARS-37…EARS-39)

A recurring Kinescope event leaves a recording of its own for a rehearsal and for every loss of signal longer than the reconnect window, so there may be several.

**Data** (additive, after the broadcast record of 007 exists):

- `event_kinescope_broadcasts` gains `room_opened_at`, `room_closed_at` (both written in the transaction that closes the room), `recordings_state` (`collecting`, `complete`, `failed`), `recordings_error`, `raw_decision` (`attached`, `slot_occupied`; null until it is taken, never changed after), `attached_version` (the version of the recording the attachment wrote), `stream_at_close boolean` (the outcome of the first `complete`, never overwritten).
- `event_broadcast_recordings`: `id`, `event_id`, `kinescope_video_id` (unique), `recorded_from`, `recorded_to` (nullable), `status`, `duration_sec`, `in_broadcast boolean`, `created_at`.

```mermaid
sequenceDiagram
  participant D as Director
  participant A as API
  participant K as Kinescope
  D->>A: close the room
  A->>A: one transaction: ended, broadcast finishing, times kept, collecting
  A-->>D: closed (nothing below holds the director)
  A->>K: end the stream (007 EARS-33)
  loop by the sweep, until the recording of the last stream is listed, 30 minutes at most
    A->>K: GET /v2/live/events/{id}/videos
    A->>A: record each: id, time, length, broadcast or rehearsal
  end
  A->>K: end the stream once more, then delete the Kinescope event (007 EARS-33)
  A->>A: pick the longest overlap
  loop by the sweep, 24 hours at most
    A->>K: GET /v1/videos/{id}, and look for more videos with this event id
  end
  A->>A: done: attach as raw draft, start the copy
```

- **Why the list comes before the deletion, and what ends the wait.** The list is read by the event, and the event is about to go. A piece from before a loss of signal is listed long before the close, so it proves nothing about the last one. The wait ends on a recording whose time reaches the close; when no stream was running at the close, the studio may have stopped the signal a minute before, and nothing we have measured tells when the last stream ended; then the sign that its recording is there is two reads ten minutes apart with the same recordings. Whether a stream was running is the outcome of the **first** `complete`: a repeat by the sweep answers `400223` also when the first call has just ended the stream. If the times cannot be read, the full 30 minutes pass. Measured: the list showed the recording 1 s after the end of a 35 s signal; a long one is not measured, hence the wait.
- **What the wait costs.** The key stays valid up to 30 minutes longer. Whoever sends a signal then reaches no viewer, because `drm-auth` refuses a broadcast whose event is not `live` (006 EARS-21); at worst one more recording appears, made after the close and so marked as a rehearsal. For that the stream is ended once more right before the deletion, because a deletion without an end loses the recording (measured, [#4987](https://github.com/doctor-school/ds-platform/issues/4987)).
- **The search after the deletion** runs for 24 hours in every case, whatever the list has shown. Every video keeps `meta.event_id` after the deletion (measured), so the videos of the project created since the broadcast record was created are read one by one, each once, and matched by it. Not since the opening: a studio starts the signal earlier.
- **A longer piece found late** is listed and copied like the others. Once it is `done`, it takes the place of the attached one while the row is a draft, its `version` equals `attached_version` and no upload was started for it, and it writes the new version into `attached_version`; otherwise the row only says that it exists.
- **Broadcasts finished before slice 4 is released** have no list, and their 24 hours are over. The first run of the slice takes each of them once: the search by `meta.event_id`, the opening from `events.live_at`, the close from the `finished_at` of the broadcast record, then the rules above.
- **A signal that began before the opening** and went on is one recording and belongs to the broadcast, its beginning included. Cutting it is the editor's work, in the edited version.
- **Several pieces** are not joined. The longest is attached, the others stand in the list and are copied too, so the editor has all of them.
- **The slot rule.** The attachment takes the lock of the event, as `AttachRecording` does, leaves an occupied `raw` slot alone, and writes the decision in either case; a slot that becomes free later is not filled. It writes the audit as the system, with no person named.
- **Another provider in the room.** Only the time decides. If a Kinescope broadcast was receiving a signal while the room was open, its recording is a fair draft whatever the room showed; an operator who does not want it retires it.

### C. Playing (EARS-41, EARS-42)

- `PlayableRecording` gains `recordingId`, `drmAuthToken` (null for other providers) and, on the answer as a whole, `reader`, the opaque value of 024 EARS-10. The answer stays `no-store`. Tokens come from the signer of 024 §10.4 with its lifetime of 15 minutes; `drm-auth` needs no change, because Kinescope asks about a recording with `type: vod`.
- `RecordingPlayer` already takes `drmAuthToken`; the event page (`packages/event-page/src/ui/event-page.tsx`) passes it to both players. The raw recording sits under a spoiler and is often opened after 15 minutes, so opening it reads the playback again when the token has run out.
- **The folder.** One folder for all recordings, not one per event: an event has two current videos at most, and the title already begins with its name. The folder tree of 024 §10.6 is not built yet ([#4591](https://github.com/doctor-school/ds-platform/issues/4591)); until it is, uploads go to the project root under the handoff id, as lessons do. Videos that Kinescope recorded are left alone by the write rule of ADR-0018 §9: the platform writes only to a video it sent.

### D. The copy in our storage (EARS-40)

**What it is.** An uploaded recording has its original with us from the start. A broadcast has none: Kinescope lists only transcoded MP4 files, the best being the highest quality of the stream (measured: 720p for a 720p signal). The copy therefore protects the material, not the original quality, and the original cannot be fetched back later either.

**What it costs.** Three hours at 5 Mbit/s are about 7 GB, which pass through the API box once in and once out and then stay in storage for good.

**How it runs.**

- The copy is a `learning_video_masters` row with `origin: copy`, a target `broadcast_recording_id` → `event_broadcast_recordings` (the third branch of the `CHECK` of part A), its multipart upload id, the file's size and `ETag` at Kinescope, the quality, and the finished parts with their ETags. It is committed before the first byte.
- A pass takes the lease of the row, reads the video from the Kinescope API for a **fresh** download address, and for each missing part asks for that range (`Range`, answered 206 in the measurement) and sends it to storage. One part of 16 MiB is in memory at a time; the lease is renewed and the part recorded after each. One copy runs at a time in a process.
- A restart, a lapsed lease or a refused address ends the pass; the next one goes on after the last recorded part. A different size or `ETag` at Kinescope drops the parts and starts again. The multipart upload of a copy is not touched by the 24-hour abandonment of browser uploads.
- The client fetches only `https` addresses on hosts named in the configuration, follows no redirect to another host and never sends the API token there (ADR-0011 A4).
- A stored copy is what a move to another host would send. Nothing sends it anywhere today.

### E. Who watched and how much (EARS-43…EARS-47)

**The reporter.** The clock, the 10-second cadence, the repeats after an outage and the stop for another person move out of `packages/learning/src/ui/position-reporter.ts` into a shared hook beside the player in `packages/event-page`. Lessons pass it what they send today, a position; their wire format, their tests and their counting stay. Recordings pass it stretches: between two ticks of the clock the player has **played** when the position moved forward by no more than twice the time that passed plus one second; anything else is a jump and closes the stretch. The last stretch goes out when the page is hidden, by a request that outlives the page.

`POST /v1/events/:idOrSlug/recordings/progress` — `authenticated`, as the playback read: `{ reader, recordingId, embedRef, stretches: [[from, to], …] }`, whole seconds, answered `{ notCounted: [[from, to], …] }`, which the page adds to its next report. A `reader` of another person gets 409 `READER_CHANGED`, the answer lessons know as `LEARNING_READER_CHANGED`.

**The table** `recording_views`, one row per person and file:

| Column                          | Meaning                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------- |
| `user_id`, `recording_id`       | → `users`, → `event_recordings`, both on delete restrict                        |
| `source_id`                     | → `recording_sources`, the file that was played; unique together with `user_id` |
| `watched int4multirange`        | the counted seconds as ranges; Postgres joins overlapping ones itself           |
| `watched_sec integer`           | their sum, kept beside for sorting and filters                                  |
| `allowance_sec`, `allowance_at` | the reserve of EARS-44 and the server time it was computed at                   |
| `first_seen_at`, `last_seen_at` | the first and the last report, server time                                      |

- **Compact.** Somebody who watches through has one range; every jump adds one. A report every 10 seconds rewrites one small row and adds none, so the size follows the viewers, not the minutes.
- **The count.** Under the lock of the row: the reserve grows by twice the time since `allowance_at`, up to 1,200 seconds; the stretches are cut to the length of the file (24 hours, `RECORDING_DURATION_SEC_MAX`, where it is not known) and what is counted already is taken out; the new seconds are added in order until the reserve is spent. Only new seconds spend it, so a repeat of a lost answer costs nothing. What did not fit goes back in the answer, without the seconds beyond the length and those counted before, or the page would send them for ever. The page keeps sending the rest every 10 seconds, also after a pause or the end, because at double speed the reserve grows no faster than it is spent, and it sends at most 50 stretches at a time. After an outage of 5 minutes at the start, 300 played seconds arrive with a reserve of 30, and the rest is counted within the next minutes.
- **What a forged client can reach.** 30 seconds at the first report, then twice real time, and 20 minutes at once after a long pause. Leaving the player running reaches a full share as well, so the number says what was played, not that somebody looked.
- **No audit trigger**, as for `presence_beats`: a measurement, not an act.
- **A source changed during a viewing.** The page that is still playing the earlier file gets 409 `RECORDING_SOURCE_CHANGED` and stops reporting; the picture goes on.

**The list.** `GET /v1/admin/events/:id/recording-views` — `platform_admin`, the role that already opens this tab; `page`, `pageSize`, `q`, `kind`, `share`, `file`, `sort`, `dir`. It is `AdminDataList` with its server paging: 050 keeps the admin lists on that module and does not move them. The share is computed from `watched_sec` and the length of the line's own file, so it never exceeds 100 %, and a person who watched two files has two lines.

**Personal data.** The row says what a person watched, so it is personal data by its link to the account. Its term is EARS-47, by the precedent of line 22 of ADR-0009 design §3: a viewing, like a rating, proves no completion, so erasure deletes it. The line itself, EN and RU, and the step in the account erasure ([#816](https://github.com/doctor-school/ds-platform/issues/816)) come in the pull request of slice 3 together with the table. The CI gate that ADR-0009 describes for such lines is not built, so the review of that pull request checks it.

### F. Endpoints and errors

| Method | Path                                                                            | Access           |
| ------ | ------------------------------------------------------------------------------- | ---------------- |
| POST   | `/v1/admin/events/:id/recordings/uploads` (`recordingId` or `kind`, file facts) | `platform_admin` |
| POST   | `/v1/admin/events/:id/recordings/uploads/:uploadId/complete`                    | `platform_admin` |
| POST   | `/v1/admin/events/:id/recordings/uploads/:uploadId/resend`                      | `platform_admin` |
| GET    | `/v1/admin/events/:id/broadcast-recordings`                                     | `platform_admin` |
| POST   | `/v1/admin/events/:id/broadcast-recordings/check`                               | `platform_admin` |
| POST   | `/v1/admin/events/:id/broadcast-recordings/:recordingRef/choose`                | `platform_admin` |
| POST   | `/v1/admin/events/:id/broadcast-recordings/:recordingRef/copy`                  | `platform_admin` |
| GET    | `/v1/admin/events/:id/recording-views`                                          | `platform_admin` |
| POST   | `/v1/events/:idOrSlug/recordings/progress`                                      | `authenticated`  |

An upload or a choice names either the recording it is for (`recordingId`), and a retired one is refused, or the `kind` of an empty slot, and an occupied slot is refused with `RECORDING_KIND_OCCUPIED`. The protocol of EARS-17 holds for the admin mutations. New codes, all 409: `RECORDING_SOURCE_NOT_READY`, `RECORDING_SOURCE_CHANGED`, `READER_CHANGED`. The upload routes answer 503 where Kinescope is not configured, as for lessons. The browser code of a storefront never calls Kinescope or our storage for any of this.

### G. Still open

| Open                                                                                                                                                                                           | The step that closes it                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| A 32 GiB file through Timeweb and into Kinescope by address                                                                                                                                    | slice 1, on stage                                                                                                   |
| Which field gives the time of a recording, and whether it is the start or the end; whether Kinescope tells when the last stream of an event ended, which would replace the two reads of part B | the first step of slice 4, on stage                                                                                 |
| How long after the end a recording of several hours is listed and ready                                                                                                                        | the trial broadcast ([#5235](https://github.com/doctor-school/ds-platform/issues/5235)) or the stage run of slice 4 |
| The hosts of the download addresses, how long one lives, and whether the file has a stable `ETag`                                                                                              | the first step of slice 5, on stage; the hosts go into ADR-0011                                                     |

### H. Slices

In the order of delivery. Each is a working whole. The migrations come after those of [#2547](https://github.com/doctor-school/ds-platform/issues/2547) and [#5236](https://github.com/doctor-school/ds-platform/issues/5236) and one at a time; that is an order, not a dependency.

| #   | Issue                                                             | Slice                                                                                                       | EARS               | Migration                                                            | Blocked by, technically                                                                                                                           |
| --- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | [#5278](https://github.com/doctor-school/ds-platform/issues/5278) | An editor uploads a recording in the admin and it plays, protected, on both sites                           | 32, 33, 34, 35, 41 | yes: nullable source, the target of a master, `recording_sources`    | —                                                                                                                                                 |
| 2   | [#5279](https://github.com/doctor-school/ds-platform/issues/5279) | An archived event is created with a file instead of a link                                                  | 36                 | no                                                                   | 1: the recording without a source and its upload                                                                                                  |
| 3   | [#5280](https://github.com/doctor-school/ds-platform/issues/5280) | Staff see who watched a recording and what share of it                                                      | 43, 44, 45, 46, 47 | yes: `recording_views`                                               | —. It works for today's RuTube recordings; if it goes before 1, it brings `recording_sources` and the `recordingId` and `reader` of part C itself |
| 4   | [#5283](https://github.com/doctor-school/ds-platform/issues/5283) | The recording of a Kinescope broadcast waits as a draft of the original, and an editor can pick another one | 37, 38, 39         | yes: the times on the broadcast record, `event_broadcast_recordings` | 1: a Kinescope recording has to play; [#5234](https://github.com/doctor-school/ds-platform/issues/5234): the broadcast record and its finish      |
| 5   | [#5281](https://github.com/doctor-school/ds-platform/issues/5281) | The recording of a broadcast is copied to our storage                                                       | 40                 | yes: the target and the progress of a copy                           | 4: the list of what to copy                                                                                                                       |
| 6   | [#5282](https://github.com/doctor-school/ds-platform/issues/5282) | The videos of recordings lie in a folder of their own in Kinescope, with readable titles                    | 42                 | no                                                                   | 1; [#4591](https://github.com/doctor-school/ds-platform/issues/4591): the folder tree                                                             |

Slices 1, 3, 4 and 5 also change the functional map (`packages/capabilities/content/event-recordings.json`), where `recording-upload-file` says today that a file cannot be uploaded. Upload and playback under DRM need stage and real credentials, so the last check of slices 1, 4 and 5 runs on the stage main slot.
