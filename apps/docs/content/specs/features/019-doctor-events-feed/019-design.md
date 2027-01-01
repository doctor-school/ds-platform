---
title: "019 — Design"
description: "Design companion to the 019 doctor-events-feed requirements: route topology across the feed and the dedicated calendar page, the URL as the single state carrier, the composition of the shared units, live-block resolution against feature 006, the tense switch into 014's recordings, the facet panel's three fill states, the guest round-trip through 021 and the build sequence."
slug: 019-doctor-events-feed-design
status: In dev
lang: en
---

> Companion to [`019-requirements-en.md`](./019-requirements-en.md). Engineer-facing, EN-only per ADR-0006 §4. Composition source of truth is the one events-feed canvas of both storefronts — [`design-source/events-feed.dc.html`](../../../../../../design-source/events-feed.dc.html) (feed and month view) with its facet panel drawn from the design-system fields, switched by its `host` prop and approved by the owner on 2026-10-05; it absorbed the Stage-A record `doctor-events.dc.html` and `events-feed-month.dc.html`, both archived (LD-11). Where this document and the canvas disagree on geometry, the canvas wins, and where they disagree on behaviour, the requirements win.
>
> **Read under 019 «Amendment — 2026-10-05»** ([requirements](./019-requirements-en.md)): the dedicated calendar page `/events/calendar` (EARS-5) becomes the month view of the same page («Календарь на месяц →» / «← Лента событий»), the tense row «Прошедшие | Будущие» is rendered with «Будущие» the default (in the feed view only — 019 «Amendment — 2026-10-12», #2798), the facets sit in a left sticky column at ≥1024 px with the compact month, and the live block is capped at two strips; the topology, composition and build-sequence rows below that name the calendar page or the absent tense row read under it.

# 019 — Design

## 1. Route topology and screen composition

019 owns one route of `apps/doctor`, `/events`, which mounts `@ds/events-storefront` (the feed and the month view are the package, not route-local composition), inside feature 017's shell, over one read contract (LD-3); the feed and the month view are two views of that page, the month view being a URL state of `/events`. The room entry a live event links into is a SECOND `apps/doctor` route, `/events/[slug]/room` (mounted at `apps/doctor/app/(room)/events/[slug]/room/`) — a sibling root route group deliberately rendered OUTSIDE the 017 shell, because the room is viewport-bounded (006 EARS-11) and a nested layout cannot remove the parent shell's `<main>`. That route is owned by feature 006 over the shared room unit `packages/room` (`@ds/room`), extraction #1722; 019 owns only the way into it.

```mermaid
graph TD
  Shell["017 shell — header / nav / footer"] --> Events["#d-events — /events"]
  Shell --> Cal["month view of /events — URL state (EARS-5)"]
  Events --> Row["tense row: Будущие / Прошедшие — wave 2 (#1525); release 1 renders no tense row, LD-10 (no Неделя / Месяц switch — F-019-2 Б)"]
  Events --> Live["«Идёт сейчас» block above the feed (F-019-3 А)"]
  Events --> Panel["events-filter — sidebar on desktop (F-019-1 Б)"]
  Events --> Body["body: month grid as navigation + day-grouped feed (F-019-2 Б)"]
  Events --> Mine["«Мои события» short cut — signed-in only (D-2)"]
  Cal --> Panel
  Cal --> Month["webinars-month as the page body (LD-3)"]
  Body --> Card["shared WebinarCard — base owned by Feature 004, widened by 019"]
  Month --> Body
  Card --> Event["020 — #d-event"]
  Live --> Room["006 room — thin apps/doctor route /events/[slug]/room over packages/room (registered doctor only)"]
  Live --> Event
  Mine --> Cabinet["022 — #d-lk"]
```

`019` owns the one Doctor route `/events`, not a second events engine or room. The feed, the month calendar, the facet panel, the live strip, «Мои события», the data states and the event-time formatting are one package, `@ds/events-storefront`, mounted by both `apps/doctor` and `apps/portal`; the route mounts it and adds only route-segment config and the config-bound retry action. The host-specific `DoctorEventsFeed` response is a thin projection over the canonical event, room and registration services named below; it is not a parallel read model implementation. Managed specialty targeting and directed adjacency come from the landed 017 artifact #1484; 018's doctor content card and rendered adjacent-areas block are not substrates here.

### 1.1 Cross-front ownership and extraction matrix (EARS-15)

The required pre-implementation inventory is the repo-wide registry — [`capability-ownership.md`](../../product/two-site-ia/capability-ownership.md). It carries the canonical location, kind, both consumers and the extraction/debt state of every cross-front capability 019 touches: event domain and listing query, event list / day groups, event card, event page blocks, month calendar, facets, LIVE resolution and room entry, live room UI, past/archive recording projection. This spec keeps no private copy of that table — one registry serves every doctor/academy spec, and the PR that moves a capability updates its row in the same commit.

An implementation Issue names its row through the Issue `Reuse:` field (`canon:` / `extract-from:` / `new:`), and the implementing PR's host files answer to the registry through the `host-allowlist` / `route-mount` / `import-boundary` tree guards.

There is one package, `@ds/events-storefront`, mounted by both hosts; the host-config values (`apps/doctor/lib/events-storefront.host-config.ts`, `apps/portal/lib/events-storefront.host-config.ts`) are the only per-host difference, and Academy and Doctor targeting and response envelopes reach the package through them. Direct `apps/doctor` → `apps/portal` imports, copied query logic, a second room, or a second lifecycle resolver fail EARS-15.

## 2. The URL is the state (LD-1)

Every control writes to the URL; the render reads only the URL and the session.

```mermaid
sequenceDiagram
  participant D as Doctor
  participant R as Route (apps/doctor)
  participant API as GET /v1/storefront/doctor/events
  D->>R: toggles a facet / picks a day / switches tense
  R->>R: patch query string (tense, day, facets, horizon)
  R->>API: read for exactly that query + session
  API-->>R: DoctorEventsFeed (days, live, myEvents, horizon)
  R-->>D: render = f(URL, session)
  Note over D,R: back button = previous URL = previous feed state
  Note over D,R: shared link reproduces the screen for another reader
```

Consequences that are part of the contract rather than side effects:

- **The guest round-trip has a real target.** The card action carries `eventId` + the current feed URL into 021; 021 returns to that URL (LD-7). No "last page" heuristic exists to drift.

  > **Read under 019 «Amendment — 2026-10-06»** ([requirements](./019-requirements-en.md)): the card carries no action and LD-7 retires — an upcoming card links to feature 020's event page, where a guest signs up and returns; no guest band renders under the feed.

- **The horizon is a URL range, not a scroll position** (LD-2), so «показать ещё» is reproducible and there is no infinite scroll whose position cannot be linked. _Read under 019 «Amendment — 2026-10-12» and «Amendment — 2026-10-13»: in both tenses the range is a count step — the 10 events nearest to today, then the next 10 per «показать ещё» (older on «Прошедшие», later on «Будущие»), in whole days._
- **Nothing is restored from a previous visit.** The screen has no per-viewer memory; the only viewer-dependent parts are the live block's action target, the card `state` and the presence of the «Мои события» cut.

## 3. Read topology

Within Doctor, one host projection serves the feed; the month grid and the calendar page project the same result. Across storefronts, `/v1/public/events` and `/v1/storefront/doctor/events` are thin adapters over the same `EventsService` / repository query core and portable schemas, not duplicate engines. Each adapter selects its storefront's **content set** server-side (LD-11): both adapters add one predicate to the same state/date rules — the event audience (012 LD-12, EARS-29): the doctor adapter passes every published event whose audience is `doctors`, of any kind, to targeting (EARS-16), and the mobile app reads that same set; the Academy adapter selects only events whose audience is `experts` (004, Amendment 2026-10-01). Neither the kind nor the project link selects a storefront. The client never receives an event to hide.

```mermaid
graph LR
  URL["URL: tense · day · facets · horizon"] --> Q["query resolution"]
  Sess["session (optional)"] --> Q
  T017["017 targeting set (specialty)"] --> Q
  A017["017 managed targeting + directed adjacency (#1484)"] --> Q
  Q --> Feed["DoctorEventsFeed"]
  Feed --> Days["DayGroup[] — the day feed body"]
  Feed --> Grid["MonthGrid — in-feed navigation AND the calendar page (LD-3)"]
  Feed --> LiveM["LiveStrip | null ← 006 room state (LD-6)"]
  Feed --> MineM["MyEventsCut | null ← 021 registrations (LD-8)"]
  Feed --> Past["PastEventSummary[] ← 014 recordings (tense = past)"]
```

`dataState` × surface matrix — every cell is a real render, none is a placeholder:

| Surface       | обычно           | загрузка       | пусто по фасетам             | пусто по специальности       | ошибка                       | нет живого эфира     |
| ------------- | ---------------- | -------------- | ---------------------------- | ---------------------------- | ---------------------------- | -------------------- |
| Day feed      | day groups       | feed skeleton  | narrowest facet + weakening  | «Все специальности» applied  | RU cause + retry (this read) | n/a                  |
| Month grid    | day counts       | grid skeleton  | empty month, facets retained | «Все специальности» applied  | RU cause + retry             | no live markers      |
| Calendar page | month as body    | grid skeleton  | same as month grid           | same as month grid           | RU cause + retry             | no live markers      |
| Live block    | LIVE + presence  | not rendered   | n/a                          | n/a                          | not rendered                 | **absent from tree** |
| Facet panel   | facets + applied | panel skeleton | applied + reset stay visible | «Все специальности» selected | panel stays operable         | n/a                  |
| «Мои события» | short cut        | cut skeleton   | «пока ничего» statement      | «пока ничего» statement      | RU cause + retry             | n/a                  |

> **Read under 019 «Amendment — 2026-12-28»** ([requirements](./019-requirements-en.md), #2612): an event is own or adjacent by its directions **or** by the specialties it names, so the LD-9 existence probe below runs over both.

An empty default scope is not an empty render (LD-9): every read reports whether the doctor's default «Моя и смежные» — own plus adjacent directions — has no upcoming doctors-audience event (`targeting.defaultScopeEmpty`, whatever scope the URL names; one existence probe over those directions through the «Будущие» feed's own predicate — its upcoming states and its reach from today 00:00 МСК on, so a past-dated event still `published` does not count, except one still to come by 004 EARS-23; for a visitor who has chosen no specialty the answer is the same, with no probe: 019-requirements «Amendment — 2027-01-01»); a doctor whose own specialty is empty but whose adjacent areas carry events keeps «Моя и смежные»; a read naming no scope then resolves the default to every specialty, and the screen is the ordinary feed with «Все специальности» as this visitor's default — selected in the facet panel, counted neither in «Применено: N» nor in «Фильтры (N)», and «Сбросить» shown only for a facet beyond it (`defaultMode` of the list settings). In the no-match state a picked specialty whose removal falls back this way is passed over — no «Показать смежные специальности» — and the next applied facet is weakened. An explicit scope in the URL wins: an explicit «Все специальности» is this visitor's default (uncounted, left out of the URL), an explicit «Моя и смежные» a counted narrowing kept in the URL across other facet changes. A doctor in a rare specialty is never shown an empty feed nor told to loosen a facet they did not set.

## 4. Live-block resolution (LD-6, EARS-6)

```mermaid
sequenceDiagram
  participant C as Client
  participant API as storefront read
  participant R006 as feature 006 room state
  C->>API: read feed (bounded refresh interval)
  API->>R006: is a targeted event's room open?
  alt room open
    R006-->>API: {eventId, presenceCount}
    API-->>C: live = LiveStrip{viewerIsRegistered}
    alt viewer registered
      C->>C: action → 006 room
    else guest or not registered
      C->>C: action → 020 event page
    end
  else no open room
    R006-->>API: none
    API-->>C: live = null
    C->>C: block absent from the tree (not an empty block)
  end
```

The client never derives liveness from `startsAt`. A stale LIVE badge is a defect, and so is a rendered-but-empty live container — the grid must close over the absent block. This resolver and entry policy are the same canonical capability used by Academy; `apps/doctor` supplies route composition, not a second lifecycle implementation.

> **Read under 019 «Amendment — 2026-10-13 — the live strip follows the applied scope»** ([requirements](./019-requirements-en.md), #2907): the doctor live read takes the page's whole applied filter set — the `specialty` scope and the `format` / `kind` / `city` / `nmo` / `free` / `q` facets (`GET /v1/storefront/doctor/events/live?…`, decoded by the feed's codec through the month query's facet half; absent = the visitor's default scope, no facet), resolves the scope with the feed's own targeting — the LD-9 fall-back to every specialty included — and selects through the feed's one predicate (`findFeedRows` over the `live` state + `applyCardFacets`). The server render and the client refresh read the one same-origin href built from the page URL, carrying the guest's remembered-specialty cookie like the feed read. The block is keyed by that href, so a filter change re-mounts it on the new set. The Academy live read (`GET /v1/public/events/live?project=…&expert=…&topic=…`) takes the Academy facets by the same rule — decoded by the Academy facet codec and narrowed by the listing's own `academyFacetClauses` inside `findLiveRows` — and the shared `liveReadHref` carries each host's facet keys.

## 5. Tense switch and the past reading (EARS-10)

```mermaid
stateDiagram-v2
  [*] --> Upcoming
  Upcoming --> Past: tense=past in the URL
  Past --> Upcoming: tense=upcoming in the URL
  state Upcoming {
    [*] --> SignUpAction
    SignUpAction --> Registered: 021 registration
    SignUpAction --> SoldOut: seatsLeft = 0
    SignUpAction --> Live: 006 room open
  }
  state Past {
    [*] --> WithRecording: 014 published
    [*] --> WithoutRecording: nothing published
    WithRecording --> Materials
  }
```

The card unit is the same in both tenses; only the action, the state and the grouping change — days in `Upcoming`, months newest-first in `Past`, one rule on both storefronts (LD-13). `Past` is the only archive of the shared feed: neither storefront renders a separate archive page, tab or block below the feed. `WithoutRecording` renders the card with no recording action — never a link that resolves to nothing. The community-discussion affordance of PRD US-11 is **not drawn in either state** (deferred; see the requirements' Scope → Out).

## 6. Facet panel — form and fill states (F-019-1 Б, D-1, LD-4)

```mermaid
graph TD
  Unit["events-filter — one shared design-system unit"] --> Desk["desktop: sidebar beside the body"]
  Unit --> Mob["mobile: «Фильтры» control with applied count → sheet"]
  Unit --> W1["fill: wave-1 — view + tense only"]
  Unit --> Int["fill: intermediate — + format, kind"]
  Unit --> Full["fill: full — + specialty, city, НМО, direction, query"]
  Full --> Grid019["019 mounts the full set (LD-4)"]
  W1 --> Academy["Academy host mounts project, expert, topic (LD-11)"]
  Int --> Academy
```

The fill states are a property of the **unit**, not of this screen: 019 mounts `full`, and the unit must still lay out correctly at `wave-1` and `intermediate` so a later consumer breaks neither the panel nor the host grid. That obligation is verified in the showcase, not only on this route.

> **Read under 019 «Amendment — 2026-10-05» → «Facet set from the host»:** the fill states above and `FacetPanelState.fill` are superseded — the unit renders the host's `filterSet` (doctor or Academy) and drops any facet whose labels or options the host omits.

## 7. Read contracts

`GET /v1/storefront/doctor/events` — public, session-optional (ADR-0001: `access: public`; the viewer-dependent parts degrade rather than gate). Its controller applies Doctor specialty targeting and envelope mapping, then delegates event selection/lifecycle to `apps/api/src/events/EventsService`, LIVE truth to `apps/api/src/room/RoomService`, and registration/entry policy to `apps/api/src/registration/RegistrationService`. Academy's existing `/v1/public/events` remains a separate host projection over those same canonical owners; neither controller contains a second query engine.

| Query       | Values                                                                       | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `day`       | ISO date                                                                     | the day the feed body is scrolled to; written by a month-grid selection (EARS-4). The page URL carries `view=month` for the month view (absent = the feed) and `month` for the displayed month, both written by the one `EVENTS_PAGE_QUERY_CODEC` (`@ds/schemas`, applied by `@ds/events-storefront`); neither reaches this read, and the month view is a URL state of `/events` (EARS-5), not a route. The «Неделя / Месяц» switch is not built (owner decision 2026-08-26). |
| `tense`     | `upcoming` \| `past`                                                         | drives the 014 join                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `from/to`   | ISO dates                                                                    | the LD-2 horizon; «показать ещё» widens it by 10 events — «Прошедшие» per 019 «Amendment — 2026-10-12», «Будущие» per «Amendment — 2026-10-13»                                                                                                                                                                                                                                                                                                                                |
| `count`     | positive integer                                                             | «Будущие»'s count cursor: the extent is `from` plus this many events, so «показать ещё» adds exactly 10 even inside a day (the last step all that remain when 11 or fewer do); a stated `to` wins over it; «Прошедшие» ignores it                                                                                                                                                                                                                                             |
| `format`    | `webinar` \| `online-meeting` \| `offline-meetup` \| `congress` \| `podcast` | repeatable                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `kind`      | event-kind dictionary slugs (012)                                            | repeatable; the facet's options are the published dictionary entries, never a code enum (LD-12, EARS-17)                                                                                                                                                                                                                                                                                                                                                                      |
| `specialty` | `mine-and-adjacent` \| `all` \| ids                                          | default `mine-and-adjacent`                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `city`      | reference ids                                                                | offline events only                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `nmo`       | boolean                                                                      | badge-backed facet                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `direction` | direction ids (012 `directions`)                                             | repeatable; the topic facet until a medical-topic taxonomy carries content (LD-4)                                                                                                                                                                                                                                                                                                                                                                                             |
| `q`         | string                                                                       | name search                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

Response shape is the read-model set of the requirements' Event Model. Errors are RFC 7807 Problem Details (ADR-0002) and are rendered per block in Russian with a retry that re-runs only that read.

`GET /v1/storefront/doctor/events/month` serves the `MonthGrid` projection for both the in-feed navigation and the calendar page — one contract, two compositions (LD-3).

## 8. Sequencing the build

1. **Cross-front inventory and route-independent substrates:** before code, verify and update §1.1, then make each touched row true in the owning slice (ADR-0013 A1). Feature 014 / #1346 first extracts Academy's controlled `EventList` to its named design-system target and migrates `/webinars`; EARS-2 / #1517 widens `WebinarCard` at its canonical owner; EARS-7 / #1522 builds `events-filter` at its named shared target. None of the 019 substrate Issues mounts or publishes `/events`.
2. **Read contract:** EARS-3 / #1518 consumes #1517, #1522, and landed targeting/adjacency #1484, and proves only the API/read contract with e2e tests. Rendered-feed Playwright waits for #1516; #1518 exposes no partial route.
3. **Route-independent presentation and state:** EARS-4 / #1519 proves the shared Feature 004 / #1050 `MonthCalendarGrid` and `MonthDotGrid` components — it does not first create the calendar — while EARS-8 / #1523 extracts/proves the portable query codec at `packages/schemas/src/listing/list-query.ts` with only thin host-default adapters, and EARS-9 / #1524 proves a component/state matrix. Each consumes #1518; none requires a browser route.
4. **First published integration:** EARS-1 / #1516 consumes shell #1478, Feature 014's shared `EventList` #1346, #1519, #1523, #1524, and sequencing correction #1620. Before first publication it integrates every route-level Playwright obligation of EARS-2, EARS-3, EARS-4, EARS-7, EARS-8, and EARS-9: shared card/list/filter mounting and interactions, rendered API feed, calendar/feed navigation, URL/back/shared-link behaviour, and loading/empty/error/retry states. Only then does it publish product-complete `/events` in the declared canvas order. This is the explicit same-WBS deferral: before #1516 there is no public partial route; at #1516, later-handler content regions are absent rather than empty labelled boxes, stubs, placeholders, or «скоро» markers.
5. **Dedicated calendar page (EARS-5)** over the same projection.
6. **Live block (EARS-6)** adapts `RoomService` + `RegistrationService`, extracts only the cross-front `live-event-strip` presentation block, and links a registered doctor into the room on the doctor storefront host at `/events/[slug]/room` (`apps/doctor/app/(room)/events/[slug]/room/`, outside the 017 shell) over the shared 006 room-UI unit `packages/room` (`@ds/room`, extraction #1722); it never creates a second room, room UI fork or lifecycle resolver.
7. **Past tense (EARS-10)** consumes Feature 014's `RecordingsProjectionService`, portable recording schemas and the #1346 archive state; 019 owns no recording projection or archive unit.
8. **Guest path (EARS-12)** — depends on EARS-8's addressable state and 021's return. Read under 019 «Amendment — 2026-10-06»: the guest path is full reading only; the sign-up and its return live on feature 020's event page.
9. **«Мои события» (EARS-11)** — last, behind 021 (data) and 022 (destination) per LD-8.
10. **Mobile + axe (EARS-13)** and **purity scan (EARS-14)** across the finished surfaces; **EARS-15** is the process gate that wraps the whole sequence.

## 9. Amendment — 2026-10-13 — hidden registrant count ([#2913](https://github.com/doctor-school/ds-platform/issues/2913))

Read with 019 requirements «Amendment — 2026-10-13 — a per-event option hides the registrant count» and EARS-19. Two independent public card schemas carry the count today, and both change: `DoctorEventCardSchema.signUpCount` (`packages/schemas`; doctor feed, month, live block and the 018 `FeedEvents` items; producer `doctor-events.service.ts`) and `UpcomingBroadcastCardSchema.signUpCount` (Academy `/v1/public/events`; `PastBroadcastCardSchema` inherits it, so past cards are covered; producer `events.service.ts`). Each keeps the field name `signUpCount` and becomes nullable (`number | null`), `null` exactly when the event's `hide_sign_up_count` (007 design) is true. The client model in `packages/events-storefront` (`model/feed.ts` `signUpCount`, `adapters.ts`) becomes `number | null` too, and the shared `WebinarCard` renders the «Коллег записались: N» line only for a number — `null` renders nothing, with no placeholder. The 020 event-page read applies the same option to its `SignUpProof` (020 EARS-3). The 012 `PublicEventSummarySchema` carries no count and is untouched. No admin read carries the count.
