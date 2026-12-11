# @ds/api-client

## 3.0.0

### Major Changes

- [#3928](https://github.com/doctor-school/ds-platform/pull/3928) [`b196077`](https://github.com/doctor-school/ds-platform/commit/b1960779456bd91bc0906788c356f822140fa855) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Зачем это мне» on the specialty feed (018 EARS-7, [#1502](https://github.com/doctor-school/ds-platform/issues/1502)). Breaking for `@ds/schemas` and `@ds/api-client`: a `SpecialtyFeed` block is now a discriminated union on `kind` — read-backed kinds (`events`) keep `{ kind, read }`, the new `value` kind is `{ kind: "value", items: { title, body }[4] }` with no `read` — so a consumer narrows on `kind` before reading `read`; `specialtyFeedBlocks(code, { value })` now takes the value block's content, and `specialtyFeedBlockRead` accepts only read-backed kinds. The api's feed envelope carries the value block right after the events block, one editorial copy for every specialty (no new endpoint). The doctor feed renders it below the nearest events: the four items and nothing else — the canvas closing strip is not built, and the block makes no statement about money or who pays (LD-9).

- [#3945](https://github.com/doctor-school/ds-platform/pull/3945) [`b697504`](https://github.com/doctor-school/ds-platform/commit/b697504df84a2278ea4151847ea444f84fcff516) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Смежные области» on the specialty feed (018 EARS-8, [#1503](https://github.com/doctor-school/ds-platform/issues/1503)). Breaking for `@ds/schemas` and `@ds/api-client`: the `SpecialtyFeed` block union gains the read-backed `adjacent` kind (last in the F-018-1 order), so an exhaustive switch over `kind` needs a new case; new `AdjacentAreas` schema `{ items: { specialty, direction: { id, slug, title }, feedHref }[] }`. The api adds `GET /v1/storefront/feed/{specialty}/adjacent` (public): adjacent specialties reached only through the managed direction ↔ specialty links and the direction adjacency relation, one entry per specialty through its highest-weight edge, never the chosen specialty or «Другое». `@ds/design-system`: `Link` gains a `chip` variant (a bordered pill link). `@ds/events-storefront`: new `./block` export re-exporting `BlockError` and `BlockRetry`. The doctor feed renders the block last: one chip per adjacent specialty opening that specialty's feed, a statement when there are none, and its own error + «Повторить».

- [#2711](https://github.com/doctor-school/ds-platform/pull/2711) [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Events storefront wave 2 ([#2028](https://github.com/doctor-school/ds-platform/issues/2028)), the read contract of the one feed view on both hosts: `GET /v1/public/events?timeframe=…` accepts the horizon `from`/`to` of the one listing codec and echoes `horizon { from, to, nextTo, nextFrom, remaining, nextBatch }`; a read stating neither a bound nor a cursor page (`cursor` / `limit`) is the horizon read of the tense's default extent, so the bare «Будущие» and «Прошедшие» reads offer «Показать ещё». The cursor page stays for a read that states `cursor` or `limit` and never combines with a horizon. Every Academy listing card carries its event `kind`, attendance `format` and the colleagues' `signUpCount`; the listing `counts` gain `upcomingSchools`, the distinct schools among the upcoming listing-eligible events («N эфиров · M школ»). The new `GET /v1/public/events/live` serves the Academy «Идёт сейчас» from the one live resolution the doctor host uses.

  The doctor feed `GET /v1/storefront/doctor/events` selects each tense by lifecycle, as the Academy listing does: «Будущие» = published and live events, soonest first; «Прошедшие» = ended and archived events, newest first. Both feed reads carry `nextFrom` («Прошедшие» widens backward), `remaining` (the M of «Показать ещё N из M») and `nextBatch` (the N — the events the next widening step adds). «Прошедшие» has no age floor — «Показать ещё» walks back to the oldest archived event, and a requested `from` older than every matching event is echoed clamped to that event's day. «Будущие» reaches at most a year ahead of today. Every horizon response carries at most 500 events in whole days: a larger extent keeps the days next to the edge «Показать ещё» advances — the oldest («Прошедшие») / farthest («Будущие») — and echoes the moved opposite bound (`to` / `from`), so the next «Показать ещё» URL carries both returned bounds and slides the window; every step brings new events until nothing lies beyond. A doctor feed card of an ended event carries the same 014 `recording` projection as the Academy past card, and the projection gains `durationSec`, the primary cut's length.

  **Breaking:**

  - `@ds/api` / `@ds/api-client`: `GET /v1/storefront/doctor/events/live` returns a list of strips (`[]` when nothing is live) instead of one strip or `null`; `GET /v1/storefront/doctor/events` no longer returns today's ended events under «Будущие» or today's not-yet-ended ones under «Прошедшие»; a bare `GET /v1/public/events?timeframe=…` returns the horizon page, not the first 20-card cursor page (send `limit` for a cursor page).
  - `@ds/schemas`: `DoctorEventsLiveStripSchema`, `DoctorEventsLiveReadSchema`, the `DoctorEventsLive*` types and `DOCTOR_EVENTS_LIVE_REFRESH_SECONDS` are removed; `UpcomingBroadcastCardSchema` requires `kind`, `format` and `signUpCount`; `DoctorEventsFeedSchema` and the listing `horizon` require `nextBatch`; `RecordingProjectionSchema` requires `durationSec`; `PublicEventListingQuerySchema.limit` has no default.

- [#3915](https://github.com/doctor-school/ds-platform/pull/3915) [`53e43e0`](https://github.com/doctor-school/ds-platform/commit/53e43e0d5ebdab6e93517e9b8cd149e487284a33) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2885](https://github.com/doctor-school/ds-platform/issues/2885): regenerated. The doctor events reads (`GET /v1/storefront/doctor/events`, `…/month`, `…/month-counts`, `…/live`) no longer declare a required `cookie` header parameter: their generated `operations[…].parameters.header` changed from `{ cookie: string }` to `never`, so a typed caller that passes that header no longer compiles. The cookie still travels as an ordinary request cookie.

- [#3426](https://github.com/doctor-school/ds-platform/pull/3426) [`0614f2c`](https://github.com/doctor-school/ds-platform/commit/0614f2c6ac5c52fe7b7b107505c0fdcf2cd29d1b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The live participant count is hidden from viewers by default (006 EARS-19, 007 EARS-13, 020 EARS-24, 019 EARS-30, [#2911](https://github.com/doctor-school/ds-platform/issues/2911)). Migration `0052` adds `events.show_presence_count boolean not null default false` (every existing event now hides the count from viewers). `CreateEvent` accepts `showPresenceCount` (default `false`), `UpdateEvent` sets it only when the key is present, and `EventAdminDetail` returns its state. While it is off, a caller whose session claims carry no staff role receives `presenceCount: null` from the `RoomConfig` read, every heartbeat ack, the room-entry participation CTA and each «Идёт сейчас» strip, and the realtime `presence-count` message rides the new staff-only `room:staff:<id>` channel that only a staff caller's connection token lists (`RoomChatCredential.staffChannel`, `null` for a viewer); while it is on, it rides the shared `room:event:<id>` channel as before. Staff always receive the count. Turning the setting on or off on a live event re-publishes the count to the new audience at once. Presence capture and minutes are unchanged. Breaking: `RoomConfig.presenceCount`, `PresenceHeartbeatAck.presenceCount` and `EventLiveStrip.presenceCount` are now `number | null`, and `RoomChatCredential` gains the required `staffChannel: string | null`.

- [#2922](https://github.com/doctor-school/ds-platform/pull/2922) [`6040122`](https://github.com/doctor-school/ds-platform/commit/6040122fdbe6d98643612e1a3ad851b0861257a0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - An event can hide its registrant count (007 EARS-12, 019 EARS-19, [#2913](https://github.com/doctor-school/ds-platform/issues/2913)). Migration `0048` adds `events.hide_sign_up_count boolean not null default false` (every existing event keeps showing its count). `CreateEvent` accepts `hideSignUpCount` (default `false`), `UpdateEvent` sets it only when the key is present, and `EventAdminDetail` returns its state — no admin read carries the count itself. While it is on, every public card read serves `signUpCount: null` and does not count the event at all: the Academy listing (`UpcomingBroadcastCardSchema`, upcoming and past, and the bare `/v1/public/events` read) and the doctor feed that the 018 nearest-events block also reads (`DoctorEventCardSchema`). Breaking: both `signUpCount` fields are now `number | null`; the `events-storefront` card model follows, and a `null` count hands the shared card no count line and no label.

- [#3586](https://github.com/doctor-school/ds-platform/pull/3586) [`0d505a0`](https://github.com/doctor-school/ds-platform/commit/0d505a0452c2579719f4d106978ec4504e6f553f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Projects catalog (030, [#3503](https://github.com/doctor-school/ds-platform/issues/3503)): migration 0055 absorbs the 012 projects — every project keeps its id, slug, state, version and links, gets the stage «Проект идёт», keeps its former kind only as the read-only `legacyKind` hint, and has no results; every organisation link gets the investor role. The project form drops the kind and gains the stage («Проект идёт» / «Скоро» / «Завершён», «Скоро» by default) with «Что происходит сейчас» required for «Скоро»; `GET/PUT /v1/admin/projects/:id/results` read and replace a project's ordered results (0–20, each with an output kind, a title, an optional description and an optional doctor-storefront link); `/v1/admin/project-output-kinds` lists the «Виды результатов» (Школа, Курс, Подкаст, Событие, Конгресс, Клуб) with result counts, adds, renames, retires (refused while a draft or published project's result holds the kind) and restores them. Publishing a project now reports every missing item together — title, description, at least one result, the stage note of «Скоро» and the curator — as `409 PUBLISH_REQUIREMENTS_NOT_MET` field errors. The public project summary no longer carries `kind`.

  The admin gains the «Результаты» tab on a project (ordered rows, move up/down, saved as one set), the «Виды результатов» section, a «Стадия» column with «Не на сайте: нет результатов» in the project list, and a refused «Опубликовать» that lists each missing item with a control opening the tab that fixes it.

  Deploy window: between migration 0055 and the new api container, the still-running old api reads the renamed `projects.kind` column, so admin project reads and the public project relationship routes fail until the new api is up; the hot public event and Academy paths select explicit project columns and are unaffected.

- [#3858](https://github.com/doctor-school/ds-platform/pull/3858) [`826cc75`](https://github.com/doctor-school/ds-platform/commit/826cc75e7b75a785dcd8f88652baf77ccd209bcb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The 025 universal rule engine core ([#3838](https://github.com/doctor-school/ds-platform/issues/3838); EARS-3, 4, 25 amended; EARS-32…40, 42, 44): rules and settings become data. A developer-registered fact-type catalog with typed attributes and predicates, one rule body schema (trigger, condition AST, `credit` / `debit` effect, limits `oncePer` / `countPer` / `unlimited`, validity window, stacking), and `PointsEngine.record(fact)` — a producer reports what happened; every matching rule version active at `occurredAt` is evaluated, written as one ledger fact `<event id>#<rule id>`, and journaled in `points_facts` with its full evaluation trace. A `countPer` scope is serialised by a transaction-scoped advisory lock, so concurrent facts never exceed the cap. Migration 0060 adds the engine columns, the journal and the PRD seed at the epoch, each seeded id numbered `max(version) + 1`. Spend effects (reserve / settle / release, price-list debit, `concurrentOpen`) wait for [#3810](https://github.com/doctor-school/ds-platform/issues/3810) and are refused at publish.

  **Breaking:**

  - `@ds/api` / `@ds/api-client`: `POST /v1/admin/points/rules/:ruleId/versions` takes the one rule body (`parameters` = a `rule` or `setting` body) for any admin slug, answers `PublishedPointsRuleVersion` (with `kind` and stacking `warnings`), refuses a retired 0059 id with 422 `points-rule-retired`; `points-rule-unknown` (404) is gone.
  - `@ds/api`: `PointsFactIntake` (`accept` / `acceptWithin`) is removed — producers call `PointsEngine.record`.
  - `@ds/schemas`: the error code `POINTS_RULE_UNKNOWN` is removed (`POINTS_PHONE_UNVERIFIED`, `POINTS_RULE_RETIRED` added); the publish request and response schemas follow the one rule body.

- [#4621](https://github.com/doctor-school/ds-platform/pull/4621) [`cc92f0e`](https://github.com/doctor-school/ds-platform/commit/cc92f0ea2b9f0f10672a00a232413a33a2f027cf) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 public partnership intake retired ([#4325](https://github.com/doctor-school/ds-platform/issues/4325)): since the 029 Academy home dropped its partnership form, `POST /v1/public/applications/partnership` had no client, so it now answers like an unknown route. The stored `partnership` rows, their admin views and the «Партнёрство» filter, and the one-off EARS-19 import stay as they are. The stage machinery that observed the intake is gone: the slot fixture, the stage-edge route, and the deploy `observe academy-partnership` verb.

  **Breaking:**

  - `@ds/api`: `POST /v1/public/applications/partnership` and the `"partnership"` bot-protection action are removed.
  - `@ds/schemas`: `PartnershipRequestIntakeSchema`, `PartnershipRequestIntakeResultSchema` and their types are removed. The `partnership` payload, contact and consent exports stay.
  - `@ds/api-client`: the generated operation for `POST /v1/public/applications/partnership` and its body and result types are removed.
  - `@ds/e2e`: `readStagePartnershipObservation`, `stageAcademyAddress` and `stagePartnershipUnavailableOrigin` are removed, and `academy-partnership` is no longer a stage observation name.

- [#2610](https://github.com/doctor-school/ds-platform/pull/2610) [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Each event now carries an audience and a kind from an editable dictionary
  (012 EARS-25…30, [#2509](https://github.com/doctor-school/ds-platform/issues/2509)). The audience — doctors or market experts — alone
  decides the storefront: doctors' events show only on the doctor storefront,
  experts' events only on the Academy, in every public read. The kind (Вебинар,
  Эфир, Конгресс, Встреча клуба, Мастер-класс, and any kind an editor adds in the
  admin «Типы мероприятий» screen) allows a set of participation formats; the
  admin event form offers only the formats the chosen kind allows, and narrowing
  a kind while its events use a removed format is refused with those events
  named. A project carries a default audience that prefills a new linked event.
  Breaking API contract: creating an event requires `kindId` and `audience` (plus
  a `participationFormat` the kind allows); creating a project requires
  `defaultAudience`. The doctor storefront card shows the event's kind title.
  Migration 0046 maps the existing events per the reviewed table and removes five
  test events.

- [#2460](https://github.com/doctor-school/ds-platform/pull/2460) [`103c74d`](https://github.com/doctor-school/ds-platform/commit/103c74deb7f6e51c0467c520ebfd1813272000bb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One registration-confirmation mechanism on both storefronts ([#2455](https://github.com/doctor-school/ds-platform/issues/2455)).

  - The doctor storefront now confirms a registration on its own `/verify` route
    (`apps/doctor/app/(auth)/verify/page.tsx`), the same `@ds/auth-flow/verify`
    step the Academy mounts: registration hands the visitor over with the address
    and the carried return target in the query. The in-place confirmation branch of
    the registration door is gone.
  - ONE confirm command on both hosts: the 003 `POST /v1/auth/verify` (address +
    code). The doctor-storefront command `POST /v1/storefront/doctor/confirm`, its
    `DoctorConfirm*` schemas and SDK types are removed — it was that 003
    verification plus a server-side landing decision.
  - The landing after confirmation is decided the same way on both hosts (owner
    decision «Б», 2026-09-29, 021 Amendment — 2026-09-29): the page of the эфир
    the visitor came from, even when it has ended or filled up (the page states
    that itself); an эфир that no longer exists → the default landing. The one
    public event read is asked on every host when the code is accepted; only its
    not-found answer means «no longer exists» — a failed read keeps the эфир page.
  - `AuthFlowHostConfig` breaking changes: `routes.verify` is required;
    `api.confirmPath`, `api.confirmCarriesReturnTarget` and
    `verify.deepLinkEntry` are removed (the verification mail is link-free, so the
    `/verify#email=` fragment is no address); the auth client's `confirm` is
    replaced by a typed `verify`. `resolveConfirmLanding` is removed.
  - The return-context card («Вы вернётесь к этому событию» + the эфир + the
    assurance line) is drawn on both storefronts, on «Вход», «Регистрация» and
    «Подтверждение», wherever the arrival resolved an эфир — the canvas `auth`
    draws it for both hosts. `returnTo.card` is removed from
    `AuthFlowHostConfig`; the sign-in door takes the same one эфир read as the
    other doors. Only a not-found answer drops the target, and on the Academy it
    drops the parked copy of that target too: after sign-in the visitor lands on
    the default landing, never on the page of an эфир that no longer exists. The
    parked target still carries every arrival the door does not judge (a room, the
    personal account, a direct arrival).
  - A signed-in visitor on the Academy `/verify` is sent to the landing the
    registration door would send them to (`/webinars`), not to `/account`.

### Minor Changes

- [#4534](https://github.com/doctor-school/ds-platform/pull/4534) [`b7b2f39`](https://github.com/doctor-school/ds-platform/commit/b7b2f3979a63ec6f923b09811473916cba2728b9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 004 EARS-20 ([#4434](https://github.com/doctor-school/ds-platform/issues/4434)): the public page of a `cancelled` event answers by the state it left. One cancelled from `draft` stays not-found on both hosts (`GET /v1/public/events/:idOrSlug`, `GET /v1/storefront/doctor/events/:idOrSlug`), indistinguishable from a non-existent event, and so do its speakers, projects and directions reads. One cancelled from `published` answers 200 with `state: "cancelled"` and `cancellation: { publicText, replacement }` — the replacement's slug, title and start only while the replacement is `published`, `live` or `ended` (007 EARS-23), so a hidden, archived, draft or cancelled replacement is not named; never the reason category or the left state. Every other page carries `cancellation: null`.

  The event page's hero badge reads «Отменено» for a cancelled event; the full cancelled render (notice, public text, replacement) is 020 EARS-30.

- [#4531](https://github.com/doctor-school/ds-platform/pull/4531) [`3e5d784`](https://github.com/doctor-school/ds-platform/commit/3e5d7841bb990d843bea6bc868f6ac01d67557e5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 004 EARS-21 ([#4435](https://github.com/doctor-school/ds-platform/issues/4435)): an event cancelled after it was published keeps its slot on the date-ordered public lists of both storefronts — the Academy and doctor feeds, the month grid, dot grid and day agenda, and the project/direction event lists — marked «Отменено» with the shared `WebinarCard` cancelled look (badge inside the time plate, struck time, muted card, no participation signal). An event cancelled as a draft stays non-public. Cancelled events are excluded from the live and past sets, the home and specialty teasers and the yearly event counter. `UpcomingBroadcastCardState`, `MonthBroadcastEntryState` and `DoctorEventCardState` gain `cancelled`.

- [#4319](https://github.com/doctor-school/ds-platform/pull/4319) [`7c69aa0`](https://github.com/doctor-school/ds-platform/commit/7c69aa082318b3513ec5b711ff16bda37b747137) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-14 ([#4305](https://github.com/doctor-school/ds-platform/issues/4305)): `GET /v1/admin/events` sorts by one column (`sort` = `startsAt` | `title` | `school` | `state`, `dir` = `asc` | `desc`) and filters by lifecycle `state` and a Moscow-day start period (`startsFrom` / `startsTo`, inclusive); the `q` search also matches the school. A query without `sort` keeps the alphabetical title order the pickers read, and the query stays strict.

  The admin «Мероприятия» list runs on the shared admin list: it opens newest start date first, sorts by «Название», «Школа / серия», «Дата и время (МСК)» or «Статус» in either direction, filters instantly by the search, the state and a «Дата проведения» period as removable chips with «Сбросить всё», keeps the whole view in the address, opens an event from its row, and shows record cards with a «Сортировка» select on a phone.

  An address search longer than the route's 160 characters opens as its first 160 characters instead of no search.

- [#4444](https://github.com/doctor-school/ds-platform/pull/4444) [`edcf6f2`](https://github.com/doctor-school/ds-platform/commit/edcf6f2b661479fdf6678d423a0dd72af8f54d10) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-17 ([#4427](https://github.com/doctor-school/ds-platform/issues/4427)): a `platform` event in `draft` or `published` can be cancelled through `POST /v1/admin/events/:id/cancel` (`If-Match` + `Idempotency-Key`, body `{ reason: moved | partner | speaker | other, publicText? }`, the text trimmed, at most 1000 characters, a blank one stored as none). The event moves to the new terminal lifecycle state `cancelled`; the left state, the category and the text are stored on the event (migration 0084: enum value `cancelled`, enum `event_cancellation_reason`, columns `cancelled_from`, `cancellation_reason`, `cancellation_public_text`, `replacement_event_id`, with CHECKs tying them to the state) and one `event.cancelled` ledger row carries the left state and the category. Any other state and every `legacy` event are refused 409 `INVALID_TRANSITION`; a cancelled event takes no further command, and the generic transition route no longer accepts `cancelled` as a target. `EventAdminDetail` gains `cancellation`, and `validTransitions` lists `cancelled` on a draft or published `platform` event.

- [#4445](https://github.com/doctor-school/ds-platform/pull/4445) [`2c6b386`](https://github.com/doctor-school/ds-platform/commit/2c6b386ec31fe60f214ee05502cd6089acd292c9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-22 ([#4432](https://github.com/doctor-school/ds-platform/issues/4432)): `POST /v1/admin/events/:id/copy` (`Idempotency-Key`) copies an event in any state of either machine into a new `platform` `draft` with the start the operator entered: the authored fields, classification, display flags, the active expert / project / direction links, the program-committee grants and the program PDF under a new key are copied; registrations, recordings, stream config, seats, the readiness date, the cancellation and the event-registrar grant are not. A retired kind refuses the copy with nothing written; one `event.copied` audit row names the source.

  The admin event page gets «Копировать» beside the state badge: an inline form asks for the copy's date and time (МСК), refuses an empty start, and on success opens the new draft.

- [#4315](https://github.com/doctor-school/ds-platform/pull/4315) [`a2c54eb`](https://github.com/doctor-school/ds-platform/commit/a2c54eba0a7581171811371aa90f5d9967962db4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-31: an expert's link to an event carries a required programme role `speaker | moderator` («Докладчик» / «Модератор»); the link's `role` becomes an optional caption, and the public speaker item carries it or `null`. The forward migration gives every existing link `speaker` and keeps every caption.

  Admin: the «Привязать эксперта к мероприятию» dialog and its edit choose «Роль» from «Докладчик» / «Модератор» (no free text, nothing preselected), and the old role box becomes the optional «Подпись спикера», shown above the name; each link card shows both.

- [#4313](https://github.com/doctor-school/ds-platform/pull/4313) [`4349d38`](https://github.com/doctor-school/ds-platform/commit/4349d38b8190ef7f5807fc2c90779570549a1886) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-1 / EARS-2 / EARS-27 / EARS-28 ([#4282](https://github.com/doctor-school/ds-platform/issues/4282)): a module's club and the module reward. `PATCH /v1/admin/learning/modules/{id}` takes `clubEventId` (a live 020 event, `null` turns the club off; an unknown or removed event is refused naming the field) and the admin module read carries `clubEventId` with the event's title and start. The 024 rule setting `module.reward` (`points` | `document` | `both`, platform default `points`) is set at the course and the module layers through the existing rules endpoints; on a published course its change takes `learning_rules_editor`. Migration 0079 adds `learning_modules.club_event_id` and the platform seed value. In the admin the course editor picks, shows (title and Moscow start), changes and clears each module's club through the events picker, and the rules editor offers «Награда за модуль» as a choice («Баллы», «Документ», «Баллы и документ») at the course and module scopes.

- [#4278](https://github.com/doctor-school/ds-platform/pull/4278) [`40352e8`](https://github.com/doctor-school/ds-platform/commit/40352e8b68517e820c010f3e986af0039470cb06) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-26 / EARS-27 / EARS-28 ([#4018](https://github.com/doctor-school/ds-platform/issues/4018)): the school → course → module structure editor. Staff create a school by direction, leading expert and project, edit its data (facts up to four, «скоро», community, mentoring and internship offers), publish or unpublish it and order its courses; in a course they edit its data and partner, rename and order its modules and publish it once it holds a published lesson. New admin endpoints under the existing envelope: `PATCH /v1/admin/learning/schools/{id}`, `POST …/schools/{id}/publish|unpublish`, `PUT …/schools/{id}/course-order`, `PATCH …/courses/{id}`, `PUT …/courses/{id}/module-order`, `PATCH …/modules/{id}`.

  A school republished while it already has a published course sends its pending «first course open» notices once (023 EARS-7).

- [#4419](https://github.com/doctor-school/ds-platform/pull/4419) [`014853a`](https://github.com/doctor-school/ds-platform/commit/014853a9bbcd231d855fbd9a9c53ac99ba0be27f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-28 / EARS-19 ([#4014](https://github.com/doctor-school/ds-platform/issues/4014)): staff set a question's corrective step in the admin test editor. Each question has «Разбор при ошибке» listing the course's steps by module › lesson, with «Без разбора» as the empty choice; the pick is saved and read back on edit. The API accepts `correctiveStepId` on every question format only for a live step of the same course other than the test itself, otherwise it refuses with a field error on `payload.questions.<i>.correctiveStepId` and nothing changes; the admin lesson read carries `courseSteps` for the picker. A doctor who answers that question wrong sees «Разбор по этой ошибке» with «Посмотреть разбор» leading to the step.

- [#4495](https://github.com/doctor-school/ds-platform/pull/4495) [`112cd7f`](https://github.com/doctor-school/ds-platform/commit/112cd7fb12b2b6f2e797eeacd7b3b605e24975b0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-19 ([#4482](https://github.com/doctor-school/ds-platform/issues/4482)): an entry test that does not count toward the lesson is blind, as the app's pre-test. `LearningAttemptResult` gains `blind: boolean`; on `POST /v1/me/learning/attempts/{attemptId}/submit` of such a test it is `true` and `questions` is empty, so no per-question verdict, answer, correct answer, explanation or corrective step leaves the server. Score, threshold, pass, attempts left, the pause and the changes stay as before, and the stored `attempt-submitted` fact keeps its answers and score. Counting entry tests and exit tests return `blind: false` and every question as before.

  The path's test kicker facts gain `counts` (the same rule as the step read), so the kicker of an entry test that does not count names no pass mark («10 вопросов»). On the doctor step screen such an entry test's intro reads «Результат входного теста не влияет на зачёт урока. После отправки вы увидите итог в процентах — без разбора ответов.», and its result (also after a reload) is an info alert «Ответы приняты» / «Входной тест: N %.» with «Урок открыт — дальше по шагам, начиная с …» and the way to the next step — no verdict, no per-question answers, no corrective offer.

- [#4470](https://github.com/doctor-school/ds-platform/pull/4470) [`e636202`](https://github.com/doctor-school/ds-platform/commit/e6362020b49e979916276d889cd42229f5b7add4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-4 / EARS-6 / EARS-8 / EARS-18 ([#4014](https://github.com/doctor-school/ds-platform/issues/4014)): the entry test. A lesson test step takes `kind: "entry"` besides `"exit"` on the admin write and reads it back; a lesson holds at most one entry test (a second is refused on `payload.kind`, nothing written). WHILE the resolved `test.entryRequired` is on, the lesson's other steps are `locked` with the new reason `{ kind: "entry-test", stepId }` («Шаг откроется после входного теста») until the doctor submits the entry test, whatever its score; WHILE `test.entryCounts` is also on, the entry test counts toward the lesson's completion only once passed. Publish refuses `entryTest` only when the rules require an entry test and the lesson has none.

  The doctor's test step read adds `counts` (does the score count toward the lesson), `attempts` and `pauseMin`; the path/lesson step's test facts add `kind`. Editors pick a lesson test's kind on the composition screen («Итоговый тест» by default / «Входной тест»), and an edited test reads its stored kind back. On the doctor storefront the strip names the entry test and notes the steps it holds, a held step opened directly shows the reason and «К входному тесту», and the entry test has its own intro (with the counts alert WHILE it counts) and result (passed / failed, the lesson open, the way to the next step) per `design-source/doctor-lesson.dc.html`.

- [#4529](https://github.com/doctor-school/ds-platform/pull/4529) [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-42 ([#4517](https://github.com/doctor-school/ds-platform/issues/4517)): the lesson composition screen edits an `interactive-series` step. The new-step form takes the choice heading, the prompt line and two to four options, each with an expert picked through the 012 registry search (`GET /v1/admin/experts`) and its approach; a saved series shows each picked expert's name and photo from the registry record, edits, reorders, adds and removes options, sets the intro's and each branch's video source with its media length through the part-source endpoint, and previews the step with the doctor's own `SeriesBody` (recording no fact). A fifth option, a removal below two, a removal on a published lesson or of an option a doctor has played, and an addition on a published lesson are unavailable with their reason; a refused write and a refused publish name each series field in words. The admin step read gains `playedPartIds` (the series parts any doctor holds a fact on). The editor shows the published-lesson add refusal (`409 INVALID_TRANSITION`) as unavailable before the write. On a published lesson an option switched to an expert that is not publishable (unpublished, retired or without a photo) is refused with a field error naming that expert; the choice heading, the prompt line and every part's video source stay editable there.

- [#4529](https://github.com/doctor-school/ds-platform/pull/4529) [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-35…38, EARS-43 ([#4517](https://github.com/doctor-school/ds-platform/issues/4517)): the `interactive-series` element type on the API. A series step holds an intro, the choice (heading, prompt) and two to four options, each naming an expert of the 012 registry and an approach; part ids are the server's, and each part's video source and length are set through `PUT /v1/admin/learning/steps/{stepId}/parts/{partId}/source` (also on a published lesson). Publishing names each missing series item (sources, heading, prompt, an expert published with a photo, the approach), and removing an option of a published series or one a doctor holds progress on is refused `409 LEARNING_SERIES_OPTION_REMOVAL_REFUSED`. Doctors record `branch-chosen` and per-part `position` facts (`422 LEARNING_SERIES_PART_INVALID` for a foreign part, a chosen intro or an unchosen branch); the step counts once a chosen branch is watched to `viewed.video.percent`, and `GET /v1/me/learning/steps/{stepId}` returns every part, each option's expert name and signed photo and the per-part progress for the website and the app.

- [#4581](https://github.com/doctor-school/ds-platform/pull/4581) [`752ae8f`](https://github.com/doctor-school/ds-platform/commit/752ae8f6292c7b92962be27872389b63a3e96f14) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-44…53 ([#4574](https://github.com/doctor-school/ds-platform/issues/4574)): lesson video on Kinescope. Staff upload a lesson video right on the lesson composition screen and in every series part: the browser sends the file in 16 MiB parts straight into the private DS bucket with its own uploaded share, the API completes the upload and hands the master to Kinescope, and the field shows `sending`, `processing`, `done` or `error` with its reason, with «Отправить заново» for a stored master; the source becomes `kinescope` only when Kinescope reports the video done, the earlier source playing until then, and a lesson whose video is not done is refused publish. Hand-typed provider pickers no longer offer `kinescope`. The API gains the Kinescope typed client, the handoff with its deterministic duplicate rule, the Basic-auth webhook, the reconciliation sweep, the `drmAuthToken` of the doctor's step read and the `drm-auth` callback (200/403, fail-closed). On the doctor storefront a `kinescope` video step or series part plays in the Kinescope IFrame API player with that token, its `TimeUpdate` and `DurationChange` feeding the step's watched share; a player error or stall shows the player failure state and a retry re-creates the player.

- [#4346](https://github.com/doctor-school/ds-platform/pull/4346) [`bc3cb0b`](https://github.com/doctor-school/ds-platform/commit/bc3cb0b8135a5e03dc50e4831dea24b31ef73c52) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-32 / EARS-33 / EARS-4 / EARS-19 ([#4272](https://github.com/doctor-school/ds-platform/issues/4272)): test question formats. A test question takes a `format` — `choice` (the default), `multi`, `statement`, `order`, `match` or `image-choice` — each validated by its own bounds, with an optional `context` and the per-question explanation. `PUT /v1/admin/learning/questions/{id}/media` uploads an image-choice question's image with its alt text, and publishing refuses an image-choice question without both. An attempt serves opaque per-attempt ids (order items and match rights shuffled, never the correct order) recorded in `learning_attempts.presented`; a submit resolves every id through it, grades per format and refuses a malformed answer with `422 LEARNING_ANSWER_INVALID` before storing anything. The result lists, per question, the doctor's answer, the correct answer and the explanation. An attempt started before this release is graded the old way. Migration 0080 adds the question columns, `learning_question_items`, `learning_question_pairs` and `learning_attempts.presented`.

- [#4532](https://github.com/doctor-school/ds-platform/pull/4532) [`62ef2e0`](https://github.com/doctor-school/ds-platform/commit/62ef2e0efaed1ca7b853a3fc99728a39cf570404) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 029 EARS-16: `GET /v1/public/experts` — a public, no-auth cursor page (`limit` default 12, at most 48) of the published experts of the 012 registry, earliest `first_published_at` first with the slug tie-break; each item is exactly the 012 public expert summary (id, slug, name, role, credentials, affiliation, a read-time signed `photoUrl` or null) plus `initials` and `firstProject` — the first item of the reverse read `GET /v1/public/experts/{slug}/projects`, read for the whole page in one batched query. Drafts, retired and content-removed experts, storage keys and admin fields never appear.

- [#4246](https://github.com/doctor-school/ds-platform/pull/4246) [`16577f6`](https://github.com/doctor-school/ds-platform/commit/16577f69d81c262b1375871ac13861d0bf350b57) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 029 EARS-4: `GET /v1/public/experts/count` returns `{ count }` of the published experts of the 012 registry, computed per request, with no authentication — the number the Academy home shows on the «Экспертам» card.

- [#4585](https://github.com/doctor-school/ds-platform/pull/4585) [`5c15532`](https://github.com/doctor-school/ds-platform/commit/5c15532f4a520f3925465722d4852f9e30b28761) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 030 EARS-12 / EARS-22 ([#4564](https://github.com/doctor-school/ds-platform/issues/4564)): projects gain the mark «Показывать на главной» (`projects.show_on_home boolean not null default true`, migration 0086 — every existing project and every new one starts marked). The admin project form sets and clears it under the project's `If-Match` version; `GET /v1/public/projects?onHome=true` returns only the marked public projects in catalog order and item shape (any other `onHome` value `400`); no public item carries the mark. The Academy home's «Что мы делаем» block now reads that selection, while the hero's projects count keeps reading the full catalog.

- [#4248](https://github.com/doctor-school/ds-platform/pull/4248) [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 admin queue API: `/v1/admin/applications*` — the «Заявки» list (newest first, kind and status filters, cursor paging), the detail with the applicant's current contact, status moves with their outcome under `If-Match`, internal notes and the erasure on request, each audited under the acting administrator.

- [#4235](https://github.com/doctor-school/ds-platform/pull/4235) [`2afbe91`](https://github.com/doctor-school/ds-platform/commit/2afbe9163a349ed897b2ff7071de6801f8528ad3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 queue core: the shared application queue — `POST /v1/me/applications/author` with consent, idempotency and bot protection; the daily expiry and erasure purge; the account-erasure step; the queue's PD columns masked in the audit ledger.

- [#4261](https://github.com/doctor-school/ds-platform/pull/4261) [`4cbb0a6`](https://github.com/doctor-school/ds-platform/commit/4cbb0a6fe354186f588a3a24830fa1da41e592b1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-1…5, 8, 9, 10: the Academy page «Заявка автора» at `/apply` — a guest gets the account gate «Войти / Регистрация» that returns to the open form after sign-in or registration; a signed-in expert sends topic, specialty, format, about and consent once per tap (a server failure keeps the input and retries with the same key), sees «Заявка отправлена», and on a later visit «Ваша предыдущая заявка в работе» from `GET /v1/me/applications?kind=author`.

- [#4247](https://github.com/doctor-school/ds-platform/pull/4247) [`a4ef875`](https://github.com/doctor-school/ds-platform/commit/a4ef875edfa5c30a77b4a4a65b47dbb1242212d4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 partnership kind: `POST /v1/public/applications/partnership` (guest, bot-protected, idempotent) stores the Academy home's partnership requests in the application queue; `applications:import-partnership` imports the interim form's stored records once, marked `imported` so no team notice goes out for them.

- [#4320](https://github.com/doctor-school/ds-platform/pull/4320) [`09a5a9b`](https://github.com/doctor-school/ds-platform/commit/09a5a9b4e82677e928345451a76115da096e61ae) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 034 investor requests in the admin «Заявки»: the «Вид» filter and its applied chip offer them as «Инвесторы» (each kind option now carries its `filterLabel` from the kinds table), while the rows and the detail keep the kind «Инвестор»; the other kinds keep their filter text.

- [#4317](https://github.com/doctor-school/ds-platform/pull/4317) [`1007607`](https://github.com/doctor-school/ds-platform/commit/100760758ea20b96c818a680730ad278372839bb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 034 investor kind: `POST /v1/public/applications/investor` (guest, bot-protected, idempotent) stores the Academy «Инвесторам» requests in the application queue with the consent `investor-request-personal-data` on the row, and sends the 033 team notice and «Заявка получена» receipt to the work email.

- [#4107](https://github.com/doctor-school/ds-platform/pull/4107) [`c092e97`](https://github.com/doctor-school/ds-platform/commit/c092e976573859a4f038cecba5e536d9c280805f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-32: «Публикации» of a feed source — list its posts, hide one from the Academy rail and return it.

- [#4228](https://github.com/doctor-school/ds-platform/pull/4228) [`337781d`](https://github.com/doctor-school/ds-platform/commit/337781deec3fa39a22bf0c7e56fbc273b65e3378) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 slice 3 (EARS-38…45, 47, 51): the VK connector — the Callback route, wall post and VK Видео mapping with dedup, the hourly wall reconcile with «Удалён в VK», the VK source check with the month's call count, and VK addresses on «Источники».

- [#3678](https://github.com/doctor-school/ds-platform/pull/3678) [`ffcbc8b`](https://github.com/doctor-school/ds-platform/commit/ffcbc8b953769a71c4cce16d6540730125f1cc31) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The specialty feed (018 EARS-1, EARS-4, [#1496](https://github.com/doctor-school/ds-platform/issues/1496) / [#1499](https://github.com/doctor-school/ds-platform/issues/1499)): `GET /v1/storefront/feed/{specialty}` answers the `SpecialtyFeed` envelope (the specialty, the connected blocks in the F-018-1 order — release 1: events only — `order: "events-first"`, `viewer.loggedIn`; an unknown specialty is `SPECIALTY_FEED_NOT_FOUND`, 404) and `GET /v1/storefront/feed/{specialty}/events` the nearest three events of the specialty from 019's doctor events feed service. `@ds/events-storefront/feed` adds `SpecialtyEventsBlock`, which renders that read through the events feed's card list with the feed's own error copy, empty state and block retry. The doctor host serves `/feed/<specialty>` inside 017's shell: breadcrumbs, the specialty heading with «сменить специальность» re-opening the specialty catalog, then the nearest-events block with «Все события по специальности →» into the events feed for the specialty.

- [#2663](https://github.com/doctor-school/ds-platform/pull/2663) [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Мои события» on both hosts ([#1972](https://github.com/doctor-school/ds-platform/issues/1972)): every `MyEventItem` now carries `roomHref` — the calling host's room path for a registered row on a live event, otherwise `null` — and `participationFormat`, the event's attendance mode. `GET /v1/me/events` resolves the Academy room (`/webinars/<slug>/room`); the new `GET /v1/storefront/doctor/me/events` serves the same read for the doctor storefront (`/events/<slug>/room`), with the same `doctor_guest` posture.

- [#3053](https://github.com/doctor-school/ds-platform/pull/3053) [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Event page wave 3 ([#2072](https://github.com/doctor-school/ds-platform/issues/2072)), the read contract of the social proof and the viewers count, on both hosts at once: `GET /v1/public/events/:idOrSlug` and `GET /v1/storefront/doctor/events/:idOrSlug` carry `signUps: { total, sameSpecialty, adjacentSpecialties } | null` and `viewers: number | null`. `signUps.total` is the same colleagues' count the feed and listing cards carry as `signUpCount`; `sameSpecialty` counts registrants whose profile specialty owns one of the event's directions and `adjacentSpecialties` those who reach one through the managed direction adjacency instead. `signUps` is `null` at zero colleague sign-ups and while the event's «Скрыть число записавшихся» option is on. `viewers` is the number of distinct doctors who were in the event's room, `null` unless the event has ended and that number is above zero. Both are the same for a guest and a signed-in reader.

  **Breaking:**

  - `@ds/schemas`: `EventPageViewSchema` (and `EventPageViewBaseSchema`) require `signUps` (`SignUpProofSchema`, whose `total` is positive) and `viewers` (a positive whole number); each is `null` when absent, never omitted.

- [#2757](https://github.com/doctor-school/ds-platform/pull/2757) [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress roster sort (044 EARS-22, narrowed by EARS-37): `GET /v1/admin/events/:idOrSlug/roster` accepts `sort` (`fullName`, `specialty`, `city`, `phone`, `registeredAt`, `presence`) and `dir` (`asc`/`desc`), composable with `q`, the presence filter and the page. Text columns order under the Russian collation with empty cells last, the phone by its normalised digits, `presence` by the mark of `attendanceDay` (required with that key, 400 otherwise); without `sort` the order stays registration date ascending. `@ds/schemas` exports `CONGRESS_ROSTER_SORT_KEYS`, `CONGRESS_ROSTER_SORT_DEFAULT` and the sort key/direction schemas.

- [#2809](https://github.com/doctor-school/ds-platform/pull/2809) [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-23 — the congress roster route (`GET /v1/admin/events/:idOrSlug/roster`) takes server-side per-column filters, each composable with the search, the presence filter, the sort and the page: `name`, `workplace`, `email` (case-insensitive contains), `phone` (contains on digits against the normalised number, `8 …` finds `+7 …`), `city` and `region` (case-insensitive equality with the directory value), `specialtyId` (directory id), `mailStatus` (`sent` / `failed` / `none`) and `registeredFrom` / `registeredTo` (inclusive Moscow calendar days). `CongressRosterQuerySchema` declares them; the generated client carries them ([#2317](https://github.com/doctor-school/ds-platform/issues/2317)).

- [#2851](https://github.com/doctor-school/ds-platform/pull/2851) [`d343086`](https://github.com/doctor-school/ds-platform/commit/d34308684b0abd775bd38a6d79f8535a19d3ca53) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-31 — every congress roster row (`GET /v1/admin/events/:idOrSlug/roster`) carries the EARS-30 `possibleDuplicate` marker, and the route takes `possibleDuplicate=yes|no` (absent = any, anything else 400) as one more conjunct composing with the search, the column filters, the sort and the page. The marker is derived over the whole event's participants before any filter applies, so the row, the filter and the participant card never disagree; a staff account's registration never marks a participant ([#2456](https://github.com/doctor-school/ds-platform/issues/2456)). `CongressRosterQuerySchema` / `CongressRosterRowSchema` declare it; the generated client carries it ([#2328](https://github.com/doctor-school/ds-platform/issues/2328)).

- [#2719](https://github.com/doctor-school/ds-platform/pull/2719) [`8350915`](https://github.com/doctor-school/ds-platform/commit/835091584a7a9f2e44a3e5dbbc70bd27e7b17495) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 046 programme committee ([#2437](https://github.com/doctor-school/ds-platform/issues/2437)): the `congress-program-committee` role (TOTP, bound to one or more events by migration 0047), the event-scoped submission registry, card and status change with the committee letters and the three-working-day revision deadline, and the platform administrator's deadline extension (ADR-0001 A3).

- [#3046](https://github.com/doctor-school/ds-platform/pull/3046) [`44902f9`](https://github.com/doctor-school/ds-platform/commit/44902f9e0b23af2eb8e3227ed78392f3afaa891d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff are participants, not statistics ([#2518](https://github.com/doctor-school/ds-platform/issues/2518)): a staff account's registration now appears in the congress roster (`GET /v1/admin/events/:idOrSlug/roster` — rows, total and the «возможный дубль» population), and the roster takes `hideStaff=true` to leave staff out of all three. The admin roster's «Все фильтры» panel carries the «Скрыть сотрудников» switch (off by default, kept in the address, shown as a chip). The storefront sign-up count, the room's online count and presence minutes still exclude staff. `RegistrationService.eventRoster` / `RegistrationRepository.findEventRoster` take a required `{ excludeStaff }`.

- [#2572](https://github.com/doctor-school/ds-platform/pull/2572) [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One email code (003 EARS-41/34/23): `/verify`, `/login/otp` and the new doctor-host `/v1/storefront/doctor/verify` accept one emailed code whatever the account state — an unverified address is verified by it and signed in (session cookie set), its pre-verification password replaced by the registration step's or invalidated on sign-in by code. A registration onto an existing address sends a link-free code mail instead of the account-exists notice; the ticked consents the account lacks are recorded only after the code is accepted, never overwriting a held one. `MAILER_PORTAL_BASE_URL` is retired — no mail carries a portal link.

- [#2641](https://github.com/doctor-school/ds-platform/pull/2641) [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress sign-in hand-off (003 EARS-44, 044 EARS-39): an accepted `POST /v1/congress/sign-up` now answers `{status:"accepted", handoff}` — an opaque 32-byte random reference, the same shape for new, existing and repeat submissions; only its SHA-256 is kept in Redis for 24 h. The new public `POST /v1/auth/login/otp/handoff {ref}` (no captcha, EARS-13 limits, timing-equalized) sends the account's login code as a code request does and returns the address; a reference redeems at most three times, and a missing, malformed, unknown, expired or exhausted one gets the one `handoff_refused` answer with no mail.

- [#2771](https://github.com/doctor-school/ds-platform/pull/2771) [`0b41632`](https://github.com/doctor-school/ds-platform/commit/0b41632eda3cdbbf574fe202624bbdf6b1e754e3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Прошедшие» on both storefronts pages by count, not by 14-day windows (019 «Amendment — 2026-10-12», [#2768](https://github.com/doctor-school/ds-platform/issues/2768)): the bare «Прошедшие» read of `GET /v1/public/events?timeframe=past` and `GET /v1/storefront/doctor/events?tense=past` opens on the 10 most recent past events that match the facets, however old, and every `nextFrom` takes in the next 10 older ones (the last step the remainder), in whole МСК days; the control reads «Показать ещё 10 (осталось N)». «Будущие» keeps its day horizon and «Показать ещё N из M». The head subline «N эфиров · M школ» counts the open tab — on «Прошедшие» the past events and their schools — and is not rendered for a tab with no events. The month view on «Прошедшие» without an explicit month opens on the month of the latest past event under the facets.

  **Breaking:**

  - `@ds/schemas`: `PublicEventListingCountsSchema` requires `pastSchools`, the distinct schools among the past listing-eligible events; `DOCTOR_EVENTS_FEED_PAST_STEP_EVENTS` (10) is the «Прошедшие» step.

- [#2787](https://github.com/doctor-school/ds-platform/pull/2787) [`d2df276`](https://github.com/doctor-school/ds-platform/commit/d2df276fae7fa13cedbd6c3ba22a628908b7b1d0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A signed-in user can confirm a phone number from `/account` ([#2774](https://github.com/doctor-school/ds-platform/issues/2774)): `POST /v1/me/phone` sends a six-digit code by SMS through the IdP, `POST /v1/me/phone/confirm` makes the number the account's confirmed phone and emails a security notice. A phone signs in and resets only while it is confirmed, and `GET /v1/me/profile` suggests the phone from the latest congress registration (`suggestedPhone`). A number confirmed on another account gets the ordinary answer and no SMS, so the surface reveals no registered numbers.

- [#2889](https://github.com/doctor-school/ds-platform/pull/2889) [`477fb14`](https://github.com/doctor-school/ds-platform/commit/477fb1436b9796becaf35b3f390576afc2e15bc0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor events feed falls back to every specialty when the doctor's default «Моя и смежные» — own specialty plus adjacent areas — has no events (019 LD-9, EARS-9, [#2871](https://github.com/doctor-school/ds-platform/issues/2871)); a doctor whose own specialty is empty but whose adjacent areas have events keeps «Моя и смежные». When the read names no specialty scope and the remembered specialty's directions and their adjacent ones carry no upcoming doctors-audience event, `GET /v1/storefront/doctor/events` (and the month reads) answer with `targeting.mode: "all"`; an explicit `specialty` in the request is honoured as before. The new `targeting.defaultScopeEmpty` describes the visitor, not the query: every read reports it, whatever scope the request names. `DoctorEventsFeedQuerySchema.specialty` and the month query's `specialty` are optional with no default, so an absent scope is distinguishable from an explicit «Моя и смежные». The shared facet panel shows «Все специальности» selected under the fall-back as this visitor's default: `EventsFilter` takes `defaultSpecialtyScope` and `countAppliedFacets` an `AppliedCountOptions`, so the default scope is counted in neither «Применено: N» nor «Фильтры (N)» and «Сбросить» appears only for a facet beyond it. For this visitor an explicit `specialty=all` is the default too (uncounted, left out of the URL), while «Моя и смежные» is a narrowing: counted with «Сбросить», written as `specialty=mine-and-adjacent` and kept across later facet changes, so the fall-back does not take it back. Removing the last picked specialty returns to the visitor's default scope (`EventsFilter` uses `defaultSpecialtyScope`), and `hasAppliedFacets` / the empty state treat only that default as no facet. In the no-match state, a picked specialty whose removal falls back to every specialty is passed over — no «Показать смежные специальности» — and the next applied facet is weakened (`WidenMatching` now answers a `WidenRead`).

- [#2921](https://github.com/doctor-school/ds-platform/pull/2921) [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff access (047 EARS-1…EARS-6, EARS-8, EARS-9 grant half): `GET /v1/admin/staff-access` lists every holder of a grantable staff role, one row per person, role and event, reading every page of the IdP grant search; `POST /v1/admin/staff-access/grants` (`platform_admin`, live revalidation, `stepUp`) finds or creates the account, adds the role to its existing IdP grant, writes the event binding and the `auth.role.granted` row, and returns a one-time temporary password for a new account or one without a password; an existing account whose email was never verified is refused with `409 STAFF_GRANT_EMAIL_UNVERIFIED` and nothing changed. An email that more than one IdP account holds is refused with `409 STAFF_GRANT_EMAIL_AMBIGUOUS` and nothing changed. Grants for one email are serialized under a per-email advisory lock. A stale second factor answers `STEP_UP_REQUIRED` with `stepUpUrl: "/mfa/challenge?mode=reverify"`; `POST /v1/admin/auth/mfa/reverify` refreshes the session's second factor in place and appends `auth.step_up.*` rows. `@ds/schemas` exports the staff-access and reverify contracts; `@ds/db` adds the event-grant list and insert helpers.

- [#2953](https://github.com/doctor-school/ds-platform/pull/2953) [`8735745`](https://github.com/doctor-school/ds-platform/commit/8735745144c3cee0815777dd4f72cce6d331e3e0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff access revocation (047 EARS-7…EARS-9): `POST /v1/admin/staff-access/revocations` (`platform_admin`, live revalidation, `stepUp`) takes `{userId, role, eventId?}`, ends every admin session and pending admin sign-in of the person, removes the role at the IdP (and the IdP grant itself when it was the grant's last role), deletes the event binding and appends the `auth.role.revoked` row; it answers `204`. Refusals: `403 REVOKE_SELF_PLATFORM_ADMIN` (the caller's own platform-administrator role), `409 REVOKE_ALREADY_COMPLETE` (a role the person does not hold — nothing changed), `401 STEP_UP_REQUIRED`, `400`, and `503` when the IdP fails after the sessions were already ended. `@ds/db` adds the event-binding delete helper; the SDK is regenerated.

- [#3200](https://github.com/doctor-school/ds-platform/pull/3200) [`0212f80`](https://github.com/doctor-school/ds-platform/commit/0212f80678da2fb087688192404cf0c5447f1521) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The sign-in host's API (003 EARS-5/24/44/60/64/66–71, ADR-0015 §4, [#3170](https://github.com/doctor-school/ds-platform/issues/3170)):
  `/v1/sign-in-host/*` reads a Zitadel auth request, picks the storefront by
  `client_id`, runs the storefront's own sign-in, code, registration and reset
  steps under the same guards, and keeps one shared browser session per browser
  (`sign_in_host_records`, sealed at rest, 30-day lifetime, 7-day idle). Revoking
  every session of a person (reset, first verification) now also ends their
  sign-in-host records. Disabled (404) until the whole configuration block is set.

- [#3543](https://github.com/doctor-school/ds-platform/pull/3543) [`fb38777`](https://github.com/doctor-school/ds-platform/commit/fb387779501473a8c19f1aaf19272b4b4bc3962e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Organisation registry (032, [#3492](https://github.com/doctor-school/ds-platform/issues/3492)): migration 0054 renames the partner registry to `organisations` / `project_organisations` with every id, slug, state and link kept, adds the organisation-role reference book (Инвестор, Клиническая площадка, Образовательный лицензиат) and gives every absorbed partner the investor role. The admin API moves to `/v1/admin/organisations` and gains a description, two public display rules and a role set; `/v1/admin/organisation-roles` lists, adds and renames roles. In the admin, «Партнёры» become «Организации» — a list with roles, status and update date, and a full-page form with a description, the roles as checkboxes and the two display rules — and the new «Роли организаций» section lists the roles with their holder counts, adds and renames them.

- [#3592](https://github.com/doctor-school/ds-platform/pull/3592) [`7ac7bd1`](https://github.com/doctor-school/ds-platform/commit/7ac7bd1567b47af7d321d87b94a68eb171e2598b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Organisation public display rules and count (032, [#3494](https://github.com/doctor-school/ds-platform/issues/3494)): every public read that projects an organisation — a project's partners, a partner's projects and the primary partner embedded in project summaries — now honours the two display rules. An organisation whose name may not be shown is left out entirely (its own partner page answers 404 like an unknown one, and a project it leads shows no primary partner); one whose logo may not be shown keeps its place with no logo. The new `GET /v1/public/organisations/count` returns `{ count }` of the published organisations of any role, hidden ones included, computed on every request.

- [#4025](https://github.com/doctor-school/ds-platform/pull/4025) [`7ce803d`](https://github.com/doctor-school/ds-platform/commit/7ce803d52e9f4dd7df9f71d19d0e912030205174) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Public project reads of the Academy (030 EARS-8, EARS-9, EARS-13, [#3505](https://github.com/doctor-school/ds-platform/issues/3505)). The api adds `GET /v1/public/projects` (catalog cards: running and soon first, then completed, each in the operator's order; the outputs line from the distinct kinds of the results; the investor projected by 032 EARS-5; no kind), `GET /v1/public/projects/scale` (`{ projects, partners, broadcasts, firstBroadcastYear }`, partners being the 032 EARS-12 count), `GET /v1/public/projects/{idOrSlug}` (hero fields, the curator's display name only, counts, since-year, organisations, `investorPlaceOpen`) and `…/results` (results in order); a draft, retired, non-public or unknown project answers `404` alike. New `@ds/schemas` contract `public-project.ts`; `PublicProjectSummary` gains the required `stage`. `scale` and `order` are reserved project slugs.

- [#3583](https://github.com/doctor-school/ds-platform/pull/3583) [`d67683f`](https://github.com/doctor-school/ds-platform/commit/d67683f69b9df535d13e9735e2931c1647d18e7f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 materials feed ([#3512](https://github.com/doctor-school/ds-platform/issues/3512)): the `materials` and `feed_entries` tables (migration `0056_materials_feed`, 010 audit triggers, `first_published_at` and the slug pinned once published), the material authoring contract (`CreateMaterialRequestSchema`, `UpdateMaterialRequestSchema`, `AdminMaterialListQuerySchema`, `MaterialAdminDetailSchema`, `MaterialAdminListSchema`, `materialPublishMissing`) and the «Материалы» admin API — `GET/POST /v1/admin/materials`, `GET/PATCH /v1/admin/materials/{id}`, `POST /v1/admin/materials/{id}/publish` and `/unpublish` — where a publish, an edit of a published material and an unpublish write or remove the material's feed entry in the same transaction. The material cover is the 012 media slot `materials.cover_ref`: multipart `cover` part on create / edit (normalized WebP under a server-generated key), `mediaAction: "clear"` on edit, the released object handed to `media_cleanup_jobs` (`media_entity_kind` gains `material`, migration `0057_media_entity_kind_material`), and the slot registered with the 012 media-slot registry so neither media sweep deletes a live cover.

- [#3601](https://github.com/doctor-school/ds-platform/pull/3601) [`b8e3b43`](https://github.com/doctor-school/ds-platform/commit/b8e3b4300efab5408ebccc70f9b6affdfe6e2eca) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 materials feed ([#3513](https://github.com/doctor-school/ds-platform/issues/3513)): the two anonymous reads — `GET /v1/public/feed?cursor=&limit=` (cards of the common `FeedCardSchema` union, newest first with ties by id, microsecond-exact keyset cursor, `limit` 1–24 default 12, `nextCursor` `null` at the end, read from `feed_entries` joined only to the column's expert and the partner organisation) and `GET /v1/public/materials/{slug}` (`PublicMaterialSchema`; the same `404` for draft, unknown and non-public). A column is shown only while its expert is published, its card source line built at the read by the new `expertShortName` («Фамилия И. О.»); `partner` follows the 032 organisation display predicate and never hides a material.

- [#3620](https://github.com/doctor-school/ds-platform/pull/3620) [`b35d573`](https://github.com/doctor-school/ds-platform/commit/b35d573a0e9e15c315cf9f8e0c641c5917f9a29f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3565](https://github.com/doctor-school/ds-platform/issues/3565): the five legacy routes that minted a storefront session with no link to a shared (Zitadel) session are retired — `POST /v1/auth/login`, `/v1/auth/login/otp`, `/v1/auth/password/reset/complete`, `/v1/auth/verify` and `/v1/storefront/doctor/verify` now answer 404, and the unlinked `SessionService.establish` path is gone. Every credential check runs on the sign-in host, and a storefront session is minted only by the storefront callback (003 EARS-8 amended, EARS-69), so every session takes part in the one sign-out. The SDK drops the retired operations.

- [#3825](https://github.com/doctor-school/ds-platform/pull/3825) [`b4ef887`](https://github.com/doctor-school/ds-platform/commit/b4ef8870accda653433603550d8d4c1a3ccc91d8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The 025 rule book and accrual intake (EARS-3, 12, 25, [#3808](https://github.com/doctor-school/ds-platform/issues/3808)): versioned rule parameters with the PRD defaults seeded as version 1 (migration 0059, immutable versions), `RuleBookService.activeVersion`, `PointsFactIntake.accept` turning an accrual fact into one posting per non-zero denomination and publishing `PointsCredited` after commit, the ledger core's refusal of any Bre/Con debit that is not a reversal, and `POST /v1/admin/points/rules/:ruleId/versions` for publishing a new rule version.

- [#3885](https://github.com/doctor-school/ds-platform/pull/3885) [`83a6ac3`](https://github.com/doctor-school/ds-platform/commit/83a6ac363ff91b430a20dcff73b7032f74c22e80) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The attention-points spend slice (025 EARS-13, 14, 17, 18, 19, 21, 26, 35, 41, EARS-2 read side, [#3810](https://github.com/doctor-school/ds-platform/issues/3810)): migration 0061 adds the price list (`points_prices`, any item kind, mode open/advance/threshold, Pul price) and the `points_reserves` / `points_obligations` hold projections. The engine gains reserve / settle / release effects with per-obligation netting, the `concurrentOpen` reserve limit, real `item.*` predicates and a write-free `quote`. New endpoints: admin `PUT /v1/admin/points/prices/:itemRef` (refuses lesson / module / НМО-accredited items; advance refused like threshold until [#3811](https://github.com/doctor-school/ds-platform/issues/3811)) and doctor `GET /v1/me/points/gating/:itemRef` (a decision for every valid request: `open` / `reserve` / `short` / `blocked`). The 005 registration reports `registration.created` in its transaction (a refusal fails the sign-up closed with a 4xx naming the problem); the no-show sweep releases holds; attendance settles them. The public 044 congress intake stays out of the spend path: a priced event is refused with its generic refusal (044 EARS-41).

- [#3836](https://github.com/doctor-school/ds-platform/pull/3836) [`46d306f`](https://github.com/doctor-school/ds-platform/commit/46d306fe67fe63de6527ce6aed9eae7f6545c491) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The 025 consumer read (EARS-2, EARS-30, [#3813](https://github.com/doctor-school/ds-platform/issues/3813)): `GET /v1/me/points` returns the caller's `PointsAccount` — Pul available and reserved, Bre, Con and the open advance — folded over the ledger's postings at read time, with Pul as integers in unit `Pul`; a request naming another person is refused with 403.

- [#3895](https://github.com/doctor-school/ds-platform/pull/3895) [`84f9123`](https://github.com/doctor-school/ds-platform/commit/84f9123b525232a3e028e0acaf2979adeb078c79) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 025 EARS-43 ([#3840](https://github.com/doctor-school/ds-platform/issues/3840)): the audited starter-bonus run `POST /v1/admin/points/starter-bonus { registeredBefore, reason }` (`platform_admin` only). Every doctor registered before the instant whose identity is not deactivated and whose points account is not closed gets `person.starter-bonus-eligible` recorded once through `record` (event id `starter-bonus:<personId>`, `runId` attribute), so the seeded `accrual.starter-bonus` credits +20 Pul unless the doctor already has the registration grant (shared key `welcome`). Opening and closing `audit_ledger` records name the admin, reason, instant and counts; a re-run answers `duplicate`. New problem `points-starter-bonus-no-rule` (422) when no active rule triggers on the fact.

- [#3886](https://github.com/doctor-school/ds-platform/pull/3886) [`4e438b3`](https://github.com/doctor-school/ds-platform/commit/4e438b35bd1ab456f7e0a33dc16a139521ee2ce0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The attention-points admin read API (025 EARS-45, [#3841](https://github.com/doctor-school/ds-platform/issues/3841)), `platform_admin` only, `Cache-Control: no-store`: `GET /v1/admin/points/fact-types` answers the fact-type catalog with its attribute schemas and predicates; `GET /v1/admin/points/rules` every rule and setting id with its active version and its version history; `GET /v1/admin/points/facts?personId=&cursor=&limit=` one person's fact journal with the evaluation traces as stored, newest first, cursor-paginated (`limit` 1–100, default 50); a malformed journal query is refused with problem `points-facts-query-invalid` (400). `@ds/schemas` adds `PointsFactTypeCatalogSchema`, `PointsRuleBookSchema` and the fact-journal page/query schemas.

- [#3874](https://github.com/doctor-school/ds-platform/pull/3874) [`55054a8`](https://github.com/doctor-school/ds-platform/commit/55054a8ee23840025ee7bc75cd0bf5da0139df63) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor's attention-points posting history (025 EARS-46, [#3842](https://github.com/doctor-school/ds-platform/issues/3842)): `GET /v1/me/points/postings?cursor=&limit=` answers `PostingHistory` — every posting on the caller's own account, newest first by (`occurred_at`, `id`), with a signed amount (credit +, debit −), the fact type as `action`, the content ref, rule id and version and `reversesPostingId` on a reversal; no attribution field and no other person's identifier. Cursor-paginated (`limit` 1–100, default 50, `POINTS_POSTING_HISTORY_LIMIT`); an out-of-range query is refused with problem `points-history-query-invalid` (400). `@ds/schemas` adds `PointsPostingHistorySchema` and its item/query schemas.

- [#4052](https://github.com/doctor-school/ds-platform/pull/4052) [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4011](https://github.com/doctor-school/ds-platform/issues/4011): the first course path (024) — backend. New package `@ds/learning` (pure model: catalogs, layered rules with the platform seed and three presets, the evaluator and the rule-sentence builder; `./server`: admin and doctor services). Migration `0065_learning_path` adds the school → course → module → lesson → step structure, rule layers and presets, append-only progress facts and test attempts. The API serves the public path and lesson reads, the doctor's step reads, progress facts and exit-test attempts, and the admin structure, publish gate, video source / download file, rules and presets; the first completed lesson records one 025 `lesson.completed` fact.

- [#4164](https://github.com/doctor-school/ds-platform/pull/4164) [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4017](https://github.com/doctor-school/ds-platform/issues/4017): the school and the course header data (023) — backend. Migration `0067_023_school_course_data` adds the school's description, «О школе» facts, «скоро» note, community link and mentoring / internship offers, and the course's description, academic hours, document, prerequisites, partner organisation and position in its school; the 024 admin creates accept them. New public read `GET /v1/learning/schools/{schoolSlug}` answers a published school with its courses in school order and, for a signed-in doctor, each course's state; the course path read carries the course data and the rules summary, and the lesson read the lesson's first step. The golden school is published with its data.

- [#4225](https://github.com/doctor-school/ds-platform/pull/4225) [`0387fbe`](https://github.com/doctor-school/ds-platform/commit/0387fbeb2e073e0eed2399531e046462ce0f6629) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-6/7: a school with no published course shows «Скоро» and «Школа готовится»; a doctor asks to hear when it opens («Вы в списке», «Не сообщать»), a guest through registration and back; each interested doctor gets one school-opened letter when its first course is published; the admin school read counts active interests.

- [#4614](https://github.com/doctor-school/ds-platform/pull/4614) [`423ea8e`](https://github.com/doctor-school/ds-platform/commit/423ea8ed3459fa6c8f1e2f47ba5b7f6850a2f4e2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.15 ([#4603](https://github.com/doctor-school/ds-platform/issues/4603)): the region and settlement reference book. New tables `regions` (`fias_id` unique, `title`) and `settlements` (`fias_id` unique, `title`, `kind`, `region_id`, `retired_at`; a generated `search_title` with a pg_trgm GIN index), migration 0087. `pnpm gar:load <dir>` loads them from an extracted GAR archive (two levels: region and settlement), idempotent by `fias_id`, and prints a run report of rows inserted / updated / retired — a settlement GAR no longer holds as active is stamped retired, never deleted, and only within the regions the archive holds. `GET /v1/public/settlements/search?q=…&limit=…` (public) returns settlements by word prefix and by similar spelling, each with its region; retired settlements are not offered.

- [#2402](https://github.com/doctor-school/ds-platform/pull/2402) [`dbc5624`](https://github.com/doctor-school/ds-platform/commit/dbc5624ef3cacf00d7fb60119f5045248fe22299) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A congress registrar can mark a participant present per congress day (044
  EARS-34, [#2381](https://github.com/doctor-school/ds-platform/issues/2381), backend layer). New route
  `PUT /v1/admin/events/:idOrSlug/registrations/:registrationId/attendance/:day`
  with body `{ present: boolean }` (`check: policy`, bound to the registrar's event
  per EARS-38, live revalidation): an idempotent mark/clear whose no-op writes no
  ledger row; a day outside the new REQUIRED `CONGRESS_SIGNUP_EVENT_DAYS` setting is
  422 `CONGRESS_DAY_UNKNOWN`. Migration 0041 adds the audited
  `registration_attendance(registration_id, day, present)` table (no author/time
  columns — the 010 ledger holds who and when). The roster read gains
  `congressDays`, per-row `attendance`, and the `attendanceDay` + `present`
  (`marked` | `unmarked`) filter. `@ds/db` exports `registrationAttendance`;
  `@ds/schemas` exports the `CongressAttendance*` schemas; `@ds/api-client` is the
  regenerated SDK.

- [#2395](https://github.com/doctor-school/ds-platform/pull/2395) [`87e7143`](https://github.com/doctor-school/ds-platform/commit/87e7143dd89b7d6d9942f7008f92c64899dd8431) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A congress registrar can enter a walk-in participant at the desk (044 EARS-35,
  [#2382](https://github.com/doctor-school/ds-platform/issues/2382)). The new route `POST /v1/admin/events/:idOrSlug/registrations`
  (`check: policy`, bound to the registrar's event per EARS-38; the platform
  administrator is not limited) runs the SAME congress intake use-case as the site
  form — one credential-less account per email, one registration per pair, one
  consent per version, the same confirmation email — without the captcha, the rate
  limit and the registration window, and requires `paperConsent: true`. It answers
  `{ status: "accepted" | "existing", registrationId }` and never whether the
  account existed before. Migration 0040 adds `registrations.intake_origin`
  (`site` | `desk` | `platform`, backfilled `site` where answers exist and
  `platform` otherwise, then `NOT NULL DEFAULT 'platform'`) and the nullable
  `consent_records.origin` (`paper` for a desk-recorded consent). `@ds/db` exports
  `IntakeOrigin` / `ConsentOrigin`; `@ds/schemas` exports
  `CongressDeskRegistrationRequestSchema` / `CongressDeskRegistrationResponseSchema`;
  `@ds/api-client` is the regenerated SDK.

- [#2451](https://github.com/doctor-school/ds-platform/pull/2451) [`b7e535c`](https://github.com/doctor-school/ds-platform/commit/b7e535c34ce4bbd750c5167f750c3e88dd7b381d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A platform administrator can read and save the congress intake settings of an
  event (046 EARS-1…EARS-3, [#2432](https://github.com/doctor-school/ds-platform/issues/2432), backend layer). New routes
  `GET` / `PUT /v1/admin/events/:id/congress-intake-settings` (`platform_admin`,
  fast-path; the `PUT` revalidates live): per event the registration address, the
  first-author rule; per kind (`oral`, `poster`,
  `abstract`) the opening day, the last day, the submit limit and the age limit.
  Days are Moscow calendar days, stored as 00:00 Moscow of the opening day and of
  the day after each last day. An event without settings reads
  `configured: false` with the product defaults. An opening without a last day, a
  last day before the opening, a limit below 1 and an age limit outside 18…99 are 400. Migration 0042 adds the audited `congress_submission_settings` and
  `congress_submission_kind_settings` tables. `@ds/schemas` exports the
  `CongressIntakeSettings*` contract, the Moscow day↔instant helpers,
  `isCongressKindIntakeOpen`; `@ds/api-client` is
  the regenerated SDK.

- [#2414](https://github.com/doctor-school/ds-platform/pull/2414) [`b1e5396`](https://github.com/doctor-school/ds-platform/commit/b1e5396f7a3516895a1e1dcd10a7fd62090d9f61) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A congress registrar can read one participant's card (044 EARS-36, [#2383](https://github.com/doctor-school/ds-platform/issues/2383),
  backend layer). New read-only route
  `GET /v1/admin/events/:idOrSlug/registrations/:registrationId` (`check: policy`,
  bound to the registrar's event per EARS-38, `revalidate: none`): every stored
  answer (surname, first name, patronymic, full name, specialty, workplace, city,
  region, phone as typed, email), the registration date and `intakeOrigin`
  (`site` | `desk` | `platform`), the congress consent rows (purpose, version,
  captured-at, `paper` origin), the confirmation-mail outcome with its time, the
  read-time «возможный дубль» marker, and per congress day the current mark
  (`null` = never marked) with its history of changes — value, time, actor name,
  source — read from the 010 change audit (the first reader of `audit_ledger`).
  The card never carries whether the account pre-existed the registration. A
  registration of another event through this event's path is a 404. `@ds/schemas`
  exports the `CongressParticipantCard*` schemas; `@ds/api-client` is the
  regenerated SDK.

- [#2339](https://github.com/doctor-school/ds-platform/pull/2339) [`a4c37d2`](https://github.com/doctor-school/ds-platform/commit/a4c37d24812727cbfad64cd969446b0ee234848a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The congress sign-up intake is live on the API ([#2294](https://github.com/doctor-school/ds-platform/issues/2294), feature 044 slice 2):
  `POST /v1/congress/sign-up` takes a submission from the congress site — public,
  captcha-gated and throttled — and, for an address the platform does not know
  yet, creates the whole cascade in one transaction: a credential-less account
  through the shared 003 engine, a registration for the configured congress event
  carrying the typed answers, and one personal-data consent row stamped at the
  server-configured version (ADR-0009 §2.1). Nothing asks the participant for a
  password, and nothing sends a verification mail: a congress sign-up is not a
  platform registration.

  The registration window is decided first and from the clock alone, before the
  configuration is read and before the account lookup, so a submission outside it
  is refused identically for a known and an unknown address and provably writes
  nothing. Outside the window the refusal names the state (`not-yet-open`, with
  the opening instant, or `closed`); every other reason the intake cannot take a
  submission collapses into one generic refusal, so the unauthenticated endpoint
  is no «is this doctor on the platform?» oracle.

  `@ds/schemas` gains the congress request/response contract and the
  personal-data consent purpose; `@ds/api-client` is the regenerated SDK for the
  new route. The rate limiter gains a per-scope ceiling map: the intake keeps its
  own 60 / 15 min per client address — a congress landing page behind one
  corporate NAT legitimately submits far more than an auth door does — while the
  platform default of 20 for register / login / reset is untouched.

  The existing-email path is refused generically until slice 3 ([#2299](https://github.com/doctor-school/ds-platform/issues/2299) / [#2300](https://github.com/doctor-school/ds-platform/issues/2300) /
  [#2301](https://github.com/doctor-school/ds-platform/issues/2301)), and the confirmation email lands with slice 4 ([#2304](https://github.com/doctor-school/ds-platform/issues/2304)–[#2306](https://github.com/doctor-school/ds-platform/issues/2306)).

- [#2519](https://github.com/doctor-school/ds-platform/pull/2519) [`3ae7607`](https://github.com/doctor-school/ds-platform/commit/3ae7607a52c1143dcd1fae78b854ce627cf94b6b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress abstracts on the author's submissions API (046 EARS-21…25, [#2435](https://github.com/doctor-school/ds-platform/issues/2435)): an
  abstract draft carries the title, the authors with no presenting mark and five
  plain-text sections — «Актуальность», «Цель», «Материалы и методы»,
  «Результаты и обсуждение», «Выводы» — each non-empty at send and together at
  most 5000 characters by `abstractLength` (`@ds/schemas`: each section trimmed,
  CRLF as one line break, spaces and line breaks counted), the same function the
  form's counter uses; above it the send is refused (`field-invalid` on `body`
  with `{length, max}`). The send takes the two statements «В тексте нет
  некорректных заимствований» and «В тексте нет торговых наименований»
  (`statements: ["plag", "trade"]`), each missing one refused as
  `statement-required`, and stores them with their instant; publication is
  covered by the one submission consent. With the event's first-author rule on,
  the kind's limit also binds every submitter's counted submissions with the
  same normalised first author (`first-author-limit-reached` with
  `{limit, used, firstAuthor}`). Creating an
  abstract with `derivedFromId` («Подать тезисы по этой работе») copies the title
  and authors of the author's own sent oral talk or poster — not a draft or a
  withdrawn one — and links to it. A submission now carries `derivedFromId` and
  `statements`.

  The cabinet offers abstracts: «Начать заявку» on «Тезисы» opens the abstract
  form — «Название тезисов», the authors in publication order, «Текст тезисов»
  with its five sections and one total counter in the send panel («4 998 /
  5 000», marked from 4 500, «осталось N» / «больше на N») — with the two
  statements before the consent, sent with it. The refusals read in the canvas
  words — «Сократите текст тезисов до 5 000 знаков — сейчас N», «Подтвердите,
  что в тексте нет некорректных заимствований» / «… торговых наименований» —
  and the first-author refusal names the author: «С первым автором «{ФИО}» уже
  отправлено N тезисов из N — эту заявку отправить нельзя.» Like every failed
  send, a refusal at the abstracts' limit or by the first-author rule keeps
  «Текст заявки сохранён.» under it. A sent oral talk or
  poster offers «Подать тезисы по этой работе» in the list and in its detail
  while abstracts can be started; it opens the prefilled abstract draft. Each statement's and the consent's error line is part of its box's
  aria-describedby, like the title and section fields.

- [#2513](https://github.com/doctor-school/ds-platform/pull/2513) [`1d53550`](https://github.com/doctor-school/ds-platform/commit/1d535508dc5f0bcb0b82964b12ecc1f74d58b52a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress posters on the author's submissions API (046 EARS-18…20, [#2434](https://github.com/doctor-school/ds-platform/issues/2434)): a
  poster draft carries the title, the authors in publication order with no
  presenting mark, the goal (1–1000) and the content (1–3000), with no file
  field. Migration 0045 adds the nullable `users.birth_date`, written only by its
  holder through the new `PUT /v1/me/birth-date` and shown back to them in the
  section (`birthDate`). A poster draft is created without a birth date; sending
  it without one is refused (`field-invalid` on `birthDate`). A kind with an age
  limit refuses an account whose full years on the event's Moscow start day
  reach it — at creation when a birth date is stored, and at send — with an
  `age-limit` refusal carrying `{maxAgeYears, eventStartDate, age}` that the
  cabinet reads as «Постерные доклады принимают от участников младше {N} лет на
  дату начала Конгресса — {дата}. На эту дату вам будет {возраст} лет.». The
  section's kinds carry `maxAgeYears`; other kinds are unaffected.

  The cabinet offers the poster: the kind choice creates the draft. The poster
  form holds the topic, the authors in publication order (no speaker choice, no
  on-site line), «Цель» and «Содержание», and — until the holder has an earlier
  sent poster — the birth date («Дата рождения», the DS date control: a calendar
  day from 1900-01-01 up to today in Moscow, «Спрашиваем один раз — перед первым
  постером.»), written on blur, with «Укажите дату рождения» when it is empty or
  out of that range at send. A holder at or above the age limit sees the
  refusal on the poster card with no start and on a poster draft in place of the
  send; the birth date stays editable there for correction.

  A failed send keeps «Текст заявки сохранён.» under the refusal also when the
  refusal is tied to no field (limit, revision deadline, closed intake).

  `@ds/design-system`: the theme root declares `color-scheme` — `light` on
  `:root`, `dark` under `.dark` — so native control parts (the date picker
  indicator, scrollbars, autofill, select chrome) follow the resolved theme; in
  dark the calendar glyph of a date input was a dark icon on the near-black field.
  Embedded frames keep the UA scheme (`iframe { color-scheme: normal }`): per
  CSS Color Adjust 1 §2.4 a frame whose scheme differs from its document's gets
  an opaque Canvas backdrop, so the inherited `dark` turned the light SmartCaptcha
  challenge into a solid light box over a dark page.

  A cabinet field's error line is referenced by its control's
  `aria-describedby` (topic, «Цель»/«Содержание» and the other text fields, the
  birth date with its hint).

- [#2910](https://github.com/doctor-school/ds-platform/pull/2910) [`2680028`](https://github.com/doctor-school/ds-platform/commit/26800282aa5c1ec2e30bc099b836f8aab06b9c18) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor «Идёт сейчас» strip follows the whole applied filter set — the
  specialty scope and every facet the feed below it reads (019 «Amendment —
  2026-10-13», [#2907](https://github.com/doctor-school/ds-platform/issues/2907)) — so it no longer shows on a page load and then vanishes on
  its first refresh, and never shows a live event the feed's facets hide.

  `GET /v1/storefront/doctor/events/live` takes the feed's facet query
  (`specialty` — `mine-and-adjacent` by default, `all`, or a pick — and `format`,
  `kind`, `city`, `nmo`, `free`, `q`), decoded by the new
  `parseDoctorEventsLiveQuery` in `@ds/schemas` (the month query's facet half),
  and selects through the feed's own predicate. In `@ds/events-storefront`,
  `fetchEventsLive(liveHref, config, session, request)` now carries the guest's
  remembered-specialty relay cookie like the feed read (breaking signature
  change); `LiveSection` takes the page's `raw` query and `request`; the server
  render and the client refresh read the one href built by `liveReadHref`, the
  block is keyed by it, and a new server answer replaces the held one.

  The Academy strip follows the Academy's applied facets by the same rule:
  `GET /v1/public/events/live` takes `project`, `expert` and `topic`, decoded by
  the Academy facet codec and narrowed by the listing's own facet predicate, and
  `liveReadHref` carries each host's facet keys.

### Patch Changes

- [#2727](https://github.com/doctor-school/ds-platform/pull/2727) [`5922a37`](https://github.com/doctor-school/ds-platform/commit/5922a373daa5fd617f2b3076cf7ea9be97f4c32b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Events storefront wave 2 ([#2028](https://github.com/doctor-school/ds-platform/issues/2028)), the read contract of the month view and the facet panel on both hosts. The Academy reads take the 014 facets Проект, Эксперт, Тема as the repeatable slug lists `project`, `expert`, `topic` of the one listing codec (`ACADEMY_EVENT_FACETS_QUERY_CODEC`, `parseAcademyEventFacets`): `GET /v1/public/events?timeframe=…`, `?month=YYYY-MM` and `/month-counts?year=YYYY` narrow alike — values of one facet OR together, the facets AND together; a malformed slug is a 400, a slug nothing carries reads empty, and a facet on the bare legacy read is a 400. A horizon listing page carries the additive `facets { project, expert, topic }` options block (`{ slug, title, count }`, each counted under the other facets; zero-yield options stay listed at 0). The doctor storefront gains `GET /v1/storefront/doctor/events/month-counts?year=YYYY` with the month read's facets and posture, answering the Academy `MonthlyEventCount[12]`. The doctor month read `GET /v1/storefront/doctor/events/month` now covers the whole month — past days count their ended events — and carries `entries`, the month's events in the Academy `MonthBroadcastEntry` shape (the month grid's pills). The doctor feed `GET /v1/storefront/doctor/events` carries the additive `facets { city, kind }` options block in the same `{ slug, title, count }` item shape (counted under the other doctor facets over the tense's reach; a city option's `slug` is the city value). Every `MonthBroadcastEntry` (the Academy `?month=` read and the doctor month `entries`) gains `participationFormat`, so a month pill states its time in the viewer's zone like the feed card (offline in МСК). Both feed reads carry the api's «сегодня» as `today` (`YYYY-MM-DD`, МСК, the doctor month read's field): the doctor feed at the top level, the Academy horizon page inside `horizon` — the events page takes its one today from the read it renders with.

- [#2952](https://github.com/doctor-school/ds-platform/pull/2952) [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A signed-in visitor opening their own congress sign-in link is now redirected by the server straight to the account, with no login page shown. The api gains a read-only `POST /v1/auth/login/otp/handoff/own` check (session required; never redeems the link or sends a code).

- [#2356](https://github.com/doctor-school/ds-platform/pull/2356) [`e26551d`](https://github.com/doctor-school/ds-platform/commit/e26551d777b683079f7dbed7f68e9ab8475a4508) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fence the `event-registrar` role to its allow-set (044 EARS-19, [#2312](https://github.com/doctor-school/ds-platform/issues/2312)): the role joins the `role → mfa_required` policy and the admin second-factor entry routes, so a registrar reaches the admin origin on the `platform_admin` TOTP flow and may hold a session — sign in, enrol/answer the factor, read back its own roles through the new `GET /v1/admin/auth/session`, sign out. Reach is unchanged everywhere else: every other real route, including every create, update and delete, omits the role and `AuthzGuard` refuses it. The generated matrix carries no denial-set column, so that half is proven by a sweep over the real registered route set.

- [#2355](https://github.com/doctor-school/ds-platform/pull/2355) [`7bb7040`](https://github.com/doctor-school/ds-platform/commit/7bb7040046f9ee2f2f4f0b3c007918bc9d2cba84) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the roster HTTP route over the event read model (044 EARS-18, [#2311](https://github.com/doctor-school/ds-platform/issues/2311)): `GET /v1/admin/events/:idOrSlug/roster` answers a paged, instant-searchable page of the registrar's desk roster — ФИО, specialty name, место работы, город, область, телефон as typed, email, registration instant and the confirmation-letter outcome — authorized for `event-registrar` and `platform_admin` on its own controller. It is a second, widened read (`eventRosterPage`) beside the PII-free `eventRoster()` the room gate consumes, which is unchanged. Query state is the `AdminDataList` baseline (`q`, `page`, `pageSize`) only; sorting, per-column filters and the «возможный дубль» marker on this row are EARS-22/23/30/31.

## 2.0.0

### Major Changes

- [#1760](https://github.com/doctor-school/ds-platform/pull/1760) [`04fa58f`](https://github.com/doctor-school/ds-platform/commit/04fa58f9dcbbc0131e30bdb3cd0bb52413c05d9d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-28 / [#1748](https://github.com/doctor-school/ds-platform/issues/1748) — the hidden broadcast state is renamed `archived` → `hidden`
  («Скрыто»), and its command `ArchiveEvent` → `HideEvent` («Скрыть»).

  Breaking on the wire and in the SDK. The `event_lifecycle_state` enum's terminal
  value is `hidden` (`@ds/db` migration 0033 relabels the Postgres enum in place,
  so every existing row follows and nothing is rewritten); `EventLifecycleState`
  and every schema deriving from it (`@ds/schemas`) speak `hidden`; the admin
  transition route moves from `POST /v1/admin/events/:id/archive` to
  `…/:id/hide` and the audit type from `event.archived` to `event.hidden`
  (`@ds/api`), with `@ds/api-client` regenerated against it. `@ds/admin` shows the
  status «Скрыто» and the action «Скрыть»; `@ds/portal` renders the hidden event's
  notice as «Мероприятие скрыто». No dual-read shim and no compatibility alias —
  the old value is gone.

  The word «Архив» now denotes only the SHOWN recordings archive (014): the public
  archive listing, its badge, «Мои события» and the `/webinars` past tab are
  untouched.

- [#1815](https://github.com/doctor-school/ds-platform/pull/1815) [`d565d04`](https://github.com/doctor-school/ds-platform/commit/d565d049c4597b7ab2e30d34ec673f110abcfaf7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-23…27 / [#1741](https://github.com/doctor-school/ds-platform/issues/1741) (slice 1 of 3) — an эфир held BEFORE the platform existed
  gets its own lifecycle, and the `MarkEventEnded` fork leaves feature 007's machine.

  Breaking on the wire, in the SDK and in the database. `events.origin`
  (`platform | legacy`, `@ds/db` migration 0035, NOT NULL, default `platform`) is a
  server-assigned discriminator that picks the state machine and is rejected by
  every update path; `event_lifecycle_state` gains `in_archive`, reachable only on
  the legacy machine (`hidden ↔ in_archive`). Feature 007's machine loses its
  `published → ended` edge and the `POST /v1/admin/events/:id/mark-ended` route
  with it; `validTransitions(state)` / `canTransition(from, to)` become
  origin-aware (`validTransitions(state, origin)`), so every caller passes the
  machine explicitly. Three routes are added: `POST /v1/admin/legacy-broadcasts`
  (create, born `hidden`, carrying its recording), `POST …/:id/archive-legacy`
  («Архивировать», requires a published non-retired recording — 409
  `EVENT_NOT_FINISHED` otherwise) and `POST …/:id/hide-legacy` («Скрыть»). Every
  broadcast command on a `legacy` event and every legacy command on a `platform`
  event is refused 409 `INVALID_TRANSITION` with no mutation. Recording
  publication is now gated per machine: `ended` on the platform machine as before,
  either legacy state on the legacy one — an эфир that never passed through the
  platform room can never be `ended`, and without this its recording could never be
  published at all.

  The archive projection is unchanged for readers: an `in_archive` legacy эфир is
  the same `recorded` card a platform `ended` broadcast with a published recording
  already was. `@ds/admin` loses the «Отметить завершённым» action, `@ds/portal`
  renders `in_archive` exactly as `ended`; the full admin lifecycle bar and the
  «Архивный эфир» creation form land in slices 2 and 3.

### Minor Changes

- [#1739](https://github.com/doctor-school/ds-platform/pull/1739) [`98d9509`](https://github.com/doctor-school/ds-platform/commit/98d9509a65216edfd8d6c99a9074b82d011e4cd9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-3 — the day-grouped, specialty-targeted doctor events feed.

  Additive across the chain and breaking nowhere. `@ds/schemas` gains the
  `doctor-events-feed` contract plus the ONE query codec both hosts decode with;
  `@ds/api` serves `GET /v1/storefront/doctor/events` and `@ds/api-client`
  regenerates against it; `@ds/design-system`'s `EventList` widens with the
  optional `tenseControl` / `paginationMode: "none"` / `footer` props a host
  reading a single tense over a bounded horizon needs (every existing caller
  keeps its current behaviour); `@ds/doctor` gains the `/events` route.

- [#1876](https://github.com/doctor-school/ds-platform/pull/1876) [`e926d75`](https://github.com/doctor-school/ds-platform/commit/e926d75c9c71037687fc25de37e41539a3ba3d6d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 §6.1 / 006 EARS-2 ([#1722](https://github.com/doctor-school/ds-platform/issues/1722) slice 3) — the doctor storefront mounts the shared live room at `/events/:slug/room`.

  The room is the same `@ds/room` unit the Academy runs, not a second implementation: this host adds only its session forward, its own upstream base, its own route table (all three refusal branches stay on doctor.school — this host has no login route) and its own RU copy. The route lives in a new `(room)` group so it renders outside the 017 storefront chrome.

  The api's doctor route table now resolves `roomPath`, so a registered doctor on a live event gets `enter-room` with a real target on doctor.school instead of the `href: null` it carried while the route did not exist.

  020 EARS-7 is now delivered whole: the participation CTA carries `presenceCount` — the live count of colleagues already in the room — on `enter-room` and `null` on every other action, read from the SAME distinct-doctor aggregate and the SAME config-derived freshness window the 006 room grant uses. The shared `EventSignupCard` renders it as one plain-RU line («В эфире уже N коллег», correct plural forms), so both storefronts gain it at once.

  The doctor room header now carries the EARS-15 initials avatar (initials from the doctor's real saved display name only), and the room's `register` refusal carries `?from=room` like the Academy's.

  The design system gains the header chip both storefronts wear, so neither host declares it: a new `header` variant on the `Avatar` primitive (the canvas white-on-navy chip — white square, navy ink in both themes, offset `shadow-header-chip` cast, static because the doctor chip is not a link) and a new `@ds/design-system/header-chip` entry point exporting `HEADER_CHIP_SURFACE` (the one surface constant both compose) plus `HEADER_CHIP_BASE` (that surface with the neo-brutalist press chain, for interactive chips). The Academy's profile chip and its shell «Войти» chip now IMPORT `HEADER_CHIP_BASE` instead of declaring it, so the two rooms cannot drift.

  The CTA's `presenceCount` now counts COLLEAGUES: the requesting doctor's own live presence is excluded, because the line reads «В эфире уже N коллег». The 006 in-room header count is unchanged — there the number is the room population and correctly includes the viewer.

- [#1707](https://github.com/doctor-school/ds-platform/pull/1707) [`d32a070`](https://github.com/doctor-school/ds-platform/commit/d32a07089ea8b9c36f8cb085cc610d238042a70e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-5: login-gated playback — the webinar archive page serves a source-free
  public read plus a guest gate («просмотр бесплатен, нужен аккаунт») whose sign-in
  action carries the EARS-6 return target, and mounts the recording player for an
  authenticated doctor.

  Bump letter — `minor` (additive, no break, per repo-conventions → Bump letter):
  `@ds/schemas` and the regenerated `@ds/api-client` gain the new playback contract
  without changing any existing export or field shape; `@ds/api` adds a new
  authenticated endpoint `GET /v1/events/:idOrSlug/recordings` and leaves every
  existing route's response untouched (the public read stays source-free); `@ds/portal`
  adds a new user-visible capability to an existing page with no removed behaviour.
  No migration in this slice.

- [#1807](https://github.com/doctor-school/ds-platform/pull/1807) [`5a8e03f`](https://github.com/doctor-school/ds-platform/commit/5a8e03f0746ffcc3b8fb7260d906785f4b7b9a0e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-1 — one shared event-page core: `EventPageView` (the 004 public projection widened in place with `format` and `seatsLeft`) is now read by both storefronts, the doctor host through the new `GET /v1/storefront/doctor/events/:idOrSlug` that delegates to the same service. Participation is a single server-resolved policy — `ParticipationCta` (`register` · `registered` · `enter-room` · `switch-to-online` · `sold-out` · `unavailable`) — served as a per-viewer sibling read on each host, so neither storefront branches on lifecycle, registration, format or seats of its own.

- [#1740](https://github.com/doctor-school/ds-platform/pull/1740) [`cdd7b52`](https://github.com/doctor-school/ds-platform/commit/cdd7b52c9c64d27c976c08f4060b64f0c54830bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-4 — the mandatory medical-worker declaration.

  Adds the `RegisterDoctor` command contract (`DoctorRegisterRequestSchema`) with
  `medicalWorkerDeclaration: z.literal(true)`, the `medical-worker-declaration`
  consent purpose and the stable refusal code, plus the generated client types for
  `POST /v1/storefront/doctor/register`.

## 1.0.0

### Major Changes

- [#1686](https://github.com/doctor-school/ds-platform/pull/1686) [`f8cb3f9`](https://github.com/doctor-school/ds-platform/commit/f8cb3f93c6c2512433a5840afcbdbbb0ef28a712) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Complete the ADR-0016 §5 `topics` → `directions` rename through the 012 EARS-11
  event join ([#1645](https://github.com/doctor-school/ds-platform/issues/1645)). The table is now `event_directions` with a `direction_id`
  column (true rename — every retained row, id, version and audit lineage
  survives), the admin surface is `/v1/admin/event-directions`, and the public
  traversal answers `GET /v1/public/events/:idOrSlug/directions` and
  `GET /v1/public/directions/:idOrSlug/events`.

  Breaking: the old `event-topics` / `…/topics` routes and the `EventTopic*` /
  `PublicTopicSummary*` contract exports are gone with no alias — the rename has
  no consumers outside this repo. Behaviour, pagination, problem shapes and
  visible RU copy are unchanged.

## 0.1.0

### Minor Changes

- [#1636](https://github.com/doctor-school/ds-platform/pull/1636) [`3a13d7c`](https://github.com/doctor-school/ds-platform/commit/3a13d7cca9ec57062a8c102ef811471a7eb86651) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1610](https://github.com/doctor-school/ds-platform/issues/1610): author all five taxonomy relationships from either endpoint with one retained command, bounded server search, and the canonical in-dropdown Combobox.
