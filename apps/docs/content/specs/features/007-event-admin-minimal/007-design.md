---
title: "007 — Minimal event admin: create/edit, stream config, room control, lifecycle (Design)"
description: "Design: the authoring vertical — the event-aggregate write model + stream_config + program-PDF-in-object-storage, the single EventLifecycleState state machine (draft → published → live → ended → archived) with a server-enforced closed transition set, the seven platform_admin commands (Create/Update/ConfigureStream/Publish/OpenRoom/CloseRoom/Archive) and two admin reads, the produced projections 004/005/006 consume, and the producer side of the 004↔007 / 005↔007 / 006↔007 seams the read-side slices carried on seeds. Built on stock Refine (no admin canvas — Stage-A gap)."
slug: 007-event-admin-minimal
status: Shipped
tracker: https://github.com/doctor-school/ds-platform/milestone/7
lang: en
---

# 007 — Minimal event admin: create/edit, stream config, room control, lifecycle (Design)

## 1. Architecture overview

Feature 007 is the **authoring vertical**: the **write side** of the webinar aggregate in `apps/api` (seven `platform_admin` commands + two admin reads) plus the admin surface in `apps/admin` (stock Refine, ADR-0004). It owns the event aggregate, the `stream_config`, the program-PDF reference, and the single `EventLifecycleState` state machine. It **produces** the state the read-side slices consume — `EventLifecycleState`, the 004 `PublicEventPage`/`UpcomingBroadcastCard` projections, and the 006 stream config — and consumes only the shipped 003 auth (the `platform_admin` principal) and object storage (the program PDF binary).

```mermaid
flowchart LR
  subgraph Browser
    ADM[apps/admin — Refine: event list, create/edit form, lifecycle actions, stream config]
  end
  subgraph apps_api[apps/api — platform_admin · fast-path]
    C1[POST /v1/admin/events — CreateEvent]
    C2[PATCH /v1/admin/events/:id — UpdateEvent incl. program-PDF replace]
    C3[PUT /v1/admin/events/:id/stream — ConfigureStream]
    T1[POST /v1/admin/events/:id/publish — PublishEvent]
    T2[POST /v1/admin/events/:id/open — OpenRoom]
    T3[POST /v1/admin/events/:id/close — CloseRoom]
    T4[POST /v1/admin/events/:id/archive — ArchiveEvent]
    SM[Transition guard: closed set draft→published→live→ended→archived]
    QR[GET /v1/admin/events(/:id) — EventAdminList / EventAdminDetail]
  end
  PG[(Postgres — event aggregate + stream_config + audit_ledger)]
  S3[[Object storage — program PDF (Timeweb / MinIO)]]
  AUTH[feature 003 — platform_admin session / IdP]
  P004[feature 004 — public page / listing]
  P005[feature 005 — registration gating]
  W006[feature 006 — room admission + stream config consumer]

  ADM -->|authoring writes| C1 & C2 & C3
  ADM -->|lifecycle actions| T1 & T2 & T3 & T4 --> SM --> PG
  ADM -->|list/detail| QR --> PG
  C1 & C2 --> PG
  C2 -->|upload/replace| S3
  C3 --> PG
  ADM -. platform_admin session .-> AUTH
  PG -. EventLifecycleState + PublicEventPage projection .-> P004
  PG -. EventLifecycleState (register gating) .-> P005
  PG -. stream config + live window .-> W006
  S3 -. current programPdfUrl .-> P004
```

The authoring side is **server-authoritative and role-gated**: every command and admin read requires `platform_admin` (§7), and the state machine is enforced in the backend, never merely hidden in the Refine UI (§2). The only public output is the 004 projection — 007 writes it, 004 renders it.

## 2. The single state machine (the heart of 007)

Lifecycle is **one** `EventLifecycleState` enum field, replacing the legacy boolean scatter (`draft` / `published?` / `archive` / `visible_in_rg` / …) that made "is this event visible?" ambiguous (recon §7d). The transition set is **closed**: exactly four forward moves, each a distinct command with distinct product side-effects.

```mermaid
stateDiagram-v2
  [*] --> draft: CreateEvent
  draft --> published: PublishEvent\n(→ 004 public + 005 registration opens)
  published --> live: OpenRoom\n(→ 006 admission + presence capture starts)
  live --> ended: CloseRoom\n(→ 006 stops beats/posts, presence window bounded)
  ended --> archived: ArchiveEvent\n(manual, LD-2 → leaves public surfaces)
  archived --> [*]

  note right of draft
    Not publicly reachable (004 EARS-6).
    Editable; stream config authorable.
  end note
  note right of published
    Public page + listing live (004).
    Registration open (005).
    Stream config still correctable.
  end note
```

