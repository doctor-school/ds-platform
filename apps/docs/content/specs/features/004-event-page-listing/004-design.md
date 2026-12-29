---
title: "004 — Public event page & upcoming-broadcasts listing (Design)"
description: "Design: read-side of the webinar aggregate — publish-safe PublicEventPage / UpcomingBroadcastCard / MonthBroadcastEntry / MonthlyEventCount projections over the single EventLifecycleState machine; public (unauthenticated) query endpoints incl. the month-range read + per-month counts; server-rendered portal event page + listing with the «Неделя / Месяц» switcher (day-grouped week list + month calendar) built to the vendored neo-brutalist canvases; lifecycle-state render swap; archived-link notice (owner variant a); one time-display rule over the canonical instant (EARS-12, as amended); seams to 005 (registration), 006 (room), 007 (authoring)."
slug: 004-event-page-listing
status: Draft
tracker: https://github.com/doctor-school/ds-platform/milestone/7
lang: en
---

# 004 — Public event page & upcoming-broadcasts listing (Design)

## 1. Architecture overview

Feature 004 is the **read side** of the webinar aggregate. It adds two **public** (unauthenticated) query endpoints in `apps/api` over a publish-safe projection of the event read model, and two **server-rendered portal routes** (the public event page and the upcoming-broadcasts listing) built from `@ds/design-system` tokens to the vendored neo-brutalist canvases. It owns **no** write path — event authoring and the lifecycle transitions that move `EventLifecycleState` are feature 007; 004 reads the state they leave.

```mermaid
flowchart LR
  subgraph Browser
    LP[Portal /webinars — listing route SSR]
    EP[Portal /webinars/:slug — event page route SSR]
  end
  subgraph apps_api[apps/api — public read endpoints]
    Q1[GET /v1/public/events/:idOrSlug]
    Q2[GET /v1/public/events?upcoming]
    Q3[GET /v1/public/events?month=YYYY-MM]
    Q4[GET /v1/public/events/month-counts?year=YYYY]
    PROJ[Publish-safe projector]
    POL[Visibility policy]
  end
  PG[(Postgres — event read model)]

  LP -->|no auth| Q2 --> POL --> PROJ --> PG
  LP -->|"no auth — «Месяц» pane"| Q3 --> POL
  LP -->|no auth — month picker| Q4 --> PROJ
  EP -->|no auth| Q1 --> POL --> PROJ --> PG
  EP -. "«Участвовать» → registration (005) via auth (003)" .-> REG[feature 005]
  EP -. "live-state CTA → room (006)" .-> ROOM[feature 006]
  W007[feature 007 — admin authoring + transitions] -. writes EventLifecycleState .-> PG
```

The portal renders **server-side** so the sponsor's distributed link resolves to complete HTML for an unauthenticated crawler/recipient (US-1, US-5) — there is no client soft-wall (the retired legacy anti-pattern, recon §7a/§8). The only gated surface in the whole webinar flow is the **room** behind the live join path (feature 006); the page itself is always open.

## 2. The single lifecycle state machine

Public behaviour is a pure function of one enum — no boolean scatter (recon §7d). 004 **reads** these states; feature 007 **drives** the transitions.

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> published: 007 publishes
  published --> live: 007 opens the room (air time)
  live --> ended: 007 ends the broadcast
  ended --> archived: 007 archives
  published --> archived: 007 archives (cancelled/never-aired)

  note right of draft
    004: NOT publicly reachable
    page → not-found; never in listing
  end note
  note right of published
    004: public page (upcoming);
    in the upcoming listing
  end note
  note right of live
    004: public page (live signal + room CTA);
    listing card shows "live now"
  end note
  note right of ended
    004: public page (ended, no dead CTA);
    dropped from listing
  end note
  note right of archived
    004: direct link → "в архиве" notice, no CTA;
    never in listing (owner variant «а»)
  end note
