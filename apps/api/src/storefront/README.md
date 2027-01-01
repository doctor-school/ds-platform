# `storefront` — the doctor storefront's server side (feature 017)

The API half of the doctor site (`apps/doctor`). Spec:
`apps/docs/content/specs/features/017-doctor-shell-specialties/` (§2 data model,
§7 read contracts). Opened by #1479 (EARS-3) with the closed Минздрав specialty
reference book; the catalog UI (#1481) and the choose-specialty write (#1482)
follow and consume what is here.

## What it owns

- `specialties_minzdrav` — the closed Минздрав specialty reference book: one row
  per entry of Раздел I of the nomenclature order in force, plus the single
  `is_other` row «Другое».
- `GET /v1/public/specialties` — the whole book plus its `total`.
- `GET /v1/public/specialties/frequent` — the ordered frequent subset the
  search-first catalog renders beneath its search field.
- `SpecialtiesService.resolveMember()` — the closed-book membership mechanism
  every specialty-accepting path consumes.
- `GET /v1/public/statistics` — the ONE computed read behind the home hero's
  four scale counters (#1480, EARS-2 / LD-3): `doctors`, `specialties`,
  `lessons`, `eventsPerYear` plus a required `computedAt`.

## 018 specialty feed envelope

`GET /v1/storefront/feed/{specialty}` (`SpecialtyFeedService.envelope`)
answers the `SpecialtyFeed` envelope of `@ds/schemas`: the specialty, the
connected blocks in the F-018-1 order (`specialtyFeedBlocks`), the
`events-first` order constant and `viewer.loggedIn`. A block is a union on
`kind`:

- `events` — `{ kind, read }`; its read is
  `GET /v1/storefront/feed/{specialty}/events` (EARS-4).
- `value` — «Зачем это мне» (EARS-7): `{ kind, items: { title, body }[4] }`,
  carried inside the envelope with no read of its own. The
  copy is one constant for every specialty,
  `specialty-feed.value-copy.ts`; the strict schema leaves no room for a
  payer or marking field (LD-9).
- `adjacent` — «Смежные области» (EARS-8, F-018-3): `{ kind, read }`, the
  last block; its read is `GET /v1/storefront/feed/{specialty}/adjacent`
  (`SpecialtyFeedService.adjacent`, public, `AdjacentAreas`). It takes
  `TargetingSet.adjacentDirections` from the resolver below and makes one
  more hop, `TargetingRepository.findLinkedSpecialties` (active
  `direction_specialties` rows only, «Другое» excluded), to the member
  specialties linked to those directions. Each entry is
  `{ specialty, direction, feedHref }`: the specialty whose feed it opens,
  the adjacent direction it was reached through, and `specialtyFeedPath`.
  A specialty reached through several edges appears once, through the
  highest adjacency weight; order is weight desc, then title. The chosen
  specialty never appears; «Другое» and a specialty without adjacency rows
  answer `items: []`. Nothing is computed from names or embeddings.

The lessons read, `GET /v1/storefront/feed/{specialty}/lessons` (EARS-6,
`SpecialtyFeedService.lessons`, public, `private, no-store`, `FeedLessons`),
answers the lesson of the day or null. `LearningDoctorService.lessonOfTheDay`
chooses it: one lesson per Moscow calendar day, the same for every reader, among
the lessons a doctor with no progress can start in the published courses of the
specialty's own directions. The session sets `state` alone; a guest's is `gate`.

## EARS-8 targeting resolver

`TargetingService.resolve()` is the read-through resolver from one remembered
specialty through active `direction_specialties` and directed
`direction_adjacency` rows. It is exported for #1485/#1487 and has no separate
public route, cache or per-page configuration.

An own direction enters only through an active specialty link; an adjacent
direction enters only through an active edge whose source is one of those own
directions. Edges are ordered by authored weight and stable id, de-duplicated
strongest-first, and never read in reverse. An own direction cannot be
re-labelled adjacent. «Другое» returns the explicit general-selection statement
under `mode: general`, never an empty `targeted` answer.

`TargetingService.adjacentSpecialties()` names the specialties adjacent to a
resolved one (018 EARS-8): those linked to its adjacent directions, without
itself and «Другое». The adjacent areas of a feed and the «Моя и смежные» scope
both ask it.

**Events are targeted by specialty or by direction** (019 EARS-3, #2612). A scope
is `EventTargeting { directionIds, specialtyIds }`, and `eventIsTargeted`
(`events/event-targeting.ts`) is its one SQL restriction: an active
`event_specialties` link or an active `event_directions` link. The feed, the
month grid and counts, the live strip, the 018 events block and the LD-9 check
use it; `partitionEventSignUps` (020 EARS-3) splits colleagues by the same rule.
The response's `targeting` reports the directions only.

## 019 doctor events feed and month grid

`GET /v1/storefront/doctor/events` (EARS-3, #1518) and
`GET /v1/storefront/doctor/events/month` (EARS-4, #1519) are ONE host projection
with two shapes, not two features. Both are `access: public` and
session-optional, and both are served `private, max-age=30` with
`Vary: Cookie` — a shared cache must never hand one doctor's targeted read to
another visitor.

- **One specialty resolution for the four targeted reads** (feed, month, month
  counts, live; #2885). `SpecialtyChoiceService.targetingReference` names the
  specialty: a signed-in doctor whose profile holds one is targeted on it, and
  the profile wins over any `__Host-ds_specialty` cookie still on the device
  (017 LD-2); every other reader — a guest, or a profile with none yet — keeps
  the cookie, and no cookie is the untargeted read. It is read-only: the 017
  adoption cascade stays on `GET /v1/me/specialty`. The session rides in the
  `Cookie` header too, so `Vary: Cookie` already keys the browser cache on it.
  The doctor storefront's server renders of the feed, month and month counts
  forward that session with its fingerprint surface (`@ds/events-storefront`
  `feedReadHeaders`), exactly as its live strip does, and read uncached.

- **The club filter of the feed** (023 EARS-15, #4022). `clubs=<id,id>` names the
  only events the feed may list. It takes the place of the targeting and leaves
  every other condition of `feedWhere` in force; `clubs=` with no value lists
  nothing, and a value that is no event id is a 400. The month, the counts and
  the live strip do not take it.

- **`DoctorEventsService.cardsByIds(ids, now)`** gives another module the same
  cards for named events (024 EARS-58, the events of a lesson).
  `DoctorEventsModule` exports it, apart from `StorefrontModule`, which imports
  `LearningModule`.

- **The month grid is navigation over the same read.** `DoctorEventsService.month()`
  resolves targeting with the same `resolveTargeting`, selects with the same
  `findFeedRows` (whose ONE predicate carries targeting, `kind`, `format` and
  `q` — so the feed, its «показать ещё» probe, the grid, the month counts and
  the `kind` facet options count one narrowed set) and narrows with the same
  `applyCardFacets` (the constant card facts `nmo` / `free`) over the
  same `cardFacetsOf` projection the day feed uses. A grid count and the feed's
  day-group size for that day are therefore the same number by construction.
  The month codec (`parseDoctorEventsMonthQuery`) delegates its facet half to
  the feed's codec, so the two routes cannot disagree about what a facet means
  either.
- **One aggregate query, never one per day.** The whole month is a single
  `findFeedRows` call over `[first-of-month, first-of-next-month)` МСК.
- **Every day is emitted, `count: 0` included**, and `entries` names the month's
  events in the Academy `MonthBroadcastEntry` shape (the pills of the package
  month grid; wave-2 entry gate row 53), so a host renders the grid straight
  from the response.
- **The whole month, past days included** (019 «Amendment — 2026-10-05»): the
  month view shows the month's past events as muted pills beside the scheduled
  and live ones, so the read covers the `MONTH_BROADCAST_STATES` window — the
  Academy month read's set. There is no `tense`, `day`, `from` or `to` on the
  month route.
- **Per-month counts** (wave-2 entry gate row 54):
  `GET /v1/storefront/doctor/events/month-counts?year=YYYY` is the counterpart
  of the Academy `month-counts` — the same `MonthlyEventCount[12]` answer
  (`denseMonthlyCounts`, shared), the month read's facets and posture. Each row
  is the size of that month's grid by construction: the SAME window selection
  (`monthWindowRows`) over the year, bucketed by МСК month.
- **`hasLive` is 007's lifecycle state**, the same `state: "live"` the feed's
  card carries. Nothing here compares a start time to the clock.
- **The default scope falls back like the feed's** (LD-9): the grid carries the
  feed's own `targeting` envelope. Every read reports `defaultScopeEmpty`
  (the doctor's default «Моя и смежные» — own plus adjacent areas — has no
  upcoming event, or the visitor has chosen no specialty), whatever scope
  the URL names; a read naming no `specialty` then answers `mode: "all"`, so the
  month counts every specialty, as the feed does; an explicit `specialty` is
  never replaced. The only empty grid left is
  the facet-emptied one («пусто по фасетам»).
- **A malformed `month` is a 400.** Unlike the feed's `to=`, which is clamped, a
  month has no nearest honest value a reader could be assumed to have meant.

One contract (LD-3): the month view and the compact month beside the feed of
the one events page (`@ds/events-storefront`) read the SAME endpoint, the
whole МСК month, past days included.

## 019 «Идёт сейчас» — the live strips

`GET /v1/storefront/doctor/events/live` (EARS-6, #1521) returns `LiveStrip[]` —
every targeted эфир running right now, earliest start first, `[]` when none.
`access: public` with an OPTIONAL principal and `private, no-store`: the body
varies per viewer and changes the moment a room closes. It is the doctor twin of
the Academy's `GET /v1/public/events/live`: both read the ONE live resolution,
`EventsLiveService` (`../events/events-live.service.ts`, wave-2 entry gate §4.3
D5), parameterised by audience; this host hands it the `doctors` audience, the
feed's own targeting under the page's applied scope — the LD-9 fall-back to
every specialty included — narrowed by the feed's applied facets and title
search (019 «Amendment — 2026-10-13», #2907), and `DOCTOR_ROUTES`.

- **It exists because the feed cannot carry it.** An эфир that started before the
  rendered horizon is excluded by the feed's lower bound, so a doctor arriving
  mid-эфир would see only what is still to come. `EventsRepository.findLiveRows`
  applies the feed's OWN targeting restriction (`eventIsTargeted`) with the
  horizon dropped and the lifecycle narrowed to `state = 'live'` — a projection
  of the same selection, never a second one, and never `startsAt + durationMin`
  compared to the clock.
- **The entry policy is 020's, not a second room rule.** Each strip asks
  `ParticipationService.cta()` under the calling host's routes: `enter-room`
  means the viewer holds a registration and its `href` is the room; every other
  answer — guest and signed-in-unregistered alike — resolves to the event page,
  where 020 already renders the honest next step.
- **One presence aggregate, two callers.** A registered viewer's `presenceCount`
  arrives with the CTA and excludes themself («коллеги» = other people, 020
  EARS-7); everyone else is not in the room, so the same
  `PresenceRepository.countLivePresence` is read over the same `2 × N` window
  with no exclusion.
- **The contract carries no `startsAt`.** `endsAt` is present only as the «до
  HH:MM МСК» line and nothing branches on it, so no host can derive liveness
  from its own clock (019-design §4). `EVENTS_LIVE_REFRESH_SECONDS = 30` is the
  bounded re-read cadence (LD-6) — a socket for one badge is not built.
- **Several concurrent эфиры → every strip, earliest `startsAt` first.** A
  deterministic order over rows targeting already chose, not a ranking; the
  block shows two and «Ещё N в эфире →» (019 «Amendment — 2026-10-05»), and the
  strip is `.strict()` with no field a score could be written into.

## Exported symbols

`StorefrontModule` (exports `SpecialtiesService` + `StatisticsService` +
`TargetingService`),
`SpecialtiesService`, `SpecialtiesRepository`, `SpecialtiesPublicController`,
`SpecialtyError` + `SPECIALTY_ERROR_STATUS`, `SpecialtyProblemFilter`,
`StatisticsService`, `StatisticsRepository`, `StatisticsPublicController`. Wire
contracts live in `@ds/schemas` (`SpecialtyRef`, `SpecialtyBook`,
`FrequentSpecialties`, `SPECIALTY_ERROR_CODES`, `isSpecialtyBookMember`,
`ScaleStatistics` + `buildScaleStatistics`); the seed and its
provenance-stamped data file live in `@ds/db` (`packages/db/src/seed/`).

## The scale statistics (LD-3)

One read, already-computed figures, a bounded staleness window, no counter an
operator can type in. The refresh mechanism is explicitly NOT spec-level, so it
is stated here rather than in the spec: an in-process snapshot warmed at boot and
refreshed on a timer, served from cache on every request, single-flighted on a
cold start, and still served (with its honest older `computedAt`) when a refresh
is failing.

Two properties are structural rather than remembered:

- **A counter with no source is OMITTED, never zeroed.** Each counter has its own
  source resolver and the resolvers settle independently, so one unavailable
  source drops one key and leaves the neighbours rendering (017-design §6). A `0`
  on the wire is therefore always a measured zero. `lessons` has no source today
  — the platform has no lesson table — and is consequently absent from every
  response rather than stubbed; giving it a source is a one-line change with no
  contract impact.
- **«Врачей уже с нами» counts an ENUMERATED role set.** `DOCTOR_ROLES` in
  `statistics.repository.ts` lists the roles the figure includes — today the
  single `doctor_guest`, the v1 self-service role granted on self-registration —
  so the public figure means **registered doctor accounts** that are active and
  not deactivated in the identity mirror. That is a product statement, which is
  why it is written down rather than left implicit: a prefix match over the
  free-text `users.role` column would enrol a future `doctor*` role into a
  headline figure, and drop it again on a rename, with nothing but the home page
  to show for it. Staff roles (`platform_admin`, `pd_officer`) are not counted.
- **A failing refresh is logged, never fatal.** Every fire-and-forget refresh
  goes through `refreshInBackground()`, and the cold-start path catches too: a
  source outage degrades to omitted counters with the previous (or an empty)
  snapshot served, and can neither 500 the public read nor take the process down
  through an unhandled rejection.
- **The specialties counter is the book total.** It reads
  `SpecialtyBook.total` through `SpecialtiesService`, so the hero and the
  catalog's «Показать весь список — N» cannot disagree and no count literal
  exists (017-design §7).

Nothing commercial can appear here: `ScaleStatisticsSchema` is a strict object of
four counts and a timestamp, which is EARS-2's «no price, cart, subscription or
financing statement» enforced by the contract rather than by review.

## Five properties worth stating

1. **The book has no write path, by construction.** Only `@Get` handlers are
   declared, the repository has no insert/update/delete method, and the sole
   writer is the seed. A mutating request finds no route at all rather than a
   403 — there is nothing that could be authorized. EARS-3.6 tests exactly that.
2. **The size of the book is never a literal.** It lives in the seed data file
   and nowhere else. The read computes `total` from what it actually served,
   every count surface binds to `SpecialtyBook.total`, and the e2e suite derives
   its expectations from `buildSpecialtyBookSeed().length`. A re-seed against an
   amended order moves every surface by itself (017-design §2).
3. **Seeded at boot, not by a data migration.** `StorefrontModule.onModuleInit`
   runs the idempotent upsert inside one transaction holding
   `pg_advisory_xact_lock`, so concurrent replicas serialize instead of racing
   the `code` unique index. A SQL data migration would fork the row set into a
   second, immutable copy that drifts from the data file the first time an
   amended order is transcribed. The seed is a boot PRECONDITION: if it fails the
   process refuses to start rather than serve a partial book.
   `code` — not the ordinal of the order — is the upsert key, so a specialty a
   doctor already holds keeps its `id` across a re-seed; the seed never deletes.
4. **Membership is fail-closed and lives in ONE place.** A reference resolves
   through `resolveMember()` or it is refused with the stable
   `SPECIALTY_NOT_IN_BOOK` code (422 RFC 7807, `traceId`, no database key on the
   wire) — never coerced to a nearby entry, never created on the fly.
   `@ds/schemas` carries the same rule as a pure predicate for the client, so the
   storefront cannot offer what the API would refuse.
5. **Three distinct read models.** Specialties, directions (#1483) and schools
   are never merged into one list and never re-labelled with a shared word. This
   path serves specialty rows and nothing else (EARS-3.7).

`SpecialtyProblemFilter` is controller-scoped, not global — for the same reason
012's is: reshaping responses on live routes this feature does not own would be
an unrequested behaviour change.

Every constructor dependency carries an explicit `@Inject` token: the
`endpoint-authz` gate boots this graph under `tsx`, which emits no
`design:paramtypes`. That same gate declares route-scan mode
(`apps/api/src/authz/route-scan.ts`), which is what lets it enumerate these
routes without a database while the seed stays a boot step of a serving process.
