# `events` — webinar event surface (007 authoring write side + 004 public read side)

The webinar event module. It hosts two surfaces over one aggregate:

- **007 authoring (write side)** — the admin **write model** of the webinar
  aggregate the rest of the epic reads projections of. `CreateEvent` + the two
  admin reads landed here; **EARS-7** lands the single closed-set lifecycle state
  machine — the server-enforced transition guard; **EARS-4** lands the first
  **named** transition command, `PublishEvent`
  (`POST /v1/admin/events/:id/publish`), which runs through that guard and
  appends its terminal `audit_ledger` row; **EARS-3** lands `ConfigureStream`
  (`PUT /v1/admin/events/:id/stream`), the explicit-provider-enum stream config
  the 006 room consumes; **EARS-5** lands the director's two air-day commands,
  `OpenRoom` (`POST /v1/admin/events/:id/open`, `published → live`) and
  `CloseRoom` (`POST /v1/admin/events/:id/close`, `live → ended`), each running
  through the EARS-7 guard and appending its terminal `audit_ledger` row;
  **EARS-6** lands the operator's manual `HideEvent`
  (`POST /v1/admin/events/:id/hide`, `ended → hidden`), the last named
  transition, after which the event leaves all public surfaces; and **EARS-2**
  lands the edit command, `UpdateEvent` (`PATCH /v1/admin/events/:id`), a
  pre-hide field edit with a **replaceable program PDF** (a new upload
  supersedes the stored reference so the 004 page serves the current file). The
  rendered stock-Refine admin surface + the browser E2E journey (incl. the admin
  publish/hide actions and the edit form) are the integration slice (#595).
- **004 public read (read side)** — the **public** endpoints over publish-safe
  projections: the event-page endpoint (`GET /v1/public/events/:idOrSlug` →
  `PublicEventPage`, 004 EARS-1), the upcoming-broadcasts listing
  (`GET /v1/public/events` → `UpcomingBroadcastCard[]`, 004 EARS-7), the
  cursor-paged upcoming/hide feed
  (`GET /v1/public/events?timeframe=upcoming|past` →
  `PublicEventListingPage`, 014 EARS-11: tab counts, ended-only newest-first
  archive and one batch-resolved `RecordingProjection` per past card; its
  `(starts_at, id)` keyset cursor is the SHARED, microsecond-exact
  `../taxonomy/public-event-cursor.ts` — never a millisecond `Date`, which
  truncates the cutoff and re-serves the row that issued it, #1888; or, in
  place of the cursor, the horizon `from`/`to` of the one listing codec with
  the doctor feed's own window and «Показать ещё» resolution, `event-horizon.ts`
  — wave-2 entry gate §4.3 D2; both reads turn a horizon range into SQL through
  the one `event-horizon-where.ts` clause, under which a «Будущие» range that
  holds today also holds the эфиры from before today's МСК midnight that are
  current: every `live` one — 004 EARS-9, #3639 — and a `published` one inside
  its six-hour air window — 004 EARS-7, #4557; every card carries its 012 `kind`, its attendance
  `format` and the colleagues' `signUpCount`, the doctor card's count via the
  shared `event-sign-ups.ts`; `signUpCount` is `null` on both hosts while the
  event's `hide_sign_up_count` option is on — 007 EARS-12 / 019 EARS-19), the Academy live read
  (`GET /v1/public/events/live` → `LiveStrip[]`, the `experts`-audience call
  of the ONE live resolution `EventsLiveService` the doctor storefront's live
  read shares — wave-2 entry gate §4.3 D5; each strip's `presenceCount`, like
  the room-entry CTA's, is `null` while the event's `show_presence_count`
  setting is off and the reader is not staff — 019 EARS-30 / 020 EARS-24 /
  006 EARS-19), the
  month-range read (`GET /v1/public/events?month=YYYY-MM` →
  `MonthBroadcastEntry[]`, 004 EARS-15: every `published`/`live`/`ended` event,
  plus the event cancelled from `published` on its day (004 EARS-21),
  whose start, as it is shown, falls in the requested month — МСК month boundaries via the
  `mskMonthRange` SSOT helper over `event-shown-time.ts` (004 EARS-12): the calendar of the
  city in person, МСК otherwise — **including the month's already-past events**),
  and the per-month counts for the month picker
  (`GET /v1/public/events/month-counts?year=YYYY` → `MonthlyEventCount[12]`,
  004 EARS-16: 12 rows incl. zero months, counting the month read's events —
  the listed cancelled one included (004 EARS-21) —
  grouped by МСК month; the 12-row fill `denseMonthlyCounts` in
  `monthly-counts.ts` is shared with the doctor counts read). Both calendar
  reads use the doctor calendar's year range (1900–2999 inclusive) and return
  400 outside it before constructing the МСК interval. The listing, the
  month read and the counts take the 014 EARS-12 Academy facets `project`,
  `expert`, `topic` — repeatable slug lists of the one listing codec
  (`ACADEMY_EVENT_FACETS_QUERY_CODEC`), turned into SQL over 012's join tables
  with the public allow-list at every hop by `academy-facets.ts`; one facet's
  values OR, the facets AND, an unknown slug reads empty and a malformed one is
  a 400. A horizon listing page also carries the facet `options` block
  (`facets`, each option counted under the other facets' selections). The
  broadcasts of one expert (`GET /v1/public/experts/:idOrSlug/broadcasts` →
  `ExpertBroadcasts`, 031 EARS-3) and the events of one partner
  (`GET /v1/organisations/:slug/events` → `OrganisationEvents`, 032 EARS-30) are
  the two reads here that hold both audiences; `EventsService.listBroadcastsOf`
  serves both, reuses the listing cards and does not touch `listingWhere`.
  `GET /v1/organisations/event-counts` → `OrganisationEventCounts` (032 EARS-32)
  is the size of the same groups for every organisation of the partners
  catalogue, from one grouped query. These two partner reads are for a signed-in
  visitor only, `no-store`; all the others are
  unauthenticated, cacheable, with no per-session variation (004 EARS-10). The
  page's **non-public visibility policy** (004 EARS-6 + EARS-20: `draft`/unknown
  → 404, byte-for-byte indistinguishable so a hidden draft leaks no oracle; hidden →
  200 notice body; `cancelled` answers by the state it left — cancelled from
  `draft` → 404 exactly as a draft, cancelled from `published` → 200 with a
  category-free `cancellation` whose `replacement` is named only while that event
  is `published`/`live`/`ended`, 007 EARS-23) and the listing's filter both derive
  from a single `@ds/schemas` SSOT — the page gate is the
  `isPublicEventPageReachable({ state, cancelledFrom })` predicate (over the
  `PUBLIC_EVENT_STATES` allow-list, not a `draft` denylist), the listing reads the
  `UPCOMING_BROADCAST_STATES` set (`published`/`live` at or after the air-window
  cutoff, ordered nearest air date first; `draft`/`ended`/`hidden` never list;
  empty → `[]`, EARS-11) plus the event cancelled from `published`, kept in its
  slot (004 EARS-21, `listedStateWhere` in `listed-cancelled.ts`; one cancelled
  from `draft` never lists). The air-window grace is for an event that can be
  live: «Будущие» keeps the cancelled event only while its start is in the
  future, so it and every «Будущие» count leave it at its start on both
  storefronts (`stillToComeWhere` in `still-to-come.ts`, which also holds
  `AIR_WINDOW_MS`; the doctor feed passes its read instant as `upcomingAt`,
  #4636); the month reads keep it on its day, past or future. 004 owns no
  write path — it reads the state 007's transitions leave; until the 007 admin
  surface ships end-to-end, the read side is driven against **seeded fixture
  events** (seam → parent #549).

The admin routes are classified `access: authenticated`, `auth_check:
fast-path` (007 EARS-8, ADR-0001 §2); `required_roles` is `platform_admin`, plus
`broadcast_director` on the rows 049 EARS-7 lists (the endpoint table below); the public
read route is `access: public`, `auth_check: none` (004 EARS-10). The global
`AuthzGuard` refuses `doctor_guest`/public callers on the admin routes and serves
the public routes without a subject. The DTO SSOT is `@ds/schemas`
(`packages/schemas/src/events`); the aggregate + speaker rows live in Postgres
via `@ds/db`; the program-PDF binary lives in object storage (the `storage`
module), only its reference on the aggregate.

## EARS-7 — the closed-set lifecycle guard

Lifecycle is one `EventLifecycleState` field with a **closed** transition set —
`draft→published→live→ended→hidden` on the platform machine, plus its terminal
`draft→cancelled` / `published→cancelled` branch that only `CancelEvent`
(EARS-17) takes (the SSOT map
`LIFECYCLE_TRANSITIONS` in `@ds/schemas`, which also holds the 014 legacy
machine's `in_archive` edges), so `live → ended` is the ONLY edge into `ended`
for a platform event. `POST /v1/admin/events/:id/transition` applies a move
**only** if it is one of the legal forward transitions (`canTransition`); every
invalid
jump — a skip-forward, any backward move, reopening `hidden`, the
`published→draft` unpublish the PRD names none, or a self-transition — is refused
server-side with a **409** state conflict (`InvalidTransitionError`), and the
state is never mutated. A target outside the closed enum is a **400** (the
`ZodValidationPipe`, before the guard). The read models carry `validTransitions`
derived from the same map, so the admin UI offers only the currently-valid move
and can never disagree with the server. This guarded transition is what the
named commands (EARS-4/5/6) run through; a move made through it directly writes
the same terminal `audit_ledger` row the named command for that edge does, keyed
to the acting principal (049 EARS-7).

## EARS-4 — the publish transition (`draft → published`)

`PublishEvent` (`POST /v1/admin/events/:id/publish`) is the first **named**
lifecycle command. It runs through the EARS-7 guard — publish is refused with a
**409** unless the event is in `draft` (any non-draft origin raises
`InvalidTransitionError`, the state untouched) — and, on success, applies the
`draft → published` move **and appends exactly one** terminal `audit_ledger` row
**atomically** (`updateStateWithAudit`, one transaction), keyed to the acting
principal (`event_type = event.published`; `metadata` carries the
aggregate id + `from`/`to`, no PD — ADR-0003 §6). Publishing is the single
visibility signal: the same `EventLifecycleState` write flips the 004 public
page + upcoming listing reachable and opens 005 registration gating — one state,
no second boolean flag (EARS-9). There is no idempotent re-publish (a second
publish from `published` is the guard's 409). The admin publish **action** (stock
Refine, offered only from `draft` via `EventAdminDetail.validTransitions`) + the
browser E2E are the integration slice (#595); this handler ships the backend
command + its Vitest e2e.

## EARS-5 — the room-control transitions (`OpenRoom` / `CloseRoom`)

The director's two air-day commands, both named lifecycle transitions running
through the EARS-7 guard on top of the shared `namedTransition` helper (the same
guard + atomic `updateStateWithAudit` path as publish). `OpenRoom`
(`POST /v1/admin/events/:id/open`) applies `published → live` — **refused with a
409 unless the event is in `published`** — and appends one terminal
`audit_ledger` row (`event_type = event.went_live`); it opens the 006 room
(admission of registered doctors + presence capture start) and flips 004's "live
now" signal off the same `EventLifecycleState`. `CloseRoom`
(`POST /v1/admin/events/:id/close`) applies `live → ended` — **refused with a 409
unless the event is in `live`** — and appends one terminal `audit_ledger` row
(`event_type = event.ended`); it closes the 006 room (admission + heartbeat/chat
acceptance stop) and **bounds the presence window** (006 EARS-7). The same
transaction writes the participation outcome of every registration (ADR-0016
design §2.19) and reports every doctor's attendance to 025 (`attendance.confirmed`,
EARS-9, #3845) through the room's `AttendanceFactsProducer` — the generic
`transition` into `ended` does too — and `PointsCredited` is published only
after the end commits. The end is ONE transaction: the state change, its audit
row and every doctor's `PointsEngine.record` commit together, so a points
`record` failure rolls the end back and the event stays `live` (the operator
retries the close). The closed-set check alone refuses every origin but `live`
(the 014 EARS-18 `published → ended` shortcut is gone, #1741); `close` also
carries the broadcast-machine guard, so it never applies to a `legacy` эфир. On
refusal the state is untouched and no audit row is written. 006's own admission/heartbeat/chat
refusal logic **consumes** this `live` window — it is out of this handler's scope
(publish EARS-4 and hide EARS-6 are the sibling transitions). Reach: 007 EARS-8

- 049 EARS-7. The admin open/close **actions** (stock Refine, each offered only
  from its valid state via `EventAdminDetail.validTransitions`) + the browser E2E
  are the integration slice (#595); this handler ships the backend commands + their
  Vitest e2e.

## EARS-2 — the edit command + replaceable program PDF (`UpdateEvent`)

`UpdateEvent` (`PATCH /v1/admin/events/:id`) edits an event's authored fields at
any **pre-hide** state and, when a replacement `programPdf` rides the same
`multipart/form-data` request, **supersedes the stored object reference** so the
004 public page serves the **current** file and the superseded file is no longer
served. The operator **never has to unpublish** to correct a detail — an edit is
**not a state reversal**: the lifecycle `state` is untouched here (the PRD names
no `published → draft`, EARS-7), and `state` is not even a field of the edit
contract, so a client cannot smuggle a transition through the edit. The request
mirrors create — a `payload` JSON field (validated against the **partial**
`UpdateEventRequestSchema` in `@ds/schemas`, every field optional with **no
default** so an omitted key leaves the stored value and `venue: null`
explicitly clears it) plus an **optional** `programPdf` file (a PDF-only
replacement carries no field edits, so an absent payload is an empty patch, not a
400). A present `speakers` list replaces the stored ordered list wholesale; the
re-entered start is re-folded into one canonical instant by `event-city.ts` (007 EARS-26, EARS-28):
`startsAtLocal` by the clock of the city in person, `startsAtMsk` otherwise; another zone
keeps the hours and moves the instant. A new
program PDF lands under a **fresh, event-scoped key** — the replacement never
overwrites the superseded object in place, so the aggregate simply points at the
new key. An edit to an **`hidden`** event is refused with a **409**
(`EventNotEditableError`; `isEventEditable` in `@ds/schemas` is the rule the
admin form reads too); an unknown id is a **404**; a malformed
field is a **400**, and on any refusal the aggregate is untouched.

**The program PDF is a file link (ADR-0016 design §2.18, #4610).** `event_programme_files`
holds the event's programme files in order; `programPdfRef` / `programPdfUrl` answer the
first one. `EventsRepository.setFirstProgrammeFile` records an upload as a `files` row with
the size and SHA-256 of its bytes and puts it in the first link's place; the other files of
the event stay. Until `events.program_pdf_ref` is dropped, triggers keep it equal to the
first file's key for a release that knows only the key; nothing in the code names it.

**GC-on-supersede (#627).** The transaction that swaps the file calls
`FilesService.release` and enqueues a `media_cleanup_jobs` row for the key it returns
(`event` / `file`), so the superseded object goes after the commit, is retried until it is
gone, and stays while another link holds it. Full rationale: 007 design §3.

## The specialties of an event (ADR-0016 design §2.17, #2612)

`event-specialties.ts` owns the link `event_specialties` of an event of the
audience `doctors`. The create, edit, copy and legacy-broadcast commands take the
whole ordered `specialtyLinks` and write it in the event's own transaction and
version (`replaceEventSpecialties`: a pair that leaves is retired, one that
returns is restored, an unchanged row is not written). An event for `doctors`
refuses the text field, one for `experts` refuses specialties, and a change of
the audience to `experts` retires the links. `publicSpecialtyNames` fills
`specialties: string[]` of the public reads: the link for `doctors`, the primary
first; the text column for `experts` until #5130.

## The programme (ADR-0016 design §2.18)

`EventProgrammeService.programmeOf(eventId)` answers `EventProgramme` (`@ds/schemas`):
days, sections, talks, their moderators and speakers, and the programme files, each list in
the order of `position`. A person is always an expert; an expert who is not public is left
out. It names no talk partner (020 EARS-17 shows partners only to a signed-in reader). No endpoint serves it
yet: the one that does checks that the event itself is public.

Reach: 007 EARS-8 + 049 EARS-7 (endpoint table). Like create it is an authoring write, not a
lifecycle transition, so it owes **no** terminal `audit_ledger` row (that obligation
attaches to EARS-4/5/6). **007 EARS-19:** a start change is the exception — under
the row lock the new `starts_at` is compared with the stored one, and a different
value appends one `event.rescheduled` row on a `published` event or one
`event.date_corrected` row on a `live` / `ended` one (`{ aggregateId, from, to }`,
the acting admin as subject) in the edit's transaction; a `draft` or an equal
start appends nothing, so a retried PATCH records once. **007 EARS-20:** the
same transaction claims the reschedule letter's recipients — the event's active
registrations (`record_status = 'active'`; a withdrawn row excluded) ride the result
as `startChange.registrants` — and after the commit `EventsService.update` hands them
to `EventRegistrantNotices` (`event-registrant-notices.ts`), which sends one letter per
registrant off the response path through the `Mailer` (link: `DOCTOR_ROUTES` on
`DOCTOR_PUBLIC_ORIGIN` for `doctors`, `ACADEMY_ROUTES` on `ACADEMY_PUBLIC_ORIGIN` for
`experts`); a rejected letter is logged by registration id, a failure before the sends
by count, never by address, never retried, and the edit never fails. A date correction
and an unchanged start send nothing.
The admin edit **form** (stock Refine, incl. the PDF
re-upload affordance) + its browser E2E are the integration slice (#595); this
handler ships the backend command + its Vitest e2e.

## 007 EARS-17 — the cancel command (`CancelEvent`)

`CancelEvent` (`POST /v1/admin/events/:id/cancel`, #4427) moves a `platform`
event from `draft` or `published` to the terminal `cancelled` state through the
same `namedTransition` guard, under the fenced protocol of the legacy commands
(`If-Match` + `Idempotency-Key`, the body in the fingerprint). The body is
strict: a required `reason` (`moved | partner | speaker | other`) and an
optional `publicText` (trimmed, ≤1000, blank → none). The left state, the
category and the text are written on the row with the state (`cancelled_from`,
`cancellation_reason`, `cancellation_public_text`; table CHECKs tie them to
`state = 'cancelled'`), and one `event.cancelled` ledger row carries
`{ from, to, reason }` — never the public text. Refused 409
`INVALID_TRANSITION` with no mutation from `live` / `ended` / `hidden` /
`cancelled` and on every `legacy` event. `cancelled` has no exit: every named
command, the generic transition route (whose body excludes `cancelled` as a
target, 400), `UpdateEvent` and `ConfigureStream` are refused on it.
`EventAdminDetail.cancellation` reads the record back. **007 EARS-21:** on a
`published → cancelled` move the same transaction claims the cancellation
letter's recipients (the active registrations, after the state write locked the
row) and `updateStateWithAudit` returns them as `cancelledRegistrants`; after the
commit `namedTransition` hands them with the committed row to
`EventRegistrantNotices.cancelled`, under the EARS-20 delivery rules (title, the
start that will not take place, in the time of the city or in МСК, the public text when given, the cancelled
page by audience; never the category). A cancelled `draft` claims and sends
nothing; a replayed `Idempotency-Key` replays the stored response and a second
cancel is refused 409, so neither sends again. The admin controls (EARS-18) and
the public rendering (004 EARS-20 / 020 EARS-30) are separate slices.

## EARS-6 — the hide transition (`HideEvent`)

`HideEvent` (`POST /v1/admin/events/:id/hide`) is the operator's **manual**
post-broadcast action — the last named lifecycle transition, running through the
EARS-7 guard on the shared `namedTransition` helper (the same guarded, audited
path as publish/open/close). It applies `ended → hidden` — **refused with a 409
unless the event is in `ended`** — and appends one terminal `audit_ledger` row
(`event_type = event.hidden`; on refusal the state is untouched and no row is
written). After hiding the event **leaves all public surfaces** off the same
`EventLifecycleState` (EARS-9): 004's upcoming listing drops it by state and its
public event page degrades to the hidden-notice body (a **200**, never a dead
404 — 004 EARS-5 renders it). `hidden` is **terminal** — there is no reopen
(EARS-7). Hiding is manual by design — **LD-2**: wave 1 has **no scheduler and no
time-based automation** that could fire the transition; a time-based auto-hide
policy is a named wave-2 candidate (a source-scan test asserts no timer primitive
exists in this module). Reach: 007 EARS-8 + 049 EARS-7. The admin hide
**action** (stock Refine, offered only from `ended` via
`EventAdminDetail.validTransitions`) + the browser E2E are the integration slice
(#595); this handler ships the backend command + its Vitest e2e.

## EARS-3 — the stream config (`ConfigureStream`)

`ConfigureStream` (`PUT /v1/admin/events/:id/stream`) records the event's stream
config as `{ provider, embedRef }`: the provider is an **explicit** member of the
closed enum `rutube | youtube` (`StreamProviderSchema` in `@ds/schemas`), and the
embed reference is the **provider-scoped stream id — never a URL to be sniffed**
(the legacy mistake, recon §5). An out-of-enum provider is a **400** at the
`ZodValidationPipe`, before the handler, so **no config is recorded** for an
unknown provider. The write is an **idempotent upsert** — one `stream_config` row
per event (`event_id` PK) — so a wrong reference is **correctable while
`published`** by replacing the single row, **with no state reversal** (US-3).
Configuring is allowed in `draft`, `published` and `live` (`isStreamConfigurable` in
`@ds/schemas`, 007 EARS-32) and a **409** (`StreamNotConfigurableError`) elsewhere. Every
applied save raises `stream_config.version` in its own transaction; on a `live` event the
service then publishes `stream-changed` to the room (`../room-channel/README.md`,
006 EARS-25). A failed publication is logged and changes nothing else. Reach: 007 EARS-8

- 049 EARS-7; it owes **no** `audit_ledger` row (that obligation attaches to the
  lifecycle transitions, EARS-4/5/6). The config is surfaced on `EventAdminDetail`
  (`streamConfig`, `null` until configured) and the 006 room instantiates the
  player from exactly this persisted config, switching on `provider`. The admin
  stream-config **form** (stock Refine) + its browser E2E are the integration slice
  (#595); this handler ships the backend command + its Vitest e2e/unit.

## EARS-29…EARS-34 — the Kinescope broadcast of an event

The platform creates the broadcast itself; nobody types its reference. `PUT …/stream`
takes `{ provider: "kinescope" }` alone and sets the event's own `ready` broadcast, else
409 `KINESCOPE_BROADCAST_NOT_READY`. Spec: 007 design, «Amendment — 2026-12-30».

- `kinescope-broadcast.service.ts` — the record (`event_kinescope_broadcasts`), by the
  record-first rules of `../integrations/kinescope/record-first.ts`: committed before the
  call, looked up before a repeat, one pass at a time. `endWithEvent` runs inside the
  transaction of the close and of the cancellation (`EventsService.endOfEvent`); the calls
  go out after the commit. The read of the recordings (014 EARS-37, #4988) goes into
  `finishInKinescope`, between its two calls.
- `kinescope-broadcast.sweep.ts` — every `KINESCOPE_RECONCILE_EVERY_MIN`: what is being
  created or finished, and late duplicates for 24 hours.
- `kinescope-broadcast.commands.ts`, `kinescope-broadcast.admin.controller.ts` —
  `GET`/`POST /v1/admin/events/:id/kinescope-broadcast`, `POST …/check`, `POST …/ingest`.
- **The stream key is a secret.** Only `…/ingest` answers with it, `no-store`, after one
  `event.stream_key_shown` audit row; nothing stores or logs it.
  `test/admin/kinescope-ingest.e2e-spec.ts` searches every table, log line and error for a
  known fake key: extend it with any new path an answer of Kinescope takes.
- `event-command-http.ts` — the precondition, the acting account and the refusals every
  admin command on an event answers with.

## What's here

| Concern                                                                                               | File                          |
| ----------------------------------------------------------------------------------------------------- | ----------------------------- |
| Module wiring                                                                                         | `events.module.ts`            |
| Admin HTTP surface (create + edit + reads + stream config + publish + open/close + hide + transition) | `events.admin.controller.ts`  |
| Public HTTP surface (event-page read + upcoming listing)                                              | `events.public.controller.ts` |
| Command body DTOs (`{ to }`, `{ provider, embedRef }`)                                                | `events.dto.ts`               |
| Authoring + guard + projection logic                                                                  | `events.service.ts`           |
| Drizzle data access (insert, reads, state update)                                                     | `events.repository.ts`        |

## Exported symbols

- **`EventsModule`** (`events.module.ts`) — registers the controllers +
  service + repository. Depends on the `@Global` `DatabaseModule` (`DRIZZLE_DB`)
  and `StorageModule` (`OBJECT_STORAGE`).
- **`EventsService`** (`events.service.ts`) — `create()` (007 EARS-1: resolves the
  city and folds the wall clock of its zone, or of МСК, into one canonical instant — `event-city.ts` —,
  uploads the
  program PDF to object storage, inserts the `draft` aggregate + ordered speaker
  rows; the slug is the title through the canonical `slugifyTaxonomyTitle`
  — Cyrillic transliterated — plus a random 8-hex suffix, `event-…` when the
  title has nothing sluggable, set once and never re-slugged on edit),
  `update()` (007 EARS-2: the pre-hide field edit — refuses an
  `hidden` event with `EventNotEditableError`, folds a re-entered start into one
  instant, replaces the ordered speaker list when present, and puts a
  replacement program PDF in the place of the event's first programme file,
  with a cleanup job for the superseded object (GC-on-supersede, #627) —
  leaving the
  lifecycle `state` untouched), `list()` (`EventAdminList`, 007 EARS-14: strict
  `q` over title/slug/school, `sort`+`dir` over one column, one `state` and a
  Moscow-day `startsFrom`/`startsTo` period, `page`/`pageSize`; every order
  ends on the id in the same direction, and no `sort` keeps the title-ascending
  order the reverse relationship and staff-access pickers rely on — the admin
  list screen asks `startsAt desc`; offset envelope with the filtered total),
  `detail()`
  (`EventAdminDetail`),
  `transition()` (007 EARS-7: the closed-set guard — validates `current → to` via
  `canTransition`, refuses an invalid move with `InvalidTransitionError`, else
  persists the new state), `publish()` (007 EARS-4: the named `draft → published`
  command — runs the guard, then persists the move + one terminal `audit_ledger`
  row atomically keyed to the acting admin), `openRoom()` / `closeRoom()` (007
  EARS-5: the director's `published → live` / `live → ended` room-control
  commands — the same guarded, audited path as publish via the shared private
  `namedTransition()` helper, appending `event.went_live` / `event.ended`;
  `closeRoom()` carries the broadcast-machine guard, so it never applies to a
  `legacy` эфир),
  `hide()` (007 EARS-6: the operator's manual `ended → hidden` command — the
  same guarded, audited path via `namedTransition()`, appending `event.hidden`;
  after it the event leaves all public surfaces off the single
  `EventLifecycleState`, LD-2 — no scheduler), and
  `publicEventPage()` (004 EARS-1 + EARS-6 + EARS-20:
  applies the non-public
  visibility policy via the `isPublicEventPageReachable` SSOT predicate — a
  `draft` event or one cancelled from `draft` → null → 404, indistinguishable
  from an unknown id; one cancelled from `published` → 200 carrying
  `cancellation` (public text + the replacement only while it is
  `published`/`live`/`ended`) — and projects the publish-safe
  allow-list `PublicEventPage`, mapping the internal `regalia` to the public
  `credentials`, carrying no partner field (020 EARS-17, #4985), and
  omitting `programPdfUrl` when absent), `eventPartners()` (020 EARS-17, #4985:
  the active `event_organisations` links whose organisation is publicly displayed,
  as `partners[].label` with the `slug` of its partner page or `null` (032
  EARS-34) and `logoUrl`, its logo signed at read time or `null` (032 EARS-5),
  the primary one first, then by title; served only to a
  signed-in caller by `events.partners.controller.ts` —
  `GET /v1/events/:idOrSlug/partners`, `no-store`, a guest is 401, a draft and an
  unknown event are one 404), and `listUpcoming()` (004 EARS-7: reads the `published`/`live` events,
  at or after `now − AIR_WINDOW_MS`, plus the event cancelled from `published`
  (004 EARS-21) while its start is in the future (`stillToComeWhere`, #4636),
  nearest air date first, and projects the
  thin `UpcomingBroadcastCard` allow-list — name-only speakers, no
  operator/commercial field), `listMonthBroadcasts()` (004 EARS-15: the month-range read —
  `published`/`live`/`ended` events, plus the event cancelled from `published`
  (004 EARS-21), inside the МСК month window from
  `mskMonthRange`, past events of the month included, projected to the
  `MonthBroadcastEntry` allow-list) and `monthlyEventCounts()` (004 EARS-16: the
  per-month counts over the month read's events for the picker year, zero-months
  filled to exactly 12 `MonthlyEventCount` rows). Projects rows to the `@ds/schemas` read models,
  including `validTransitions` from the shared closed transition map.
  `configureStream()` (007 EARS-3: the closed-provider-enum stream config — validates
  the states `isStreamConfigurable` allows, then upserts the single `stream_config` row via
  `upsertStreamConfig`, so a correction while `published` replaces it with no
  state reversal),
- **`InvalidTransitionError`** (`events.service.ts`) — the guard's HTTP-agnostic
  refusal (`from`/`to`); the controller maps it to a 409 state conflict.
- **`EventNotEditableError`** (`events.service.ts`) — EARS-2: `UpdateEvent`
  called on a `hidden` event, outside the pre-hide edit window
  (`isEventEditable`); the controller maps it to a 409 state conflict.
- **`StreamNotConfigurableError`** (`events.service.ts`) — EARS-3: `ConfigureStream`
  called in a state that takes no stream (`isStreamConfigurable`); the controller maps it to
  a 409 state conflict.
- **`EventsRepository`** (`events.repository.ts`) — the transactional insert
  (event + speakers land together or not at all), `updateEvent()` (the
  transactional field-patch + optional wholesale speaker-list replacement behind
  the EARS-2 edit command), `listAdminPage()` (EARS-14: active-row SQL search
  over title/slug/school, state and Moscow-day start-period filters, one sort
  column in either direction — title ascending without `sort` — tie-broken down
  to the id, limit/offset and the filtered total), the detail read,
  `updateStateWithAudit()` (the state write + one terminal `audit_ledger` row in
  a single transaction — behind the named transition commands, EARS-4, and the
  generic `:id/transition` guard, 049 EARS-7),
  `findByIdOrSlug()` (resolves the public read by stable slug or id), and
  `listUpcoming()` (the `published`/`live`-at-or-after-cutoff read, plus the event
  cancelled from `published` (004 EARS-21), ordered nearest
  first, with speaker rows batched in one query — no N+1), `listMonthBroadcasts()`
  (the publish-visible read, plus the event cancelled from `published`, inside a
  `[start, end)` МСК month window, `starts_at ASC`) and `monthlyCounts()` (the
  МСК-month-grouped count of the same events inside a year window) over the
  `events` / `event_experts` tables.

## Endpoints

| Route                                          | Access                                                  | Command / read                                                                                                                                                                                  |
| ---------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/admin/events`                        | `platform_admin`, `broadcast_director`                  | `CreateEvent` (multipart: `payload` JSON + optional `programPdf` file)                                                                                                                          |
| `PATCH /v1/admin/events/:id`                   | `platform_admin`, `broadcast_director`                  | `UpdateEvent` (EARS-2 pre-hide edit; multipart: optional `payload` JSON + optional `programPdf`; replace supersedes ref; 409 if `hidden`)                                                       |
| `GET /v1/admin/events?q=&page=&pageSize=`      | `platform_admin`, `broadcast_director`                  | Paged `EventAdminList`; strict query (EARS-14): `q` over title/slug/school, `sort`+`dir`, `state`, `startsFrom`/`startsTo` (the days the list shows); no `sort` = title ASC                     |
| `GET /v1/admin/events/time-zones`              | `platform_admin`, `broadcast_director`                  | `EventTimeZones` (007 EARS-26: the zones a typed city may take, each with the Russian name of its place)                                                                                        |
| `GET /v1/admin/events/:id`                     | `platform_admin`, `broadcast_director`                  | `EventAdminDetail`                                                                                                                                                                              |
| `PUT /v1/admin/events/:id/stream`              | `platform_admin`, `broadcast_director`                  | `ConfigureStream` (EARS-3 `{ provider, embedRef }` or `{ provider: "kinescope" }`; upsert; 409 outside `draft`, `published`, `live`)                                                            |
| `POST /v1/admin/events/:id/publish`            | `platform_admin`, `broadcast_director`                  | `PublishEvent` (EARS-4 `draft → published`; refused ≠ `draft`; +1 audit row)                                                                                                                    |
| `POST /v1/admin/events/:id/open`               | `platform_admin`, `broadcast_director`                  | `OpenRoom` (EARS-5 `published → live`; refused ≠ `published`; +1 `event.went_live` audit row)                                                                                                   |
| `POST /v1/admin/events/:id/close`              | `platform_admin`, `broadcast_director`                  | `CloseRoom` (EARS-5 `live → ended`; refused ≠ `live`; +1 `event.ended` audit row)                                                                                                               |
| `POST /v1/admin/events/:id/hide`               | `platform_admin`, `broadcast_director`                  | `HideEvent` (EARS-6 `ended → hidden`; manual/LD-2; refused ≠ `ended`; +1 `event.hidden` audit row)                                                                                              |
| `POST /v1/admin/events/:id/cancel`             | `platform_admin` (049 EARS-7: outside «Director reach») | `CancelEvent` (007 EARS-17 `draft\|published → cancelled`; body `{ reason, publicText? }`; `If-Match` + `Idempotency-Key`; 409 otherwise/`legacy`; +1 `event.cancelled` row `{ from, reason }`) |
| `POST /v1/admin/events/:id/transition`         | `platform_admin`, `broadcast_director`                  | `TransitionEvent` (EARS-7 closed-set guard; body `{ to }`; +1 audit row, the named command's id for that edge, actor-keyed — 049 EARS-7)                                                        |
| `GET /v1/public/events/:idOrSlug`              | **public** (no auth)                                    | `PublicEventPage` (004 EARS-1) — `draft`/unknown → 404                                                                                                                                          |
| `GET /v1/public/events` (`?upcoming`)          | **public** (no auth)                                    | `UpcomingBroadcastCard[]` (004 EARS-7) — nearest first; empty → `[]`                                                                                                                            |
| `GET /v1/public/events?timeframe=upcoming      | past`                                                   | **public** (no auth)                                                                                                                                                                            | `PublicEventListingPage` (014 EARS-11) — opaque cursor, both tab counts; past is ended-only newest-first with canonical recording state |
| `GET /v1/public/events?month=YYYY-MM`          | **public** (no auth)                                    | `MonthBroadcastEntry[]` (004 EARS-15) — МСК month window incl. the month's past events; malformed month → 400; empty → `[]`                                                                     |
| `GET /v1/public/events/month-counts?year=YYYY` | **public** (no auth)                                    | `MonthlyEventCount[12]` (004 EARS-16) — publish-visible counts per МСК month (the listed cancelled event included, 004 EARS-21), zero months included; malformed year → 400                     |

### The admin write precondition (`ETag` / `If-Match`)

Every admin route above that answers an `EventAdminDetail` — create, the detail
read, `UpdateEvent`, `ConfigureStream` and all five state-changing commands —
emits `ETag: W/"<version>"` off the `events.version` column, and the detail body
carries the same `version`. The five **state-changing** commands (`publish`,
`open`, `close`, `hide`, bare `transition`) and the two **authoring saves**
(`UpdateEvent`, `ConfigureStream`, 007 EARS-25) REQUIRE that
validator back: `If-Match` absent or blank → **428** `PRECONDITION_REQUIRED`,
unparseable (or `*`) → **412** `PRECONDITION_FAILED`, stale → **412** with
«the event changed since it was read; reload and retry». Both the weak form
`W/"7"` and a bare `7` are accepted. The check is a pre-read plus a compare-and-set
clause on the same `UPDATE`, so two operators acting from the same rendered state
cannot silently overwrite one another. Every answer carries the version its own
transaction wrote, never a later one: the admin counts its own writes by it.

A **domain 409** (`INVALID_TRANSITION`, `EVENT_NOT_PAST`, a state that allows no
edit or no stream config) is decided BEFORE the version check — a request illegal at
every version gets the reason it is illegal, not «reload and retry». A programme PDF
is uploaded after the pre-read; when the compare-and-set then misses, the uploaded
object is deleted, and the stored file stays. The specialties of an event for doctors
are written under the same compare-and-set, so a refused save leaves them too. The admin UI supplies the validator of
the state the operator saw: the lifecycle bar the page's (`apps/admin/lib/lifecycle.ts`
→ `lifecycleCommandRequest`), a form the one it was rendered from
(`apps/admin/lib/use-event-card.ts`). The list read carries
no `version` and emits no `ETag` — a validator belongs to one addressable resource.

## 020 — `EventPageView` and the participation CTA (#1764)

Feature 020 gives the platform **two storefronts and one event page**: the same
event is read on `academy.doctor.school` and on `doctor.school`, and the two must
never be able to disagree about it. So there is no second read model here. The
allow-list projection this module already owned was widened **in place** into
`EventPageView` (`packages/schemas/src/events/public-page.schema.ts`;
`PublicEventPageSchema`/`PublicEventPage` stay as aliases, so feature 004's
consumers did not move), gaining two fields: `format` — `online` · `offline` ·
`hybrid`, the axis that decides whether seats exist to run out of, deliberately
NOT 019's editorial `DoctorEventFormat` catalogue vocabulary — and `seatsLeft`,
where `null` means «no seat limit» and is a different answer from `0`. Both are
backed by additive, back-fill-safe columns (`participation_format` defaulting to
`online`, nullable `seats_left`). The doctor storefront's route
`GET /v1/storefront/doctor/events/:idOrSlug` delegates to the one
`EventsService.publicEventPage` and returns its result unchanged; the storefront
IS the envelope (header, nav, route, copy defaults), never a field of the read.

The **participation CTA** is the second half. `participation-cta.resolver.ts` is a
pure function of (lifecycle × registration × format × seats) plus the calling
host's route table, and it is the only place in the platform that decides which
affordance a viewer is offered: `register`, `registered`, `enter-room`,
`switch-to-online` (a hybrid event whose offline half is full), `sold-out` (a pure
offline event, stated honestly — no waiting list exists in the model, so none is
offered) or `unavailable`. It reads no database and knows no host;
`ParticipationService` supplies the facts, taking the registration fact from
feature 005's canonical service rather than querying `registrations` a second
time. Because the answer varies per viewer, it is served as a **sibling** read —
`GET /v1/public/events/:idOrSlug/participation` and its doctor twin — `@Public()`
with an OPTIONAL principal so a guest is told «Участвовать» instead of 401, and
`Cache-Control: private, no-store`. Folding it into the page body would have
broken 004 EARS-1's guest/principal byte-identity and poisoned that body's shared
`public, max-age=30` cache. A host whose room route does not exist yet passes
`roomPath: null` and gets `enter-room` with `href: null`: the action is a fact of
the event and the registration, the link is a fact of the host, and EARS-4
requires an impossible affordance to be absent rather than dead.