```

**Visibility policy (the one table 004 owns):**

| State       | Event-page request                            | In upcoming listing?           |
| ----------- | --------------------------------------------- | ------------------------------ |
| `draft`     | not-found (≡ non-existent id)                 | no                             |
| `published` | full public page, **upcoming** render         | yes (if air-date future / now) |
| `live`      | full public page, **live** render + room CTA  | yes ("live now")               |
| `ended`     | full public page, **ended** render, no CTA    | no                             |
| `archived`  | public **"в архиве" notice**, no CTA (EARS-5) | no                             |

`draft` and `archived` are the two non-page states, and they differ deliberately: a draft was never distributed, so it is indistinguishable from a bad id (no information leak); an archived event **was** distributed (a sponsor link is in the wild), so it degrades to a readable notice rather than a dead 404 (owner decision, variant «а»). **[Amended 2026-12-01 ([#4412](https://github.com/doctor-school/ds-platform/issues/4412), [#1814](https://github.com/doctor-school/ds-platform/issues/1814)) — the `published → archived` «cancelled/never-aired» edge above was never built; a cancelled event is the state `cancelled`. Corrected diagram and visibility rows: «Amendment — 2026-12-01» below.]**

## 3. Read model & publish-safe projection

The event read model lives in Postgres (Drizzle, ADR-0003). 004 does not design the full write-side aggregate (007 owns authoring); it defines the **publish-safe projections** the public endpoints return and the columns they read.

```mermaid
erDiagram
    event ||--o{ event_speaker : "faculty (name + credentials)"
    event ||--o{ event_specialty : "targeting chips"
    event ||--o{ event_partner : "backing sponsors (label only)"
    event ||--o| event_program_file : "program PDF (0..1 public)"
    event {
      uuid id
      text slug
      text title
      text school
      timestamptz starts_at "canonical instant (UTC)"
      int duration_min
      text description
      enum state "draft|published|live|ended|archived"
    }
```

- **`PublicEventPage`** (returned by `GET /v1/public/events/:idOrSlug`) — `id, slug, title, school, startsAt, durationMin, description, speakers[]{name, credentials}, programPdfUrl?, specialties[], partners[]{label}, state`. **Excludes** every operator/commercial field and all registrant PII — the projector is an allow-list, not a redactor (a new column is invisible to the public API until explicitly added to the projection). This is the structural guard behind EARS-10 and the recon §6 lesson (the `getEmailsForOrder` roster never touches a public surface). **[Amended 2026-12-22 ([#4985](https://github.com/doctor-school/ds-platform/issues/4985)) — the public read has no `partners` field; only a signed-in user sees the partners. See «Amendment — 2026-12-22».]**
- **`UpcomingBroadcastCard`** (returned by `GET /v1/public/events?upcoming`) — `id, slug, title, school, startsAt, specialties[], speakers[]{name}, state∈{published,live}`. A thinner projection (no description, no partners, no PDF) — only the card choose-set.
- **`MonthBroadcastEntry`** (returned by `GET /v1/public/events?month=YYYY-MM`, indicative shape) — `id, slug, title, school, startsAt, state∈{published,live,ended}, participationFormat` (the format picks the zone of the pill exactly as on the card, 004 EARS-12). The month view's projection: every publish-visible event whose start instant (МСК month boundaries) falls in the requested month, **including the month's already-past (`ended`) events** — the portal renders future/today entries as pills and past days as muted aggregate notes (EARS-15/EARS-19). Same allow-list discipline as `PublicEventPage`; `draft`/`archived` have no month projection. **[Amended 2026-10-02 ([#2537](https://github.com/doctor-school/ds-platform/issues/2537)) and 2026-12-29 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547)) — the zone, its label and the range of days are shown by the one rule, 004 EARS-12 read under [004 «Amendment — 2026-12-29»](./004-requirements-en.md).]**
- **`MonthlyEventCount`** (returned by `GET /v1/public/events/month-counts?year=YYYY`, indicative shape) — 12 rows `{month, count}` counting only publish-visible events; feeds the month picker's per-month notes (EARS-16). Both month endpoints are public, cacheable, and carry the §4 short `Cache-Control` like the wave-1 reads.
- **`programPdfUrl?`** is optional: the canvas always shows a program block, but a real event may lack a PDF; the projection omits the field (never emits a broken/null link) and the page renders the program section without the download affordance when absent (EARS-2).

DTOs are Zod schemas in `packages/schemas/` (ADR-0002 SSOT), consumed by both the API and the portal via the generated SDK.

## 4. Public query endpoints

Four endpoints (the page read, the upcoming listing, the month-range read, and the per-month counts), all classified **public** in the endpoint-authz matrix (ADR-0001 §2) — the first unauthenticated classified endpoints in the webinar domain.

```mermaid
sequenceDiagram
  participant B as Browser (SSR portal)
  participant API as apps/api
  participant DB as Postgres
  B->>API: GET /v1/public/events/:idOrSlug   (no auth)
  API->>API: visibility policy (state → render mode)
  alt state ∈ {published, live, ended}
    API->>DB: read event by id/slug
    API->>API: publish-safe projection
    API-->>B: 200 PublicEventPage {state}
  else state = archived
    API-->>B: 200 PublicEventPage {state: archived}  (notice, no CTA)
  else state = draft OR unknown id
    API-->>B: 404 not-found
  end
```

- **`GET /v1/public/events/:idOrSlug`** → `PublicEventPage`. Resolves by slug (the sponsor-distributed stable link) or id. `draft`/unknown → 404; `archived` → 200 with `state: archived` (the portal renders the notice); otherwise → 200 full projection. **No auth, no cookie required**; the response is identical whether or not a session cookie is present (EARS-1).
- **`GET /v1/public/events?upcoming`** → `UpcomingBroadcastCard[]`, filtered `state ∈ {published, live} AND starts_at ≥ now() − airWindow` (a live event that started recently still lists), ordered `starts_at ASC`. The day window of a paged read (`from`, `to`, `count`) opens at 00:00 МСК; a window that holds today also holds the event that started before that midnight and is current: a `live` one (EARS-9) and a `published` one still inside `airWindow` (EARS-7). The upcoming count and the pages therefore have one boundary. **[Amended 2026-12-29 ([#4986](https://github.com/doctor-school/ds-platform/issues/4986)) — the window of an event ends at the later of its planned end and `airWindow` after its start (EARS-23, §6.2).]** The doctor feed (019), which has no overall count, shares this rule for the events from before that midnight. It applies no `airWindow` to an event that starts today: a `published` one stays listed at least until the next midnight, and a `live` one until it ends. Empty result is a valid `200 []` (the portal renders the empty-state, EARS-11).
- **`GET /v1/public/events?month=YYYY-MM`** (indicative) → `MonthBroadcastEntry[]`, filtered `state ∈ {published, live, ended} AND starts_at within the requested month` (МСК month boundaries) — past events of the month included by design (EARS-15), ordered `starts_at ASC`. An empty month is a valid `200 []` (the grid renders with no pills/notes). **[Amended 2026-10-02 ([#2537](https://github.com/doctor-school/ds-platform/issues/2537)) and 2026-12-29 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547)) — the zone, its label and the range of days are shown by the one rule, 004 EARS-12 read under [004 «Amendment — 2026-12-29»](./004-requirements-en.md).]**
- **`GET /v1/public/events/month-counts?year=YYYY`** (indicative) → `MonthlyEventCount[12]` for the picker (EARS-16).
- **Caching.** Both are public and cacheable; responses carry a short `Cache-Control` max-age so the SSR render and any CDN edge cache stay fresh against a lifecycle transition (a `live`↔`ended` flip must surface within the max-age — this backs the "never stale" half of EARS-9). No per-user variation ⇒ safe shared cache.

## 5. Portal routes (server-rendered, canvas-faithful)

Two Next.js 15 routes in `apps/portal`, server-rendered, built from `@ds/design-system` tokens to the vendored canvases (ADR-0013; canvas = fidelity spec).

### 5.1 Event page — `/webinars/:slug` (`event-page.dc.html`)

- Blue poster header (breadcrumbs, uppercase school kicker, `clamp(30px,5.5vw,50px)` H1, specialty chips `2px #6BB1F7`, rotated status badge) with the status card pulled up `-80px`, reusing the webinar-card geometry (desktop `196px 1fr` + 2px border + `6px 6px 0` shadow, time 56px; mobile ≤900 flat full-bleed, time 40px).
- **Status render swap** driven by the projection `state` (the canvas `status` prop enum `upcoming | live | ended`): the hero badge, the time plate, the CTA pair, and the footer CTA band all swap (EARS-4). `archived` → the "в архиве" notice variant with no CTA (EARS-5), the fourth render mode 004 adds beyond the canvas's three (the canvas encodes `upcoming|live|ended`; the archived notice is a 004 addition on the same shell — a text notice replacing the status card's CTA column, no new geometry). **[Amended 2026-09-02 (feature 007) — the state named `archived` here is renamed `hidden` (status «Скрыто», command «Скрыть») and `EventArchived` becomes `EventHidden`; the meaning and every 004 rule are unchanged. An `origin: legacy` event runs a separate two-state lifecycle. See [`007-requirements-en.md`](../007-event-admin-minimal/007-requirements-en.md) → Amendment — 2026-09-02.]**
- Body: two columns `1fr 380px` (program rows `96px 1fr`, sponsor plate, speaker cards `4px 4px 0`); bottom blue CTA band.
- **The one CTA.** «Участвовать» is the single primary action (EARS-3). It links into the registration route (feature 005) with the event slug as context; a guest is bounced through auth (003) and returns. In the `ended` render the CTA column shows the ended affordance (recording/materials copy per canvas) with **no** participation link; in `live` it routes toward the room (006).

### 5.2 Listing — `/webinars` (`events-feed.dc.html`, minimal wave-1 cut)

- Blue poster header + a **day-grouped** card list (the §09 rhythm: desktop day header = label + 2px ink rule, margins 48/24, card list `gap:28px`; mobile day header = full-bleed section band `margin:0 -16px`, cards bleed `gap:0`), each card the `unit-event-card.dc.html` unit.
- **Scope cut (owner PRD scope).** The vendored listing canvas also carries a specialty filter, week-paging, and free-text search — those are later wave-2 slices and are **not built** in 004 (named out-of-scope, requirements Scope). What 004 does build around the week list is the «Неделя / Месяц» view switcher and the month-calendar view (§5.4). The card unit and the §09 rhythm are in scope; the filter/search chrome is not.
- **Empty state** (EARS-11): the canvas dashed-border empty block ("no upcoming broadcasts") when the projection is `[]`.
- Cards link to `/webinars/:slug` (EARS-8).

### 5.3 Cross-surface consistency (EARS-9)

Both routes read `state` from the same projection sourced from the same `EventLifecycleState` column — there is no second source of truth to drift. A live event's card and page both derive "live now" from `state === 'live'`; the short cache max-age (§4) bounds how long a just-transitioned event can look stale. The month view's red live pill (§5.4) reads the same column — three surfaces, one state. **[Amended 2026-09-02 (feature 007) — the state named `archived` here is renamed `hidden` (status «Скрыто», command «Скрыть») and `EventArchived` becomes `EventHidden`; the meaning and every 004 rule are unchanged. An `origin: legacy` event runs a separate two-state lifecycle. See [`007-requirements-en.md`](../007-event-admin-minimal/007-requirements-en.md) → Amendment — 2026-09-02.]**

### 5.4 Month view of `/webinars` (wave-2 slice #701; canvas: the month view of `events-feed.dc.html` — the earlier `events-feed-month.dc.html` is archived)

- **Switcher.** The listing route carries the «Неделя / Месяц» switcher (EARS-18): «Неделя» renders §5.2's day-grouped list (default), «Месяц» renders the month calendar; both panes public, switching loss-free (view selection is presentation state, e.g. a query param — no auth, no mutation). _Superseded by 004 «Amendment — 2026-10-05»: no switcher; «Календарь на месяц →» / «← Лента событий» switch the views of the same page, tense and facets kept._
- **Data.** The pane reads `MonthBroadcastEntry[]` for the shown month plus `MonthlyEventCount[]` for the picker year (§3/§4). Month paging ‹ › and picker selection just re-query the month — pure reads (EARS-17).
- **Rendering (EARS-19).** Desktop: 7-column grid, event pills (`time · title`), red live pill from `state === 'live'`, muted aggregate notes on past days, today outline, state legend. Mobile (≤900): dot-grid calendar (event dots, red live dot, muted past dot) + selected-day agenda below with a past-/empty-day note. Both breakpoints × both themes.
- **Build approach (epic-brief verdict).** Adopt the **shadcn event-calendar blocks** (brief adopt-vs-build table); final block pick at delivery via the `build-ui-from-design-system` gate; adopted blocks are re-skinned to the vendored canvas geometry with `@ds/design-system` tokens. Stage A is satisfied by the owner-approved canvas; Stage B live verify applies at delivery.

## 6. Timezone presentation (МСК)

The read model stores `starts_at` as a canonical UTC instant (ADR-0003). Every surface formats it in `Europe/Moscow` with an explicit **МСК** label (EARS-12) via a shared formatter — the presentation never reads the viewer's local timezone. This closes the legacy gap (recon §7d: "always Moscow, no TZ") by making МСК **explicit and single-sourced** rather than implicit. Playwright asserts no local drift by overriding `timezoneId` in the E2E run. **[Amended 2026-10-02 ([#2537](https://github.com/doctor-school/ds-platform/issues/2537)) and 2026-12-29 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547)) — the zone, its label and the range of days are shown by the one rule, 004 EARS-12 read under [004 «Amendment — 2026-12-29»](./004-requirements-en.md).]**

### 6.1 Amendment — 2026-10-02 — the viewer-zone mechanism ([#2537](https://github.com/doctor-school/ds-platform/issues/2537))

The rule is 004 EARS-12 read under [«Amendment — 2026-10-02»](./004-requirements-en.md); this section records how it is built. **[Amended 2026-12-29 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547)) — the label counts from Moscow time and an in-person event takes the zone of its city: §6.2.]**