- **Closed set, server-enforced (EARS-7).** The only legal transitions are `draft→published`, `published→live`, `live→ended`, `ended→archived`. Every other move — `draft→live`, `published→ended`, reopening an `archived` event, or **any backward move** — is refused server-side with a 4xx; the admin UI derives the offered actions from the current state (`EventAdminDetail.validTransitions`), so an invalid transition is never even presented. Hiding it in the UI is necessary but not sufficient — the guard lives in the command handler and is asserted directly against the API (§10). **[Amended 2026-09-02 — the terminal state is renamed `hidden` and a `legacy` эфир runs a second, disjoint two-state machine; see Amendment — 2026-09-02 below.]** **[Amended 2026-12-01 ([#4412](https://github.com/doctor-school/ds-platform/issues/4412)) — the `platform` machine gains the terminal state `cancelled`, reached from `draft` and `published` by `CancelEvent`; see «Amendment — 2026-12-01» below.]**
- **No unpublish.** The PRD names no `published → draft` transition, so 007 invents none. A correction to a published event is an **edit** (`UpdateEvent`, EARS-2) or a **stream-config fix** (`ConfigureStream`, EARS-3), never a state reversal.
- **Each transition is a distinct vertical.** Publish opens public reachability + registration; open/close bound the 006 room + presence window; archive removes the event from public surfaces. Each is its own child Issue (EARS-4/5/6), and `audit_ledger` gets exactly one terminal row per transition (ADR-0003 §6).
- **`ended → archived` is manual (LD-2, owner review pending).** No scheduler, no time-based automation in wave 1 — archiving is an explicit operator command. A time-based auto-archive policy is a named wave-2 candidate. **[Amended 2026-09-02 — this command is now `HideEvent` («Скрыть») and the state is `hidden`; see Amendment — 2026-09-02 below.]**

### Amendment — 2026-09-02: the terminal state is renamed `hidden`, and a `legacy` эфир gets its own lifecycle (source: [#1748](https://github.com/doctor-school/ds-platform/issues/1748) + [#1741](https://github.com/doctor-school/ds-platform/issues/1741))

> **Status:** feature 007 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). Everything above remains the decision as originally taken, with the terminal state read under its new name. The requirements-side counterpart is [`007-requirements-en.md`](./007-requirements-en.md) / [`007-requirements-ru.md`](./007-requirements-ru.md) → «Amendment — 2026-09-02», with the identical contract. The full design — both state diagrams, the command and error tables, the admin surface — lives in [`014-design.md`](../014-event-recordings/014-design.md) §3.1 and is not duplicated here.

**Withdrawal first.** The 2026-08-17 amendment (the single edge `published → ended` behind `MarkEventEnded`) never reached production and is **withdrawn**, not superseded in place: it is removed from this design, from both requirements files and from `007-scenarios.feature`, and no implementation of it exists. The owner rejected the model on 2026-09-02: «Трансляция не может пройти вне платформы. […] у них же должен быть отдельный жизненный цикл, а не развилка из двух вариантов в одном ЖЦ.» and «сам дизайн жизненного цикла неправильный. Если это эфир, который прошёл ДО запуска платформы, то зачем там кнопка "Выйти в эфир"? Для него должен быть другой жизненный цикл!». Feature 014's EARS-18 is withdrawn with it.

**(a) `archived` → `hidden`.** The broadcast machine's terminal state is renamed: enum value `hidden`, status label «Скрыто», command label «Скрыть», command `ArchiveEvent` → `HideEvent`, event `EventArchived` → `EventHidden`. The **meaning is unchanged** — no platform surface lists the event, it is admin-only, and a direct link renders feature 004's notice. One data migration rewrites every existing `archived` row; there is no dual-read shim and no compatibility alias — database enum, Zod contract, generated SDK, admin copy and portal copy all read the new value in one cutover. Owner ruling: «Архивировать означает ровно одно — поместить в архив. […] Архив мы ПОКАЗЫВАЕМ и это легитимное название статуса. Явно надо переименовать этот статус в "Скрыто с платформы" или что-то вроде того, но точно не "Архивирован".» (Stage-A pick «1»: status «Скрыто», command «Скрыть».) The broadcast closed set therefore reads `draft → published → live → ended → hidden`, with the same four edges and the same guard.

**(b) `events.origin` and a second, disjoint machine.** Every event carries an immutable `events.origin` of `platform | legacy`, set once at creation and rejected by every update path. It selects the machine:

- `origin: platform` — feature 007's machine above, unchanged in shape.
- `origin: legacy` (an эфир held before the platform existed, or outside it) — its own closed set of exactly **two** states, `in_archive` («Архивирован» — listed and rendered in the public Archive exactly like an `ended` broadcast with a published recording) ⇄ `hidden` («Скрыто», the same admin-only meaning as above). Owner shape: «По ЖЦ архивного эфира: два состояния — "Архивирован" (отображается в Архиве) и "Скрыто"». A legacy event is **born `hidden`** while the operator prepares it (title, held-at, duration, speakers, recording) and enters the archive by explicit command.

Its two commands: `ArchiveLegacyBroadcast` («Архивировать» — the word now means precisely "place into the shown archive"), `hidden → in_archive`, refused with 409 `EVENT_NOT_FINISHED` unless a published non-retired recording already exists under 014's recording rules; and `HideLegacyBroadcast` («Скрыть»), `in_archive → hidden`. Both are ordinary `platform_admin` mutations with `If-Match` + `Idempotency-Key` and one `audit_ledger` row, exactly as every 007 transition.

**Mutual exclusion.** The machines are disjoint and share no command. Every broadcast command (`PublishEvent`, `OpenRoom`, `CloseRoom`, `HideEvent`, `ConfigureStream`) invoked on a `legacy` event, and every legacy command (`ArchiveLegacyBroadcast`, `HideLegacyBroadcast`) invoked on a `platform` event, is refused with 409 `INVALID_TRANSITION` and **no mutation**. No room record, stream config, presence window or `live` state ever exists for a `legacy` event, and the admin lifecycle bar renders only the commands of the event's own machine (still derived from `EventAdminDetail.validTransitions`) — so «Выйти в эфир» is never offered on an archival эфир.

**What does not change.** `PublishEvent` / `OpenRoom` / `CloseRoom` and their side effects are untouched, as is the terminal command's behaviour under its new name. There is still no unpublish, no backward move and no reopening of a hidden event. A cancelled or never-aired event leaves through EARS-17's terminal `cancelled` (from `draft` or `published`), never through `hidden`; such an event is a `platform` event and never becomes `in_archive`. **[Amended 2026-12-01 ([#4412](https://github.com/doctor-school/ds-platform/issues/4412), [#1814](https://github.com/doctor-school/ds-platform/issues/1814)) — no `published → hidden` edge was ever defined or built; a cancelled or never-aired event goes `published → cancelled`. See «Amendment — 2026-12-01» below.]** The admin «Архивный эфир» create surface is named here and specified in 014 (its look is Stage-A/Stage-B gated separately); the automated import of old-platform broadcasts is [#1879](https://github.com/doctor-school/ds-platform/issues/1879).

## 3. The event aggregate + stream config + program PDF

007 owns the write model; 004/005/006 read projections of it. The program-PDF **binary** lives in object storage; the aggregate holds only a reference.

```mermaid
erDiagram
    event ||--o| stream_config : "has (authored in 007)"
    event ||--o{ event_speaker : "ordered free-text entries (LD-1)"
    event {
      uuid id
      text slug
      text title
      text school "series / school kicker"
      timestamptz starts_at "canonical instant (UTC); entered + rendered as МСК"
      int duration_min
      text description
      text[] specialties "target specialty codes"
      text partner_ref "sponsor / partner reference"
      text state "EventLifecycleState: draft|published|live|ended|archived"
    }
    event_programme_file {
      uuid event_id "FK event.id"
      uuid file_id "FK files.id; the binary is in Timeweb/MinIO"
      int position "the first one is the event's program PDF"
    }
    stream_config {
      uuid event_id "FK event.id"
      text provider "closed enum: rutube | youtube | vk | cdnvideo"
      text embed_ref "provider-scoped stream reference (never URL-sniffed)"
    }
    event_speaker {
      uuid event_id "FK event.id"
      int position "ordering"
      text name
      text regalia "credentials / titles (free text, wave 1)"
    }
```

- **МСК → canonical instant (EARS-1, EARS-10).** The operator enters a date + time understood as **МСК**; the system converts and stores **one canonical UTC instant** (`starts_at`). Every absolute time — admin list/detail and the produced 004 projection — is rendered back in `Europe/Moscow` labeled **МСК** from that instant (mirrors 004 EARS-12 / 005 EARS-11 / 006 EARS-10). The stored instant never drifts to the operator's local timezone. **[Amended 2026-12-29 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547), [#4986](https://github.com/doctor-school/ds-platform/issues/4986)) — an in-person event is entered and shown in the time of its city; see «Amendment — 2026-12-29».]**
- **Speakers = ordered free-text entries (LD-1, owner review pending).** `event_speaker` is an ordered list of `{ name, regalia }` text rows. Wave 1 validates text only; **real-record references are wave 2** (bundled with speaker-directory management — a ref without a directory has nothing to point at). The list shape is extensible, so the wave-2 ref variant is an additive migration, not a reshape.
- **Stream config = explicit enum, never URL-sniffing (EARS-3).** `provider` is the closed enum `rutube | youtube | vk | cdnvideo`; `embed_ref` is the provider-scoped stream reference. The operator picks the provider explicitly and the reference is validated against that provider's real shape (`@ds/schemas` `EMBED_REF_SHAPES`): an opaque id for `rutube`/`youtube`, VK's `oid_id_hash` **triple** for `vk` (the hash is mandatory and non-derivable), and the **host-allowlisted player URL** for `cdnvideo` — the one stored-URL exception, whose `playercdn.cdnvideo.ru/aloha/players/` allowlist is the SSRF guard on the value the 006 room drops into its `<iframe src>` (the id-style providers still reject a URL-shaped paste). The 006 room instantiates the player by switching on `provider` (never parsing the URL — the legacy mistake, recon §5). Extending the enum later is an additive migration. The enum lives in `packages/schemas/` (Zod), the SSOT the API, the admin app, the DB enum, and 006 share. **[Amended 2026-12-30 ([#4987](https://github.com/doctor-school/ds-platform/issues/4987)) — `kinescope` joins the providers of an event; its reference comes from the broadcast the platform creates. See «Amendment — 2026-12-30».]**
- **Program PDF in object storage (EARS-2).** The binary is uploaded to Timeweb Object Storage (MinIO on the dev stand) — never in the repo or the DB row; the event links to its `files` row (key, size, SHA-256) through `event_programme_files`, and its program PDF is the first of those files (ADR-0016 design §2.18). **Replacing** the PDF after publish puts the new file in the first one's place so 004 serves the current file; the superseded file is no longer served. Endpoint/bucket read from `.env.local` (`.claude/rules/dev-stand.md`), never hardcoded.
- **GC-on-supersede (EARS-2, #627).** When a replacement upload successfully supersedes the previous PDF, the api **deletes the superseded object key** from object storage, so the bucket's steady state is exactly the referenced set — no orphan accumulation, and no machinery of its own. A bucket **age-based lifecycle rule was rejected**: it cannot distinguish referenced from unreferenced keys (an event's _current_ PDF may be arbitrarily old, so a blanket age rule would delete live objects), while delete-on-supersede is bounded to exactly the orphan just produced. Ordering is safety-critical: the transaction that swaps the file enqueues a retained cleanup job (012-design §5.1), so the delete fires **only after** the swap is durably committed — never before (a crash between delete and commit must not lose a still-referenced object). The worker runs every five minutes, keeps an object some link still holds, and retries a failed delete until the store confirms the object is gone; the upload is never failed over GC.

## 4. Create + edit (the authoring commands)

```mermaid
sequenceDiagram
  participant OP as Operator (Refine admin)
  participant API as apps/api (platform_admin · fast-path)
  participant S3 as Object storage (MinIO/Timeweb)
  participant PG as Postgres
  OP->>API: POST /v1/admin/events (fields + program PDF)
  API->>API: assert platform_admin (fast-path)
  API->>S3: put program PDF
  API->>PG: insert event (state = draft) + program file link + speakers + stream_config?
  API-->>OP: 201 EventAdminDetail (state draft, validTransitions=[publish])
  Note over OP,API: Later — edit / replace PDF
  OP->>API: PATCH /v1/admin/events/:id (changed fields, new PDF?)
  API->>S3: put replacement PDF under a new key
  API->>PG: update aggregate + first program file + cleanup job (GC #627)
  API-->>OP: 200 EventAdminDetail
  API->>S3: delete superseded key (cleanup worker, retried)
  Note over PG,API: 004 PublicEventPage now serves the current programPdfUrl
```

- **Create → `draft` (EARS-1).** A new event is not publicly reachable until published (004 EARS-6). Stream config may be authored at create or later.
- **Edit + PDF replace (EARS-2).** Editing works at any pre-archive state; the operator never has to unpublish to correct a detail. A replacement PDF takes the place of the event's first program file; 004's `PublicEventPage.programPdfUrl` resolves to the current object. The superseded object is then garbage-collected from storage (GC-on-supersede, §3 — post-commit, retried).

## 5. Publish / open / close / archive (the lifecycle side-effects)

```mermaid
sequenceDiagram
  participant DIR as Operator / Director (Refine admin)
  participant API as apps/api (transition guard)
  participant PG as Postgres (+ audit_ledger)
  participant P004 as 004 public
  participant P005 as 005 registration
  participant W006 as 006 room
  DIR->>API: POST /v1/admin/events/:id/publish
  API->>API: guard: state == draft ?
  API->>PG: state = published + audit_ledger row
  API-->>P004: event now publicly reachable (page + listing)
  API-->>P005: registration opens
  DIR->>API: POST /v1/admin/events/:id/open  (air day)
  API->>API: guard: state == published ?
  API->>PG: state = live + audit_ledger row
  API-->>W006: room opens — admission + presence capture start
  DIR->>API: POST /v1/admin/events/:id/close  (broadcast over)
  API->>API: guard: state == live ?
  API->>PG: state = ended + audit_ledger row
  API-->>W006: room closes — beats + posts refused, presence window bounded
  DIR->>API: POST /v1/admin/events/:id/archive  (manual, LD-2)
  API->>API: guard: state == ended ?
  API->>PG: state = archived + audit_ledger row
  API-->>P004: event leaves public surfaces (archived notice / listing drop)
```

Each transition validates the **current** state (guard §2) and refuses an out-of-order call; the side-effects (public reachability, registration, room admission/presence, archival) are consumed downstream from the single `EventLifecycleState`, never signalled by a second flag.

## 6. Admin ↔ portal single source of truth

```mermaid
flowchart TB
  SM[(EventLifecycleState — one field, written by 007)]
  SM --> ADM[admin display — EventAdminList/Detail]
  SM --> L004[004 listing + page visibility]
  SM --> R005[005 registration gating]
  SM --> A006[006 room access]
```

The state 007 writes is the **only** state everything reads (EARS-9). There is no `published?`/`archive`/`visible_in_rg` scatter to reconcile; admin and the portal cannot present a contradictory state for one event because they resolve the same field. This is the PRD "no drift" acceptance, and the direct answer to the legacy ambiguity the epic set out to kill.

## 7. Endpoint-authz classification

All 007 authoring commands, lifecycle transitions, and admin reads are classified **`access: authenticated`, `required_roles: platform_admin`, `auth_check: fast-path`** in the endpoint-authz matrix (ADR-0001 §2). Wave 1 is one trusted admin group (LD-3), so role alone is sufficient — no object-level `policy` scoping (that arrives with wave-2 manager/owner-of-record lists). DTOs are Zod schemas in `packages/schemas/` (ADR-0002 SSOT), shared by the API and the Refine admin app via the generated SDK.

| Endpoint                            | Command / read     | access        | required_roles   | auth_check | step_up (posture)                |
| ----------------------------------- | ------------------ | ------------- | ---------------- | ---------- | -------------------------------- |
| `POST /v1/admin/events`             | `CreateEvent`      | authenticated | `platform_admin` | fast-path  | high-stakes tier (introspection) |
| `PATCH /v1/admin/events/:id`        | `UpdateEvent`      | authenticated | `platform_admin` | fast-path  | high-stakes tier                 |
| `PUT /v1/admin/events/:id/stream`   | `ConfigureStream`  | authenticated | `platform_admin` | fast-path  | high-stakes tier                 |
| `POST /v1/admin/events/:id/publish` | `PublishEvent`     | authenticated | `platform_admin` | fast-path  | high-stakes tier                 |
| `POST /v1/admin/events/:id/open`    | `OpenRoom`         | authenticated | `platform_admin` | fast-path  | high-stakes tier                 |
| `POST /v1/admin/events/:id/close`   | `CloseRoom`        | authenticated | `platform_admin` | fast-path  | high-stakes tier                 |
| `POST /v1/admin/events/:id/archive` | `ArchiveEvent`     | authenticated | `platform_admin` | fast-path  | high-stakes tier                 |
| `GET /v1/admin/events`              | `EventAdminList`   | authenticated | `platform_admin` | fast-path  | —                                |
| `GET /v1/admin/events/:id`          | `EventAdminDetail` | authenticated | `platform_admin` | fast-path  | —                                |

- **Never `doctor_guest` / public (EARS-8).** No lifecycle transition or authoring write is ever callable by a doctor or a public caller; the endpoint-authz matrix + the `endpoint-authz` BLOCK guard (AGENTS.md §5) enforce it.
- **Admin mutations are high-stakes.** ADR-0001 §2.5/§8 routes admin mutations through the introspection validation tier — that is the wave-1 step-up posture; no bespoke per-action step-up is added. The admin session follows ADR-0004's **staged model** (design §3.2): wave 1 rides the shipped 003 session cookie `__Host-ds_session`; the dedicated `__Host-ds_admin_session` + mandatory 2FA for `platform_admin` is pre-pilot hardening (#718).
- **Produced public projections stay `public`.** `PublicEventPage`/`UpcomingBroadcastCard` keep 004's `public` classification — 007 authors the data, 004 owns the public read.

## 8. Admin surface (stock Refine — no canvas)

Built on **stock Refine UI** (ADR-0004 §3: Refine + custom data/auth/access providers over the NestJS API, `admin.doctor.school`). **No admin canvas exists** (recorded Stage-A gap, PRD «Approved mockup») — so, unlike 004/005/006, 007 carries **no** canvas-fidelity requirement (EARS-11).

- **Resources.** A Refine `events` resource: a list (all states, current lifecycle badge, air date/time in МСК, stream-config completeness), a create/edit form (the aggregate fields incl. the program-PDF upload and the ordered speaker list), and lifecycle **actions** (publish / open / close / archive) whose availability derives from `EventAdminDetail.validTransitions` — an action for a transition the current state disallows is never rendered (§2). **[Amended 2026-12-29 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547), [#4986](https://github.com/doctor-school/ds-platform/issues/4986)) — an in-person event is entered and shown in the time of its city; see «Amendment — 2026-12-29».]**
- **Adopt-before-bespoke (EARS-11).** The `build-ui-from-design-system` gate runs before any bespoke element; stock Refine components are the default. ADR-0013 token discipline (no arbitrary Tailwind) applies to any bespoke styling; token-lint stays green.
- **Owner checkpoint.** Keep stock Refine for the minimal admin vs commission an admin canvas is an **owner decision at the next Stage-A checkpoint** (PRD) — named, not settled here.
- **Copy & i18n (EARS-10).** All admin copy (field labels, state names, transition-action labels, validation/error messages, provider choices) resolves through the typed message catalog established in 003 (EARS-21) and reused in 004/005/006. RU ships now; no hardcoded string survives the `apps/admin` ESLint gate. Absolute times render in МСК via the shared formatter (Playwright asserts no drift by overriding `timezoneId`). **[Amended 2026-12-29 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547), [#4986](https://github.com/doctor-school/ds-platform/issues/4986)) — an in-person event is entered and shown in the time of its city; see «Amendment — 2026-12-29».]**

### Amendment — 2026-11-26 — the admin event list sorts by date and filters ([#4305](https://github.com/doctor-school/ds-platform/issues/4305))

Read with 007 requirements «Amendment — 2026-11-26» and EARS-14. Feature 007 is live in production, so this is recorded as an amendment; the list bullet under **Resources** above still holds, and this adds its order, its filters and its address.

- **Mount.** `apps/admin/app/events/page.tsx` is a thin mount of the shared admin list composition `AdminDataList` (`apps/admin/components/admin-data-list.tsx`, the 017 EARS-16 / EARS-17 / EARS-20 patterns over the `@ds/design-system` `DataTable` and `FilterBar` blocks): the search, the one-state facet, the removable chips beside «Сбросить всё», the sortable column headers and the pager are that composition's. The event list adds only its columns, the period control (`apps/admin/components/events-period-filter.tsx`, two Moscow-day inputs; an inverted «по» stays in its field marked invalid and is not applied) and the sort select. Below `md` the rows render as cards; the whole row links to the event, so there is no «Действия» column.
- **Address codec.** `apps/admin/lib/events-list.ts` is the one pure projection between the address and the view, so the unit tier pins it. The address uses the route's own parameter names (`q`, `state`, `startsFrom`, `startsTo`, `sort`, `dir`, `page`) and leaves out the screen's default order and page 1, so the plain list is the bare `/events`. A value the route would refuse — an unknown state, sort key or direction, a malformed day, a non-positive page, the «по» of an inverted period — is read as not applied rather than sent to become a 400 page; a search longer than the route's 160 characters is read as its first 160 characters. The address is written only from the change handlers — each re-reads the live address and replaces it with that view plus only what the change touched — never from an effect over the rendered address, so a typed search cannot write an older render back and Back / Forward and reload reopen the same view.
- **Order (`adminListOrderBy` in `events.repository.ts`).** One column in the requested direction; every tie-break runs in that same direction and ends on the event id, so `desc` is the exact reverse of `asc` and offset pages never repeat or skip a row. The title and the school order under the ICU Russian collation `ru-x-icu` (case-insensitive, «ё» beside «е», independent of the database default — as the 044 roster sort does); the state orders by the lifecycle enum's declared order (draft → published → live → ended → hidden → cancelled → in_archive), not by its spelling. The school and the state group many events, so inside a group the start date decides before the id. The search, the state and the Moscow-midnight period bounds build one `WHERE`, which the page and the total share.
- **Two defaults.** The endpoint without `sort` stays title ascending, because the reverse-relation picker and the staff-access event picker send no sort and list their options alphabetically; changing the endpoint's own default would reorder both pickers. The screen therefore sends `sort=startsAt&dir=desc` (`EVENT_ADMIN_LIST_SCREEN_SORT_DEFAULT` in `packages/schemas`) explicitly on every read and omits that pair from its address.

### Amendment — 2026-11-30 — the lifecycle graph and the confirmation before every transition ([#1749](https://github.com/doctor-school/ds-platform/issues/1749), [#1750](https://github.com/doctor-school/ds-platform/issues/1750))

Read with 007 requirements «Amendment — 2026-11-30», EARS-15 and EARS-16. Feature 007 is live in production, so this is recorded as an amendment; the lifecycle-actions bullet under **Resources** above still holds, and this adds what the operator sees around those actions.

- **Shared core.** The graph is the generic `@ds/design-system` block `LifecycleStepper` (`packages/design-system/src/blocks/lifecycle-stepper.tsx`): ordered `steps: {key, label, description?}[]`, a `currentKey` and a `linear` / `pair` variant; every step is a bordered card with the state name as its heading and the description in small muted text under it, for all steps at once; past steps carry a done mark, the current one the primary-action border and heading with `aria-current="step"`, later ones a muted dashed outline. From `md` up the steps are one row of equal grid columns with the connector (→ / ⇄) in the gap; below `md` a vertical list with the connector pointing down. The design system had no stepper or timeline primitive, so the adopt-before-bespoke gate recorded this as a new tokens-only block. It knows nothing about events; other fronts with a closed state machine project onto it.
- **Admin projection.** `apps/admin/lib/lifecycle.ts` adds `lifecycleSteps(origin)` (the machine's order, walked from the `ACTIONS` edge table from the machine's start state; a machine whose every edge has its opposite is a `pair`), `lifecycleHintKey(origin, state)` (`events.lifecycle.hint.<origin>.<state>`, so the two `hidden`s read differently) and `transitionConfirmation(origin, action)` (from / to / the target's hint / `oneWay` when the table holds no opposite edge). `apps/admin/components/lifecycle-graph.tsx` maps them onto the block — every step's description is its `lifecycleHintKey` sentence — above `LifecycleActions` on `apps/admin/app/events/[id]/page.tsx`.
- **Confirmation.** No modal (owner, [#1749](https://github.com/doctor-school/ds-platform/issues/1749#issuecomment-7272201587)). `apps/admin/components/lifecycle-actions.tsx` switches the bar on a button press into an inline confirm state (`TransitionConfirm`, a `role="group"` region) built from the stock design-system `Button`: the confirm (default variant, the action label) stands where the action bar's buttons stood with an `outline` «Отмена» beside it, the other actions are not rendered, and the `transitionConfirmation` lines sit above them. The confirm takes the focus on entry, except on the cancel confirm (EARS-18): its confirm is disabled until a reason category is picked, and a disabled button cannot hold the focus, so the focus goes to the category select, the operator's first required answer; Esc inside the group and «Отмена» cancel and refocus the pressed action button; a click with `detail > 1` (a double-click's tail landing on the confirm that replaced the action) never confirms. The confirm sends `lifecycleCommandRequest` as before and the state ends when the command settles, so the refusal, `lifecycleSignature` and `REFUSAL_DISMISS_MS` behaviour is unchanged.
- **Copy.** `events.lifecycle.*` in `apps/admin/messages/ru.json`: the graph label, one sentence per state per machine, and the confirmation lines («Статус сменится: {from} → {to}.», «После этого:», «Вернуть предыдущий статус будет нельзя.»).
- **E2E.** Every spec that moves an event drives the bar through `runLifecycleAction` (`packages/e2e/admin/events.ts`: click, confirm, wait for the inline confirmation to go); the `@lifecycle-confirm-journey` scenario runs in the admin `event-list` project beside the EARS-14 journey.

## 9. Seams — 007 is the producer that closes the wave-1 seams

Each seam is a **tracked** dependency (AGENTS.md §6 F-22; wired by `open-ears-issues` step 4). 004/005/006 named these seams from the **consuming** side and were built on seeds; 007 is the **producing** side. Landing 007 is what flips those slices off seeds onto the real authored aggregate.

| Seam                              | Counterpart | 007's relationship (producer)                                                                                   | "Done against the real dependency" criterion (the counterpart's)                                                  |
| --------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Auth session                      | 003         | Consumes the shipped `platform_admin` session; adds no auth primitive.                                          | The admin gate reads the live stand's real 003 `platform_admin` session.                                          |
| Public page / listing / lifecycle | 004         | **Produces** `EventLifecycleState` + `PublicEventPage`/`UpcomingBroadcastCard`; owns the transitions 004 reads. | 004 renders events authored + transitioned through 007, not seeds (the 004↔007 blocking link).                    |
| Registration gating               | 005         | **Produces** the lifecycle state 005 gates the register affordance on; publish opens registration.              | 005 gates on events published/archived through 007, not seeds (the 005↔007 blocking link).                        |
| Room admission + stream config    | 006         | **Produces** the stream config (provider enum + embed ref) + the `live` window via `OpenRoom`/`CloseRoom`.      | The 006 room opens/closes via 007 director controls and instantiates from 007-authored config (the 006↔007 link). |
| Object storage (program PDF)      | infra       | Uploads/replaces the program PDF binary in Timeweb/MinIO; the aggregate holds a reference.                      | The PDF round-trips through the dev-stand MinIO (`S3_ENDPOINT`), verified on the live stand.                      |

007 is completable end-to-end **as its own vertical**: an operator creates a draft event with fields + program PDF → publishes → configures the stream provider → opens the room → closes the room → archives — the create → publish → configure → open → close arc the 2026-07-17 webinar needs, plus archive. The 004 render, the 005 registration record, and the 006 room/presence are the boundaries of _other_ slices consuming 007's output, not unfinished parts of this one.

## 10. Test strategy

- **API command + transition guard (Vitest e2e + unit, `apps/api`):** the seven commands + two reads against dev-stand Postgres + Zitadel + MinIO, `skipIf(!DATABASE_URL || !IDP_ISSUER || !S3_ENDPOINT)`. The **transition guard** (EARS-7) is asserted **directly against the API** — every invalid jump (`draft→live`, `published→ended`, reopen `archived`, any backward move) returns 4xx regardless of the UI — plus the МСК-instant round-trip (EARS-1/10), the provider-enum validation (EARS-3), the program-PDF replace-and-serve-current + GC-on-supersede — the superseded key deleted from the real bucket after the swap; a refused delete leaves the edit committed and the next run of the cleanup worker deletes the object (EARS-2, #627), the publish/open/close/archive side-effects + one `audit_ledger` row each (EARS-4/5/6), the single-source-of-truth resolution across 004/005/006 reads (EARS-9), and the `platform_admin` fast-path authz with `doctor_guest`/public refused (EARS-8).
- **Admin browser E2E (Playwright, `apps/admin`):** the required user-journey deliverable (requirements Verification, `all` row) — an operator drives the full arc in the Refine admin on the live stand: create (fields + program PDF) → publish → configure the stream provider → open the room → close the room → archive, with the invalid-transition action never offered, an unknown provider rejected at config, and a non-`platform_admin` refused. Owned + tracked by the 007 admin-integration + E2E child Issue (`open-ears-issues` step 3a), never a bare footnote.
- **i18n + МСК (EARS-10):** the `apps/admin` no-hardcoded-strings ESLint gate + a Playwright `timezoneId`-override run asserting every absolute admin time renders in МСК with no local drift. **[Amended 2026-12-29 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547), [#4986](https://github.com/doctor-school/ds-platform/issues/4986)) — an in-person event is entered and shown in the time of its city; see «Amendment — 2026-12-29».]**
- **UI discipline (EARS-11):** stock Refine adopt-before-bespoke recorded in the PR (`registry-research:` marker); token-lint green on any bespoke styling. **No** canvas-fidelity screenshot check — no canvas exists (Stage-A gap); the keep-stock-vs-commission-canvas owner checkpoint is recorded, not a code gate.

## Amendment — 2026-10-13 — `hide_sign_up_count` ([#2913](https://github.com/doctor-school/ds-platform/issues/2913))

Read with 007 requirements «Amendment — 2026-10-13» and EARS-12. The event aggregate gains one column, `events.hide_sign_up_count boolean not null default false`, written by `CreateEvent` and `UpdateEvent` (field `hideSignUpCount` in the shared event DTO of `packages/schemas`, optional on input, default false), with a Drizzle migration backfilling `false` for existing rows. It is a plain authored attribute: no lifecycle effect, no audit-ledger row of its own beyond the ordinary `UpdateEvent` one. The admin form shows it as a checkbox with the message-catalog label «Скрыть число записавшихся». The public projections read it to emit `signUpCount: null` (019 design §9); no admin read carries the registrant count, so the editor round-trips the option's own state only. It is a display attribute, not lifecycle visibility (EARS-9).

## Amendment — 2026-10-28 — `show_presence_count` ([#2911](https://github.com/doctor-school/ds-platform/issues/2911))

Read with 007 requirements «Amendment — 2026-10-28» and EARS-13. The event aggregate gains one column, `events.show_presence_count boolean not null default false`, written by `CreateEvent` and `UpdateEvent` (field `showPresenceCount` in the shared event DTO of `packages/schemas`, beside `hideSignUpCount`; optional on input, default false), with an additive Drizzle migration under which every existing row reads `false` — the owner's «по умолчанию скрыто» covers existing events too. It is a plain authored attribute: no lifecycle effect, no audit-ledger row of its own beyond the ordinary `UpdateEvent` one. The admin form (`apps/admin/components/event-form.tsx`) shows it as a checkbox with the message-catalog label «Показывать зрителям число участников»; its look and place in the form are Stage-A gated. The count emission points read it ([`006-design.md`](../006-webinar-room/006-design.md) → «Amendment — 2026-10-28»); no admin read carries a presence count. It is a display attribute, not lifecycle visibility (EARS-9).

## Amendment — 2026-10-29 — `hide_sign_up_count` defaults to `true` ([#3479](https://github.com/doctor-school/ds-platform/issues/3479))

Read with 007 requirements «Amendment — 2026-10-29» and EARS-12. The column becomes `events.hide_sign_up_count boolean not null default true`; migration `0053_events_hide_sign_up_count_default_on` sets the new default and back-fills `true` on every existing row (the owner's «по умолчанию везде» covers existing events). The shared create DTO in `packages/schemas` defaults `hideSignUpCount` to `true` when the key is omitted, the admin create form starts the checkbox ticked, and the edit form keeps showing the event's own state. The public projections are unchanged — they already emit `signUpCount: null` / `signUps: null` while the column is `true` (019 design §9, 020 EARS-3).

## Amendment — 2026-12-01 — cancellation, in-place reschedule with a letter to registrants, and copy ([#4412](https://github.com/doctor-school/ds-platform/issues/4412), [#1814](https://github.com/doctor-school/ds-platform/issues/1814))

Read with 007 requirements «Amendment — 2026-12-01» and EARS-17…EARS-23. Feature 007 is live in production, so this is recorded as an amendment; §2–§8 above still hold and this adds the new state, the reschedule record, the two letters and the copy. The public rendering is designed in [`004-design.md`](../004-event-page-listing/004-design.md) and [`020-design.md`](../020-event-page-two-storefronts/020-design.md) → «Amendment — 2026-12-01».

**State machine.** The `platform` machine gains one terminal state; the `legacy` machine is unchanged and never reaches it.

```mermaid
stateDiagram-v2
  [*] --> draft: CreateEvent / CopyEvent
  draft --> published: PublishEvent
  draft --> cancelled: CancelEvent\n(no letter, stays non-public)
  published --> live: OpenRoom
  published --> cancelled: CancelEvent\n(cancellation letter, public page keeps the notice)
  live --> ended: CloseRoom
  ended --> hidden: HideEvent
  cancelled --> [*]
  hidden --> [*]
```

`LIFECYCLE_TRANSITIONS.platform` (`packages/schemas/src/events/events.schema.ts`) becomes `draft: ["published", "cancelled"]`, `published: ["live", "cancelled"]`, `cancelled: []`; `legacy.cancelled` is `[]`. `EventAdminDetail.validTransitions` therefore lists `cancelled` on a draft or published `platform` event, and the admin bar runs it through its own command, not through the generic transition route: that route's body schema is the transition target enum **minus** `cancelled`, so the category cannot be skipped by sending a bare target. There is no `live → cancelled` — a started broadcast ends by `CloseRoom`.

**Data model** (`packages/db/src/schema/events.ts`, one additive migration):

- `event_lifecycle_state` gains the value `cancelled`.
- New enum `event_cancellation_reason`: `moved | partner | speaker | other`; its Zod twin lives in `packages/schemas/src/events/`, and the RU labels «Перенос», «Решение партнёра», «Спикер», «Иное» in the admin message catalog.
- `events.cancelled_from event_lifecycle_state null` with `CHECK (cancelled_from in ('draft', 'published'))`; `events.cancellation_reason event_cancellation_reason null`; `events.cancellation_public_text text null` (at most 1000 characters — the Zod input and a `CHECK (char_length(cancellation_public_text) <= 1000)`); `events.replacement_event_id uuid null references events(id) on delete restrict`.
- Table CHECKs: `cancelled_from` and `cancellation_reason` are non-null **iff** `state = 'cancelled'`; `cancellation_public_text` and `replacement_event_id` are null unless `state = 'cancelled'`; `replacement_event_id <> id`. Existing rows read null in all four columns and satisfy every CHECK, so the migration needs no back-fill.

**Commands and endpoints** — the §7 posture (`authenticated`, EARS-8's role set, fast-path, high-stakes tier); each new route joins the endpoint-authz matrix.

| Endpoint                           | Command                                 | Concurrency                                                     | Refusals                                                                                                                                                                                               |
| ---------------------------------- | --------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /v1/admin/events/:id/cancel` | `CancelEvent` (EARS-17, EARS-21)        | `If-Match` + `Idempotency-Key`                                  | 409 `INVALID_TRANSITION` (not `draft` / `published`, or `legacy`); 400 (missing or unknown category, text over 1000); 412 stale `If-Match`                                                             |
| `PATCH /v1/admin/events/:id`       | `UpdateEvent` start change (EARS-19/20) | unchanged                                                       | unchanged; a `cancelled` event is refused as a `hidden` one is                                                                                                                                         |
| `POST /v1/admin/events/:id/copy`   | `CopyEvent` (EARS-22, EARS-23)          | `Idempotency-Key`; the source's `If-Match` when `asReplacement` | 400 (no `startsAt`; `CreateEvent` validation — a retired kind, a format the kind no longer allows); 409 `EVENT_NOT_CANCELLED` (`asReplacement` on a non-cancelled source); 412 stale source `If-Match` |

`CancelEvent` body: `{ reason: EventCancellationReason, publicText?: string }` (strict). `CopyEvent` body: `{ startsAt: string /* ISO instant from the МСК input */, asReplacement?: boolean }` (strict); the response is the new event's `EventAdminDetail` with `201`.

**Audit types** (`audit_ledger`, one row each, in the command's transaction — ADR-0003 §6): `event.cancelled` `{ from: 'draft' | 'published', reason }`; `event.rescheduled` `{ from, to }` (instants) on a `published` start change; `event.date_corrected` `{ from, to }` on a `live` / `ended` start change; `event.copied` on the copy `{ sourceEventId }`; `event.replacement_marked` on the cancelled event `{ replacementEventId }`. A draft start change writes only the ordinary `UpdateEvent` row. The public text does not go into the ledger.

**Read models.**

- `EventAdminDetail.cancellation: { from, reason, publicText: string | null, replacement: { id, title, startsAt, state } | null } | null` — non-null only on a cancelled event; the admin page renders it read-only (EARS-18).
- `EventAdminList` accepts `state=cancelled`; the state sort puts `cancelled` after `hidden` and before `in_archive` (EARS-14 lifecycle order).
- `PublicEventPage.cancellation: { publicText: string | null, replacement: { slug, title, startsAt, format } | null } | null` — strict, **no category field**; `replacement` is non-null only while the replacement is `published`, `live` or `ended`. The public read and its visibility rule belong to 004 and 020 (004 EARS-20, 020 EARS-30); 007 authors the columns.

**Reschedule.** `UpdateEvent` reads the event row `FOR UPDATE` in its transaction and compares the new `starts_at` with the stored one: equal — no reschedule, no row, no letter; different on `published` — `event.rescheduled` and the letter; on `live` / `ended` — `event.date_corrected`, no letter; on `draft` — nothing extra. This value comparison is the letter's only idempotency: a retried or doubled PATCH carrying the same start finds it already stored and sends nothing, and the row lock serialises two concurrent ones so only the first is a change. The endpoint's API contract is unchanged — it takes no `Idempotency-Key` and no `If-Match` (the endpoint table's «unchanged» concurrency); an operator who saves two different dates in a row makes two reschedules and two letters, which is the intended result.

**Letters.** A new sender `apps/api/src/events/event-registrant-notices.ts` owns both letters and follows the 023 school-opened notice (`apps/api/src/learning/learning.notices.ts`): inside the command's transaction it claims the recipients — the active registrations of feature 005 at the commit, a withdrawn one excluded, read from 005's registration table and never written — and after the commit, off the response path, resolves each address and sends through the `Mailer` product-notice class. The builders `eventRescheduledMessage` and `eventCancelledMessage` live in `apps/api/src/mailer/notice-emails.ts` on the shared email layout (`email-layout.ts`); dates in МСК per 004 EARS-12 as amended 2026-10-02; the link is the event page on the event's storefront (`doctors` — the doctor storefront host, `experts` — the Academy host). A failed lookup or a rejected send is logged by registration id or by count, never by address, and is not retried. A replayed `CancelEvent` `Idempotency-Key` returns the stored response and sends nothing; the reschedule letter is guarded by the value comparison above. The look and copy of both letters are the owner's Stage-A pick on the canvas `design-source/email-event-change.dc.html` before implementation. **[Amended 2026-12-29 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547), [#4986](https://github.com/doctor-school/ds-platform/issues/4986)) — an in-person event is entered and shown in the time of its city; see «Amendment — 2026-12-29».]**

**Copy mechanics.** `CopyEvent` runs `CreateEvent`'s validation on the composed input (the source's authored fields with the entered `startsAt`, `origin = platform`, `state = draft`, a new slug by the create rule), so a source whose kind was retired or whose format the kind no longer allows is refused with nothing written. One transaction copies the event row's authored and classification columns, `hide_sign_up_count`, `show_presence_count`, the active (not retired) ordered `event_experts`, project links (`event_projects`) and direction links (`event_directions`), and the `event_role_grants` whose role may bind more than one event (`congress-program-committee`; an `event-registrar` grant is one per user by the partial unique index of 044 EARS-38 and stays with the source); it does not copy `stream_config`, the seats remainder, `recording_expected_by`, the congress submission settings, the cancellation columns, registrations, recordings, presence or attendance. The program PDF is copied **before** the insert to a new object key under the copy's own slug, by the create rule (a server-side object-storage copy), and the copy gets a `files` row and a link of its own; only the first program file is copied; if the transaction then fails, the new object is deleted best-effort and a failed delete is warn-logged with the orphan key (no job covers an object whose transaction never committed). With `asReplacement` the same transaction checks the source's `If-Match`, sets `replacement_event_id` on the cancelled source (overwriting an earlier one) and appends `event.replacement_marked`.

**Admin UI** (stock Refine + `@ds/design-system`, no canvas — EARS-11):

- `apps/admin/components/lifecycle-actions.tsx`: «Отменить мероприятие» beside the forward action on a draft or published `platform` event, as an `outline` button: the forward action stays the primary one, and the destructive branch stands beside it as the secondary action (`variant` on its `ACTIONS` row in `apps/admin/lib/lifecycle.ts`). Its EARS-16 inline confirm adds a required `@ds/design-system` `NativeSelect` of the four categories (an empty «Выберите причину» placeholder, no category pre-picked) and an optional `Textarea` limited to `CANCELLATION_PUBLIC_TEXT_MAX` with a «N из 1000 символов» counter; the focus goes to the category select on entry; the confirm stays disabled until a category is picked; the one-way line is shown. The confirm sends `CancelEvent`; while it is in flight the select, the text, the confirm and «Отмена» are disabled.
- `apps/admin/lib/lifecycle.ts` / `apps/admin/components/lifecycle-graph.tsx`: `lifecycleSteps` walks the main line only (the cancel edge is not one of its steps). For a cancelled event the graph shows the main-line states up to `cancelled_from` as done, then «Отменено» as current with its hint (`events.lifecycle.hint.platform.cancelled`), and nothing after it.
- `apps/admin/app/events/[id]/page.tsx`: on a cancelled event the stream and edit cards are not rendered, and a read-only «Отмена мероприятия» card (`apps/admin/components/event-cancellation-panel.tsx`: category label, public text or «Не указан», replacement link with its state or «Не назначена») stands in their place; «Копировать» in the page header outside the lifecycle bar, opening an inline form with the required date and time (МСК) and — only on a cancelled source — the checkbox «Это замена отменённого мероприятия»; on success the router goes to the new draft's page.
- `apps/admin/components/event-form.tsx`: on a `published` event, once the start field differs from the stored value, a hint under it says the registrants will get a letter about the new time.
- The admin list's state filter gains «Отменено».

**Tests.** API e2e per handler: cancel from each allowed state with its audit row and recipient claim, every refusal with no mutation, the generic route refusing `cancelled`; the reschedule row per state and the letter only on `published`; the copy field set (copied and not-copied lists), a PDF key distinct from the source's, the validation refusal, replacement marking and its 409. The letter builders get unit tests in `notice-emails.spec.ts`; the admin journeys (cancel through the confirm, copy as replacement, the reschedule hint) are Playwright scenarios in the admin `event-list` project; the EARS-22 copy form journey is `apps/admin/e2e/event-copy.spec.ts` in the admin flows tier (`playwright.flows.config.ts`), which the `admin-e2e` CI job runs.

## Amendment — 2026-12-16 — the publish confirm warns about linked experts who are not published ([#4719](https://github.com/doctor-school/ds-platform/issues/4719))

Read with 007 requirements «Amendment — 2026-12-16» and EARS-24. Feature 007 is live in production, so this is recorded as an amendment; the confirm of «Amendment — 2026-11-30» stays as it is.

- `apps/admin/components/lifecycle-actions.tsx`: pressing the `publish` action first awaits `countUnpublishedEventExperts` (`apps/admin/providers/data-provider.ts`), with the button `loading` and the bar disabled, then enters `TransitionConfirm`. The count is an uncached walk over every page of `GET /v1/admin/event-experts?eventId=…` (012 EARS-32 `expertStatus`), bounded to 10 seconds; both roles that may publish may read it.
- The result is a number or a failure. `0` renders nothing; a number or a failure renders the stock design-system `Alert` (`warn`) above the buttons, and the confirm button, which takes the focus, points at it with `aria-describedby`; the alert is then a `note`, not a second live region.
- After the read the confirm takes the focus only from the pressed button or from `body`. An operator who went to another control keeps the focus there, and the alert keeps its live `alert` role.
- The number comes from the links at the moment of the press. Nothing is enforced on the server: a publish with unpublished experts is legal.

## Amendment — 2026-12-22 — an event's partners are organisation links ([#4609](https://github.com/doctor-school/ds-platform/issues/4609))

Feature 007 is live in production, so this is recorded as an amendment. It replaces `partner_ref` in the §3 entity diagram and the free-text sponsor/partner field of the create and edit form.

- An event's partners are `event_organisations` links to organisations from «Организации» with a role, an optional partnership level and note, and at most one active primary (ADR-0016 design §2.17). The operator keeps them on the «Партнёры» tab of the event page, through `/v1/admin/event-partners`; what the public page shows is 020 EARS-17.
- The form no longer sends `partnerRef`, and the admin API no longer reads, returns or stores it: a request that still carries the key has it ignored. The `partner_ref` column is dropped from `events`.
- `CopyEvent` (EARS-22) carries the partner as these links: the active ones, each with its role, level, note and primary mark, in the copy's transaction.

## Amendment — 2026-12-28 — an event for doctors names its specialties by a link ([#2612](https://github.com/doctor-school/ds-platform/issues/2612))

Feature 007 is live in production, so this is recorded as an amendment. It narrows `specialties` of the §3 entity diagram to the text labels of an event of the audience `experts`.

- `event_specialties` (ADR-0016 design §2.17) holds the specialties of an event of the audience `doctors`: one row per pair, `position`, `is_primary`, the retained-row lifecycle. No endpoint addresses one row: the event commands replace the whole ordered list under the event's row lock and version, writing only the rows that change.
- `EventAdminDetail` carries `specialtyLinks: [{ specialtyId, name, isPrimary }]` in the editor's order beside `specialties`, the stored text. A text left on an event for doctors is kept, shown on no public page, and seen again only if the audience becomes `experts`.
- A refusal is the 400 «invalid event payload» of the other field errors, with `issues[].params.reason`: `duplicate`, `primary`, `unknown`, `other`, `audience`.

## Amendment — 2026-12-28 — the two authoring saves are conditional ([#1719](https://github.com/doctor-school/ds-platform/issues/1719), [#1720](https://github.com/doctor-school/ds-platform/issues/1720))

Read with 007 requirements «Amendment — 2026-12-28» and EARS-25. Feature 007 is live in production, so this is recorded as an amendment.

- `PATCH /v1/admin/events/:id` and `PUT /v1/admin/events/:id/stream` require `If-Match` under the contract of the lifecycle commands: 428 absent, 412 unusable or stale, the 409 of the state first. The write is a compare-and-set on `events.version`; a program PDF uploaded for a write that then fails is deleted.
- `isEventEditable` and `isStreamConfigurable` (`packages/schemas/src/events/events.schema.ts`) are the one rule for both the server's 409 and the forms the admin offers.
- `apps/admin/lib/use-event-card.ts`: each form keeps the version it was rendered from and takes a newer one only when it shows exactly the re-read event. The page records its own applied writes as steps from the version sent to the version written, so an own write moves an open edit forward and a foreign one between them stops it.

## Amendment — 2026-12-29 — the city, the zone and the days of an in-person event ([#2547](https://github.com/doctor-school/ds-platform/issues/2547), [#4986](https://github.com/doctor-school/ds-platform/issues/4986))

Read with 007 requirements «Amendment — 2026-12-29» and EARS-26…EARS-28. Feature 007 is live in production, so this is recorded as an amendment; it replaces, for an in-person event only, the МСК entry of §3 and the МСК rendering of §8. How the values are shown is [`004-design.md`](../004-event-page-listing/004-design.md) §6.2.

**Data model** (`packages/db/src/schema/events.ts`, one additive migration, no back-fill):

- `events.settlement_id uuid null` → `settlements(id)` on delete restrict. This is the column of ADR-0016 design §2.17, delivered here; it was planned with [#4952](https://github.com/doctor-school/ds-platform/issues/4952).
- `events.venue_city text null` (at most 256 characters, the limit of a settlement title, not blank) — the name every surface prints.
- `events.venue_time_zone text null` — the IANA zone every surface computes with.
- CHECKs: `venue_city` and `venue_time_zone` are both null or both set; `settlement_id` is null unless `venue_city` is set. That an online event holds none of the three is the command's rule, like the format rule of the event kind.
- ADR-0016 design §2.17 and §5 name only `settlement_id` and `venue_fias_id`; the PR of this migration adds `venue_city` and `venue_time_zone` there, EN and RU.
- No column for the end. `duration_min` keeps its meaning; its limit is the request schema's.

**Why the zone is on the event and not derived.** Three places were weighed.

| Where                                  | A city abroad  | The book changes later                        | Reads                                                      |
| -------------------------------------- | -------------- | --------------------------------------------- | ---------------------------------------------------------- |
| Derived from the settlement            | no zone at all | moves the shown time of past events           | two joins in every list read                               |
| On the event only, without a link      | works          | nothing moves                                 | no join, but the city is only a string: no filter by place |
| **On the event, with the link beside** | works          | nothing moves; the link still names the place | no join                                                    |

The third is chosen. The settlement is where the zone comes **from** at the moment of choice; the event is where it **lives**.

**The zone of a settlement.** A committed table in `packages/schemas/src/events/region-time-zones.ts` maps a region (by its FIAS code) to its IANA zones, the main one first. Zones follow regions by law; only Yakutia has three. It is code and not a column because GAR carries no zone, the table is about ninety lines that change once in years, and a column would need a new load of the book on every environment. The search read `GET /v1/public/settlements/search` adds the zones of the region to each item. A settlement whose region is not in the table is offered with the zone list, as a typed city is.

**When the law changes a zone.** A change published in the time zone database moves only the dates after it, so past events keep their time. An event still to come keeps its instant, and the hours shown for it change with the database. The operator then corrects the start, and the letter of EARS-28 goes out.

**What this does not wait for.** The tables and the search read of [#4603](https://github.com/doctor-school/ds-platform/issues/4603) are on `main`; what keeps that Issue open is the load of the book in production. Until it is loaded, the search finds nothing there and the operator uses the typed city with a zone, which gives the same time on the sites. `events.settlement_id` stays empty on such an event and can be chosen later without moving it. [#4952](https://github.com/doctor-school/ds-platform/issues/4952) keeps `events.venue_fias_id`, the address suggested by DaData, and the city filter of the doctor feed. The import of old in-person events writes the three columns and the instant itself; the start of each is settled there.

**Commands.** `CreateEvent` and `UpdateEvent` take the time by the format of the event:

- in person: `startsAtLocal` and `endsAtLocal`, wall-clock values `YYYY-MM-DDTHH:mm` in the zone of the city;
- online and hybrid: `startsAtMsk` and `durationMin`, as today;
- the city as `settlementId`, or as `venueCity` with `venueTimeZone`; `venueTimeZone` goes with `settlementId` only where the region has several zones. The server takes the name and the zone of a settlement from the book and the table, never from the client.

The server converts the wall clock, so no browser rule decides an instant. The pair of the other format is refused with 400. `UpdateEvent` that omits the time while the zone changes reads the stored start in the old zone and writes the same hours in the new one, so the rule of EARS-28 does not depend on the form. A zone name is valid when `Intl.DateTimeFormat` resolves it and it is not an offset. `Intl.supportedValuesOf('timeZone')` is not the check: it lists one spelling of each zone (`Asia/Calcutta`) and leaves out the other valid one (`Asia/Kolkata`). An offset such as «+05:00» is refused, because Postgres reads its sign the other way round. The form gets its list from the server and not from the browser, whose spellings can differ. Each item of `GET /v1/admin/events/time-zones` carries `searchWords` from a table in code (both in `packages/schemas/src/events/`: `time-zone-search-words.ts` for the countries and the cities abroad, `region-time-zones.ts` for the regions of Russia with their centres and other cities); the `Combobox` matches them as keywords from the start of a word, puts a word typed in full first and never shows them.

**Reschedule and letters.** The comparison of `starts_at` under the row lock (EARS-19) is unchanged and is the only condition of the letter. `event.rescheduled` keeps `{ from, to }`; when the zone changed, it also carries `fromZone` and `toZone`. `EventRescheduledContent` gets the previous and the new moment each with its zone, its length and the format, and the cancellation letter gets the same for its one start; both print what the shared formatter gives. The reschedule letter also gets the previous and the new city and prints them only when they differ.

**Copy.** The three columns and the length are copied. The date field of the copy form reads in the zone of the source's city for an in-person source; `CopyEvent` takes `startsAtLocal` for such a source, converted by the server under the same refusals, and keeps the ISO `startsAt` for the other formats.

**Admin UI** (`apps/admin/components/event-form.tsx`, `@ds/design-system` primitives, no canvas):

- The city stands beside the format and above the time, because it decides how the time is read. The search is the type-ahead over the settlements read; each option names its region, since names repeat.
- `starts`, `ends`, the city and the zone are part of the form's versioned projection (EARS-25), so a refused save keeps them.
- The list and `event-facts.tsx` print through the formatter with the format, the zone and the length of the row.

**The published Congress.** It stores 2880 minutes, over today's limit of 1440, so by the code a save of its card is refused now; EARS-27 lifts that. It is also a full 48 hours from a morning start and would end on a third day. The admin fields are therefore released before the range on the sites: the operator sets the real end in between, so the sites never show the wrong days ([#5200](https://github.com/doctor-school/ds-platform/issues/5200); 004-design §6.2). Until the range is released the sites show the length in minutes, as today, and the preview line of the form shows what they show.

**Tests.** API e2e per clause as in the Verification rows 26…28; a unit table of the wall-clock conversion with a skipped and a repeated hour; the letters in `notice-emails.spec.ts`; one admin journey that creates a two-day event in another city and reads it on the public page.

## Amendment — 2026-12-30 — broadcasts run on Kinescope ([#4987](https://github.com/doctor-school/ds-platform/issues/4987))

Read with 007 requirements «Amendment — 2026-12-30» and EARS-29…EARS-34. Feature 007 is live in production, so this is recorded as an amendment; it adds a fifth provider to §3, the change of the stream during the broadcast, and the Kinescope event behind it. The room side is [`006-design.md`](../006-webinar-room/006-design.md) → «Amendment — 2026-12-30»; the integration is ADR-0017 A1 and ADR-0011 channel #13 (A3).

**Data model** (one additive migration, no back-fill):

- Table `event_kinescope_broadcasts`, at most one row per event:

| Column                                                | Meaning                                                                                                                                                 |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id uuid` (PK)                                        | the creation id; it ends the title in Kinescope, so the event can be found by it                                                                        |
| `event_id uuid` (unique)                              | → `events(id)` on delete restrict                                                                                                                       |
| `state`                                               | `creating`, `ready`, `failed`, `finishing`, `finished`                                                                                                  |
| `kinescope_event_id text`                             | null until Kinescope confirmed it; unique                                                                                                               |
| `outcome_unknown boolean`                             | committed as true **before** every call and cleared only by an answer, so a crash in mid-call also means: look before repeating (as `send` of 024 does) |
| `lease_until timestamptz`                             | the row lease of 024: the request, the sweep, «Проверить сейчас» and two operators pressing «Повторить» never work on one record at once                |
| `stream_version_seen integer`                         | `stream_config.version` at the last create or repeat; `ready` sets the stream only while it is still the same                                           |
| `failure_reason text`                                 | a code from a closed set (`refused`, `protection-not-confirmed`, `gave-up`, `not-found`); the Russian text is in the admin catalogue                    |
| `state_since timestamptz`                             | when the state was entered: the give-up time of a create or a repeat and the 24 hours after the close count from it                                     |
| `created_by`, `created_at`, `ready_at`, `finished_at` | who and when                                                                                                                                            |

- `stream_config.version integer not null default 0` (006 design): every change of the stream raises it in its own transaction.
- There is no column for the server or the key, on purpose.
- The table carries no capture trigger of 010: every sweep writes its lease, like the handoffs of 024. The change of the stream is audited on `stream_config`, each showing of the key by its own row.

**States of the broadcast.**

```mermaid
stateDiagram-v2
  [*] --> creating: «Создать трансляцию» (committed before the call)
  creating --> ready: Kinescope confirmed, or found by the creation id
  creating --> creating: outcome unknown, looked up, not found, sent again
  creating --> failed: refused, or no answer until the give-up time
  failed --> creating: «Повторить» (same record, same id)
  creating --> finishing: room closed or event cancelled
  ready --> finishing: room closed or event cancelled
  failed --> finishing: the same, and the outcome is unknown
  finishing --> finished: Kinescope confirmed the finish
  finishing --> failed: nothing found for 24 hours
  finished --> [*]
```

**Creating.**

```mermaid
sequenceDiagram
  participant O as Operator (admin)
  participant A as API
  participant K as Kinescope
  O->>A: POST /v1/admin/events/:id/kinescope-broadcast (If-Match)
  A->>A: roles, state, environment, then insert the record (creating) and COMMIT
  A->>K: first creation in this process: apply the strict DRM callback of the live project
  Note over A,K: not confirmed: failed, nothing is created
  A->>A: outcome_unknown := true, COMMIT
  A->>K: create event in the live project, title «… [creation id]»
  alt confirmed
    A->>A: one transaction: ready + id, stream config := kinescope (draft or published, stream not changed since)
    A-->>O: ready
  else refused
    A->>A: failed + reason
    A-->>O: failed, «Повторить»
  else no answer
    A-->>O: creating, «Проверить сейчас»
    Note over A,K: the sweep or the button lists the live project first
  end
```

- **What is sent.** `parent_id` = the live project; `type: recurring`; `auto_start: true`; `latency_mode: standard`; `protected: true` (false only on a local dev stand); recording on, with `record.parent_id` = the environment's video project; the title. Why each one: `one-time` ends for good after a lost signal; the reduced latency reported 2 s but stalled repeatedly, the standard one reported 8 s and played evenly; without `auto_start` somebody would have to start every signal by hand in Kinescope.
- **The title** is `<event title> [<creation id>]`; a name holds at most 140 characters, so a long event title is shortened with «…», the id stays whole. Whoever opens Kinescope can read it, and the platform can find it. It is written once: a later change of the event title does not reach Kinescope.
- **The lookup** has one limit of 20 seconds for all its reads; past it nothing is decided and the record stays `creating`. It lists the events of the live project and keeps those whose title ends with `[<creation id>]`. A recorded id always wins; with none recorded, the earliest-created is adopted; the others are deleted. They were never shown to anybody, so no signal can be on them.
- **The sweep** is the one of 024 §10.3 (`@nestjs/schedule`, `KINESCOPE_RECONCILE_EVERY_MIN`, `KINESCOPE_HANDOFF_GIVE_UP_HOURS`). It takes the records in `creating` and `finishing`, and for 24 hours after success those in `ready` and `finished`. A record given up as `failed` keeps `outcome_unknown`, so a repeat still looks first; so does one whose repeat was refused after an unanswered create.
- **Which save wins.** `ready` sets the stream only while the event is a `draft` or `published` and `stream_config.version` still equals `stream_version_seen`, under the event's row lock, and raises `events.version` and `stream_config.version`. If somebody saved another provider meanwhile, that choice stays, and the card offers «Показывать в комнате». The record itself is not part of `EventAdminDetail`, so a sweep that changes only the record never makes an open form stale (EARS-25).

**Commands and endpoints** — the posture of §7 with the roles of EARS-8 (`platform_admin`, `broadcast_director`); each new route joins the endpoint-authz matrix.

| Endpoint                                               | What it does                                                                                             | Refusals                                                                                                                                               |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /v1/admin/events/:id/kinescope-broadcast`         | `available` (the environment has a live project) and the record: state, reason, times; no Kinescope call | 404 unknown event                                                                                                                                      |
| `POST /v1/admin/events/:id/kinescope-broadcast`        | `CreateKinescopeBroadcast`; on a `failed` record, the repeat                                             | 409 `INVALID_TRANSITION` (`legacy`), 409 with the state (`ended`, `hidden`, `cancelled`), 409 `KINESCOPE_NOT_CONFIGURED`, 412 stale, 428 no `If-Match` |
| `POST /v1/admin/events/:id/kinescope-broadcast/check`  | «Проверить сейчас»: the lookup of an unknown outcome, at once                                            | 409 when the record is not `creating`                                                                                                                  |
| `POST /v1/admin/events/:id/kinescope-broadcast/ingest` | the server and the key, read from Kinescope now; `no-store`                                              | 409 `KINESCOPE_BROADCAST_NOT_READY`; 409 with the state outside `draft`, `published`, `live`; 503 `KINESCOPE_UNAVAILABLE`                              |
| `PUT /v1/admin/events/:id/stream`                      | `ConfigureStream`; the body is a typed config or `{ provider: "kinescope" }`                             | 400 a Kinescope reference in the body; 409 `KINESCOPE_BROADCAST_NOT_READY`; the rest as before                                                         |

- `ingest` takes no `Idempotency-Key`: the shared record of that header stores answers.
- `ingest` is a `POST` because each showing writes an audit row, and because no browser or proxy may keep its answer.
- `isStreamConfigurable` (`packages/schemas/src/events/events.schema.ts`) becomes `draft`, `published` and `live` on the `platform` machine. It stays the one rule for the server's 409 and for the form.
- `TYPED_STREAM_PROVIDERS` keeps leaving `kinescope` out, so the recordings (014) and the lessons (024) are not affected.

**The key never leaves its path.** The answers to a create, a read and a list of events may carry the key too, so the typed client treats every answer about a live event as secret and passes on only the fields the caller needs: no body reaches a log line, an error or a trace. The admin keeps both values in the memory of the open block only, not in the query cache of Refine, the address or the browser storage. The admin's error reports carry no response bodies.

**The stream card** (`apps/admin/components/stream-config-form.tsx`, stock components, no canvas — EARS-11). «Kinescope» stands in the provider list, where the environment allows it (EARS-34). When it is chosen, the reference field gives way to a block:

| Record                                  | What the block shows                                                                                                                      |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| none                                    | «Трансляция ещё не создана», «Создать трансляцию»; on a `draft` or `published` event with another provider: it will replace that provider |
| `creating`                              | «Создаём трансляцию…»; after an unknown outcome: «Kinescope не ответил. Проверяем, создана ли трансляция», «Проверить сейчас»             |
| `failed`                                | the reason and «Повторить»                                                                                                                |
| `ready`, the stream is Kinescope        | «Трансляция готова», «Показать сервер и ключ»                                                                                             |
| `ready`, the stream is another provider | the same and «Показывать в комнате»                                                                                                       |
| `finishing`, `finished`                 | «Трансляция завершена», nothing else                                                                                                      |

- Under the shown key: «Ключ даёт право вести эфир. Передавайте его только студии».
- On a `live` event the save and «Показывать в комнате» enter the inline confirm of EARS-16, with the text «Все, кто сейчас в комнате, увидят новый плеер. Картинка прервётся на несколько секунд.» and «Сменить стрим» / «Отмена».
- `StreamFacts`, the read-only card of the closed states, names the provider and never the key.

**After the close and the cancellation (EARS-33).** The step hangs on `endOfEvent` and on the cancellation, not on `CloseRoom` alone, because the generic transition route also performs `live → ended`. In the same transaction the record becomes `finishing`; a `failed` one with a known outcome stays as it is, since nothing was created. A `finishing` record with no Kinescope id is only looked up, never sent again: an event found is finished, and after 24 hours without one the record ends as `failed`. Finishing is two calls, always in this order: end the current stream (`PUT /v2/live/events/{id}/complete`), then delete the event (`DELETE /v2/live/events/{id}`). Ending alone does not close the key, because a recurring event under a running signal opens the next stream at once; a deletion without ending first lost the recording. `complete` with code `400223` means that no stream runs, so there is nothing to end, and a `404` on the deletion means that the event is already gone: both count as done. The recordings stay in the video project. The calls go out after the commit, off the response path, and the sweep repeats them. So a silent Kinescope never holds the director. **[Amended 2026-12-30 ([#4988](https://github.com/doctor-school/ds-platform/issues/4988)) — after a close there is a third call between the two: the recordings of the event are read (`GET /v2/live/events/{id}/videos`), and the deletion waits for them, at most 30 minutes, after which the stream is ended once more right before it; see 014 design, «Amendment — 2026-12-30», part B.]**

**Environments (EARS-34).**

| Name                        | Meaning                                                                                                                                             |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `KINESCOPE_LIVE_PROJECT_ID` | This environment's live project, created with `catalog_type: "live"`. Unset: Kinescope is not offered for events. A video project cannot serve here |

- Everything else is the configuration of 024 §10.5: the token, the callback URL and its credentials, the signing key. The lifetime of a broadcast token is its own setting (006 design).
- At boot an environment with a callback URL sends `PUT /v1/drm/auth/{KINESCOPE_LIVE_PROJECT_ID}` beside the one for its video project, with the same URL and credentials. The two calls do not depend on each other: a failure of one does not skip the other. Boot only logs a failure, so the creation does not rely on it: before the first creation in a process, the API applies the callback again itself (the `PUT` is idempotent) and remembers a confirmed one until the process ends.
- The stage slots share one live project, as they share the video project. Each slot works only on the records of its own database, so slots do not touch each other's events. The callback is the one of the main slot; for a broadcast it reads the database of the main slot (006 design), so a broadcast plays under DRM on the main slot only.
- **No `live.*` webhook.** They are unsigned, and no requirement needs them: the room learns about the picture from the player, and the platform learns the outcome of its own calls from the answers and the sweep.

**What is still open.**

| Open                                                                                                               | The step that closes it                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DRM at a change of the encryption key; the rest of DRM on a live broadcast was measured on 2026-12-30 (006 design) | The stage main slot (006 design)                                                                                                                                                                                                                                                            |
| The exact calls of a Kinescope event; that a finished recurring event refuses its key; the longest title           | Closed 2026-12-30: measured on [#4987](https://github.com/doctor-school/ds-platform/issues/4987). Ending the stream leaves the key working, deleting the event closes it (EARS-33); a name holds at most 140 characters                                                                     |
| The reconnect window                                                                                               | Kinescope's default at first; set explicitly after the trial broadcast if the default does not suit the studio                                                                                                                                                                              |
| The studio's encoder sends RTMP or RTMPS                                                                           | The trial broadcast from the studio: a computer, a phone and a slow connection, before the first real broadcast                                                                                                                                                                             |
| How the key of a broadcast is changed in Kinescope after a leak                                                    | The trial; the answer goes into the operator's instructions                                                                                                                                                                                                                                 |
| The live project on production, its encryption, and `KINESCOPE_LIVE_PROJECT_ID` there; the one of stage exists     | First the release that accepts the name `KINESCOPE_LIVE_PROJECT_ID` goes live, then the project is created and the setting is stored with `pnpm prod:api-secret`, both before the release of the creation of broadcasts ([#5235](https://github.com/doctor-school/ds-platform/issues/5235)) |

**Tests.** The rows EARS-29…EARS-34 of the requirements verification table. The fake Kinescope port gains events: it can refuse, stay silent after creating, and create a duplicate late. CI never calls Kinescope.