- **One formatter.** A pure, React-free `formatEventTime({ startsAt, participationFormat, viewerZone })` in `packages/schemas/src/events/event-time.ts` (beside the calendar-entry builder of 005-design §6.3, so `apps/api` and `apps/admin` — which cannot depend on `@ds/events-storefront` and its `next`/`react` peers — import it directly) returns `{ date, time, zoneLabel, groupDay, groupMonth }`. `viewerZone` is ignored for `offline` (always `Europe/Moscow`). The zone label is computed from the offset at that instant (`Intl.DateTimeFormat(…, { timeZoneName: 'longOffset' })`): `+03:00` → «МСК», otherwise «GMT±N[:MM]». The four copied `msk` helpers (registry row «Event time formatter») and the mailer's `formatCongressEventDate` (`apps/api/src/mailer/notice-emails.ts`) collapse into it; the admin (007) and the mailer call it with `viewerZone: 'Europe/Moscow'`. `@ds/events-storefront` re-exports it from its root subpath for the storefront hosts and adds only the React side (`useViewerZone`). Delivered by [#2539](https://github.com/doctor-school/ds-platform/issues/2539).
- **Viewer zone.** `Intl.DateTimeFormat().resolvedOptions().timeZone`, read once on the client by a `useViewerZone()` hook in `@ds/events-storefront/ui`; it returns `Europe/Moscow` during the server render and the first client render, then the resolved zone after mount — so the server HTML and the hydration pass agree and only the post-mount re-render swaps online/hybrid times.
- **No layout shift.** Time slots render with a reserved inline size equal to the longest label of the slot («GMT+10:30»-wide, a design-system token, never an arbitrary value) and `font-variant-numeric: tabular-nums`; the swap changes text only.
- **Grouping.** The list and calendar blocks group by the formatter's `groupDay` / `groupMonth`, never by a Moscow date computed separately. The month-range read and the per-month counts accept an optional `tz` query parameter (an IANA zone validated against `Intl.supportedValuesOf('timeZone')`, invalid → `400`): online and hybrid events are bounded in `tz`, offline events in `Europe/Moscow`; the parameter is absent on the server render, which bounds everything in Moscow, and the client re-reads with `tz` after mount when the viewer is not in Moscow time. The response stays publish-safe and cacheable per `(month, tz)`.
- **Hybrid venue line.** The venue block renders `formatEventTime` once more with `viewerZone` = the venue's IANA zone; the venue (address and IANA zone) is a field of the event's venue — the address from [#2517](https://github.com/doctor-school/ds-platform/issues/2517), the IANA zone and its exposure on the public projections from [#2547](https://github.com/doctor-school/ds-platform/issues/2547) — and an event with no venue renders no venue line.
- **Projection field.** `PublicEventPage`, `UpcomingBroadcastCard` and `MonthBroadcastEntry` add `participationFormat` (`online | offline | hybrid`, publish-safe) to their allow-lists — the formatter needs it, and it is the only new field.
- **Emails and SMS** call the same formatter with `viewerZone: 'Europe/Moscow'`.

### 6.2 Amendment — 2026-12-29 — the zone of the city and the range of days ([#2547](https://github.com/doctor-school/ds-platform/issues/2547), [#4986](https://github.com/doctor-school/ds-platform/issues/4986))

The rule is 004 EARS-12 and EARS-22…EARS-24 read under [«Amendment — 2026-12-29»](./004-requirements-en.md); this section records how it is built. It replaces, in §6.1, the «GMT±N» label, `Europe/Moscow` for `offline`, and the source of the hybrid venue line. Where the zone comes from is 007's ([`007-design.md`](../007-event-admin-minimal/007-design.md) → «Amendment — 2026-12-29»).

- **The formatter.** `formatEventTime` (`packages/schemas/src/events/event-time.ts`) also takes `durationMin` and `venueTimeZone`. For `offline` the zone is `venueTimeZone`, or `Europe/Moscow` when it is absent, whatever `viewerZone` says. It also returns the range of dates (with and without the year), the range of weekdays, the list of days as `YYYY-MM-DD`, and the length as shown («90 минут» or «2 дня»).
- **The label.** It is the difference of two offsets at the start instant: the shown zone's minus Moscow's. Moscow's own offset is read at that instant too and not written as +3, so an archive event of a year when Moscow lived by another offset is labelled correctly.
- **The width.** The longest label has nine characters («МСК+10:45»), as the longest one before it had, so `min-w-zone-label` keeps its `10ch`. Only online and hybrid times are swapped after hydration.
- **One SQL fragment for the shown day.** The reads need the same day in Postgres. One fragment in `apps/api/src/events/` gives the zone of a row — for `offline` the event's `venue_time_zone`, or Moscow; for the other formats the zone the read already uses — and the first and the last shown day from it. The month reads, the per-month counts, the day window of both feeds, the order of day groups and the admin list (007 EARS-14) take the day from this fragment.
- **Order.** The reads order by the shown day, then by the order inside a day of EARS-12 with the shown time, then by the instant and the id, so a page of the feed ends at the same place on every read. After hydration online and hybrid times change, so the shared list core groups and orders the loaded cards again by what they then show.
- **Month reads.** A month holds an event when its first shown day is before the end of the month and its last one is not before the beginning. The read first narrows `starts_at` to the month widened by 15 days back and one day forward, so the index on `starts_at` still serves it; 15 days are the longest event (14 days, 007 EARS-27) and a day of zone difference.
- **Still to come.** `apps/api/src/events/still-to-come.ts` keeps the one predicate: `now` is not after `starts_at` plus the greater of `duration_min` and `AIR_WINDOW_MS`. This is the exact complement of `eventHasPassed` (024 EARS-58), which already reads this way. `stillToComeWhere`, `eventStartsInRange` and the «Предстоящие» membership of `registration.repository.ts` all move onto it. `broadcastGroups` of the expert and partner pages (031 EARS-3, 032 EARS-30) reads `stillToComeWhere` and moves with it.
- **Day window of a feed.** An event belongs to a window by its first shown day. A window that holds today also holds the events of earlier days that are still to come, as in §4; the list puts an event over several days from there under «Сегодня». The doctor feed keeps its own rule for a one-day event of today (§4).
- **Projections.** `PublicEventPage`, `UpcomingBroadcastCard`, `MonthBroadcastEntry`, the doctor event card, the «Мои события» row and the return-context card of the sign-in carry `venueCity`, `venueTimeZone` and `durationMin` where they do not yet. All three are publish-safe. The doctor card's `city` is `venueCity`, so the format mark of 019 EARS-2 gets its city. `EventLiveStrip` carries only `endsAt` today and is formatted in the viewer's zone; it gets `startsAt`, the format, the zone and the length, because an in-person event can be opened as `live` too.
- **City filter.** The `city` facet of the doctor feed (019 LD-4) keeps receiving no options from this work. It should filter by the settlement and not by a name, because names repeat; it comes with [#4952](https://github.com/doctor-school/ds-platform/issues/4952).
- **Letters.** The senders pass the format, the zone and the length to the formatter instead of pinning Moscow; only an `offline` event changes its text.
- **Structured data.** `startDate` and `endDate` would be ISO 8601 with the numeric offset of the zone the server renders in. No such block exists on `main`, and this work adds none.
- **The published Congress.** Its stored length is 2880 minutes from a morning start, so by EARS-22 it ends on the morning of a third day and would read «23–25 апреля · 3 дня». The order is therefore fixed: the admin fields of 007 EARS-27 are released first, the operator enters the real end, and only then the range is released on the sites ([#5200](https://github.com/doctor-school/ds-platform/issues/5200), which the range PR names in `Release-requires`). Between the two releases an event over several days still shows its minutes, as today; the second follows the first at once.

## 7. Copy & i18n (EARS-13)

All user-facing copy on the two surfaces (labels, status badges, CTA text, the archived-notice copy, the empty-state copy) resolves through the typed message catalog established in 003 (EARS-21) over the i18n-ready structure. RU ships now; no language switcher. No hardcoded string survives the `apps/portal` ESLint gate.

## 8. Seams (consumed by later verticals)

Each seam is a **tracked** dependency, not a silent stub (AGENTS.md §6 F-22; wired by `open-ears-issues` step 4).

| Seam                          | Owner   | 004's stand-in                                                                       | "Done against the real dependency" criterion                                               |
| ----------------------------- | ------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Event authoring + transitions | 007     | Seeded fixture events per lifecycle state; 004 reads them read-only.                 | 004 surfaces render events authored + transitioned via 007, not only seeds.                |
| Registration + auth handoff   | 005/003 | «Участвовать» enters the flow with the event context; E2E stubs the handoff target.  | The guest→auth→registered round-trip completes and returns to the event (verified in 005). |
| Webinar room                  | 006     | Live-state CTA routes _toward_ the room target; 004 asserts the route, not the room. | The registered doctor lands in the gated room (verified in 006).                           |

004 is completable end-to-end **as its own vertical** on seeds: open a seeded published link → read the page → open the listing → click a card → back to the page, across upcoming/live/ended/archived. That is the F-22 "vertical slice is completable" bar for 004; the seams above are the boundaries of _other_ slices, not unfinished parts of this one.

## 9. Test strategy

- **API read side (Vitest e2e + unit, `apps/api`):** the projection (EARS-1, EARS-2, EARS-10), visibility policy (EARS-5, EARS-6, EARS-7), ordering, and the month reads — month-range incl. past events + per-month counts (EARS-15, EARS-16) — against dev-stand Postgres, `skipIf(!DATABASE_URL)`.
- **Portal browser E2E (Playwright, `apps/portal`):** the required user-journey deliverable (requirements Verification, `all` row) — direct-link read, listing→card→page navigation, the four lifecycle renders, the «Неделя / Месяц» round-trip + month paging/picker (EARS-17, EARS-18), empty-state, МСК-no-drift, canvas fidelity at both breakpoints × both themes, and the axe accessibility scan of the month view + switcher (`playwright-axe` BLOCK guard). Owned + tracked by the 004 portal-integration + E2E child Issue (`open-ears-issues` step 3a), never a bare footnote. **[Amended 2026-10-02 ([#2537](https://github.com/doctor-school/ds-platform/issues/2537)) and 2026-12-29 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547)) — the zone, its label and the range of days are shown by the one rule, 004 EARS-12 read under [004 «Amendment — 2026-12-29»](./004-requirements-en.md).]**
- **Fidelity (EARS-14):** eyes-on full-page screenshots, both breakpoints × both themes, verified element-by-element against the vendored canvases before Stage-B (AGENTS.md §6 canvas-derived-UI rule); token-lint green (no arbitrary Tailwind).

## Amendment — 2026-12-01 — the cancelled state on the public read side ([#4412](https://github.com/doctor-school/ds-platform/issues/4412), [#1814](https://github.com/doctor-school/ds-platform/issues/1814))

Read with 004 requirements «Amendment — 2026-12-01», EARS-20 and EARS-21. The public read side is live in production, so this is recorded as an amendment; §2's diagram and table are read under it. The state is 007's ([`007-design.md`](../007-event-admin-minimal/007-design.md) → «Amendment — 2026-12-01»); the event page's cancelled render is 020's ([`020-design.md`](../020-event-page-two-storefronts/020-design.md) → «Amendment — 2026-12-01»).

**Corrected diagram.** The `published → archived` edge «cancelled/never-aired» in §2 was never defined by 007 EARS-7 and never built ([#1814](https://github.com/doctor-school/ds-platform/issues/1814)); the machine 004 reads is:

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> published: 007 publishes
  draft --> cancelled: 007 cancels
  published --> live: 007 opens the room
  published --> cancelled: 007 cancels
  live --> ended: 007 ends the broadcast
  ended --> hidden: 007 hides

  note right of cancelled
    cancelled_from = draft: not-found, on no surface
    cancelled_from = published: public page with the
    cancellation; kept in its listing slot marked «Отменено»
  end note
```

**Visibility rows added to §2's table** (the `archived` row reads `hidden`, per the 2026-09-02 rename):

| State                                     | Event-page request                                           | In listings?                                                                                                                                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cancelled`, `cancelled_from = draft`     | not-found (≡ non-existent id)                                | no                                                                                                                                                                                                               |
| `cancelled`, `cancelled_from = published` | full public page, **cancelled** render (020 EARS-30), no CTA | «Будущие» while its start is future, month grid / dot grid / day agenda / calendar page / project and direction lists / counts — marked «Отменено»; never «Идёт сейчас», «Прошедшие» or a teaser («Reads» below) |

**Projection.** `PublicEventPage` gains `cancellation: { publicText: string | null, replacement: { slug, title, startsAt, format } | null } | null` (strict; no category, no left state); `state` gains `cancelled` for the published-cancelled case only — a draft-cancelled event is filtered out before projection exactly as a draft is. The listing, month and count projections (`UpcomingBroadcastCard`, `MonthBroadcastEntry`, `MonthlyEventCount`, `PublicEventSummary`) carry `state: cancelled` for the admitted rows.

**Reads.** There is no single shared state filter: each public read below carries its own state set, so the change is made in each of them. One SQL fragment, `LISTED_CANCELLED` (`state = 'cancelled' AND cancelled_from = 'published'`), is exported once from `apps/api/src/events/` and OR-ed into the state clause of every read marked «admits». The state constants (`UPCOMING_BROADCAST_STATES`, `MONTH_BROADCAST_STATES`, `PUBLIC_EVENT_STATES`) are not widened, because a bare `cancelled` would also admit an event cancelled from `draft`. Each read's own counts and probes already share its predicate, so they follow it without a second change.

| Surface (requirements «Surfaces»)                                                                  | Read in the code                                                                                                                                                                                                                                    | Change                                                                                                                   |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Academy «Будущие» feed, page-head count, «Показать ещё», kind and format facet counts              | `listingWhere('upcoming', …)` in `apps/api/src/events/events.repository.ts` (`UPCOMING_BROADCAST_STATES`) — shared by the page, its counts, the probe and `facetOptions` → `academyFacetOptions`                                                    | admits                                                                                                                   |
| Academy month view and per-month counts                                                            | `EventsRepository.listMonthBroadcasts` and `EventsRepository.monthlyCounts` (`MONTH_BROADCAST_STATES`)                                                                                                                                              | admits                                                                                                                   |
| Doctor «Будущие» feed, its counts, «показать ещё», kind facet counts, the 019 LD-9 fall-back probe | `DoctorEventsRepository.feedWhere` in `apps/api/src/storefront/doctor-events.repository.ts` with `states: UPCOMING_BROADCAST_STATES` from `DoctorEventsService.feed`; `findKindOptions` and `hasUpcomingEventOn` reuse `feedWhere`                  | admits when `states` is the upcoming or the month set                                                                    |
| Doctor month grid and calendar page                                                                | the `DoctorEventsService` month read — `feedWhere` with `states: MONTH_BROADCAST_STATES`                                                                                                                                                            | admits                                                                                                                   |
| Project and direction event lists                                                                  | `EventProjectsRepository.listEventsForProject` (`apps/api/src/taxonomy/event-projects.repository.ts`, its local `PUBLIC_EVENT_STATES`) and `EventDirectionsRepository.listEventsForDirection` (`event-directions.repository.ts`, the same constant) | admits; the 012 retire incident's `publiclyVisible` (`event-kinds.repository.ts`, `PUBLIC_STATES`) reports it as visible |
| «Идёт сейчас», both storefronts                                                                    | the `state = 'live'` reads — the live read of `events.repository.ts` and the `DoctorEventsService` live read (`states: ["live"]`)                                                                                                                   | unchanged — excludes                                                                                                     |
| «Прошедшие», both storefronts                                                                      | `listingWhere('past', …)` and `feedWhere` with `PAST_BROADCAST_STATES`                                                                                                                                                                              | unchanged — excludes                                                                                                     |
| 018 nearest-events block                                                                           | `SpecialtyFeedService.events` (`apps/api/src/storefront/specialty-feed.service.ts`) over `DoctorEventsService.feed`                                                                                                                                 | drops `state = 'cancelled'` items before its cut to `FEED_EVENTS_LIMIT`                                                  |
| 017 doctor home and 029 Academy home «Ближайшие эфиры»                                             | `EventsFeed` (`packages/events-storefront/src/ui/events-feed.tsx`) → `FeedSection` with `limit` (`packages/events-storefront/src/ui/feed-sections.tsx`) over the feed read                                                                          | drops cancelled cards before `slice(0, limit)`, so the cap is filled from the remaining cards                            |
| 017 doctor home «событий за год» scale counter                                                     | `StatisticsRepository.countEventsPerYear` (`apps/api/src/storefront/statistics.repository.ts`), which today excludes only `draft`                                                                                                                   | excludes every `state = 'cancelled'` event, whatever its `cancelled_from` — a cancelled event did not take place         |

The cancelled page's own sub-reads take the page's visibility (EARS-20), not a listing's: the speakers (`SpeakerProjectionRepository.publicEventIdFor`, `PUBLIC_EVENT_STATES` of `@ds/schemas`) and the event's project and direction chips (`isPublicEvent` in `event-projects.service.ts` and `event-directions.service.ts`) admit the same fragment, so the page renders its decision set (020 «Amendment — 2026-12-01»). The 030 scale-line broadcast counts (`BROADCAST_EVENT_STATES`, `apps/api/src/taxonomy/public-projects.repository.ts`) are not a schedule list and count held broadcasts; a cancelled event is not one, so they are unchanged.

**Shared cores.** The card mark and the calendar mark are one variant each in `@ds/design-system` `webinar-card`, `month-calendar-grid` and `month-dot-grid`, threaded through the feed sections of `@ds/events-storefront`; both storefronts render them from those cores (ADR-0013 A1). The copy «Отменено» lives in the shared events copy; the look is the owner's Stage-A pick on `events-feed.dc.html` and `unit-event-card.dc.html` before implementation.

**Tests.** API e2e: the draft-cancelled 404 and absence from every read; the published-cancelled page and its `cancellation` shape (no category); membership and counts of each read in the «Reads» table, including the teasers' exclusion with their cap filled from the other events. Browser: the feed and the month view on both storefronts show the mark and link the cancelled page.

## Amendment — 2026-12-22 — the public event read names no partner (source: [#4985](https://github.com/doctor-school/ds-platform/issues/4985), owner decision 2026-12-22)

`PublicEventPage` has no `partners` field: the body is one and the same for every caller and shared-cacheable, so a name in it would reach a guest. The names are the authenticated `GET /v1/events/:idOrSlug/partners` ([`020-design.md`](../020-event-page-two-storefronts/020-design.md) → «Amendment — 2026-12-22»).
