# @ds/schemas

## 7.0.0

### Major Changes

- [#4715](https://github.com/doctor-school/ds-platform/pull/4715) [`0731e61`](https://github.com/doctor-school/ds-platform/commit/0731e61b027ae12c89aa9f0201a440b9fd41cb6f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 030 EARS-4/5/7 ([#3504](https://github.com/doctor-school/ds-platform/issues/3504)): BREAKING — a project↔organisation link create now requires `roleId`. A link now carries the role the organisation plays in the project and an optional note. `POST /v1/admin/project-partners` requires `roleId` (one of the organisation's active 032 roles — otherwise 400 `VALIDATION_FAILED` on `roleId`) and takes `note` (trimmed, up to 160 characters); `PATCH` re-roles a link and edits or clears its note; the admin detail carries `roleId`, `roleTitle` and `note`. New `GET` / `PUT /v1/admin/projects/order` («Порядок показа»): every non-retired project in display order with the order's ETag; a save stores the whole order in one write under `If-Match` (stale → 412 `PRECONDITION_FAILED`), and a created or restored project goes last. Admin: the project's «Организации» tab adds and edits a link through one dialog (organisation, its role, a note, the «Инвестор проекта» mark) with every refusal on its field, and the new «Порядок показа» screen, reached from the project list, moves projects up and down and saves the whole order, refusing a stale save with «Обновить».

- [#3928](https://github.com/doctor-school/ds-platform/pull/3928) [`b196077`](https://github.com/doctor-school/ds-platform/commit/b1960779456bd91bc0906788c356f822140fa855) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Зачем это мне» on the specialty feed (018 EARS-7, [#1502](https://github.com/doctor-school/ds-platform/issues/1502)). Breaking for `@ds/schemas` and `@ds/api-client`: a `SpecialtyFeed` block is now a discriminated union on `kind` — read-backed kinds (`events`) keep `{ kind, read }`, the new `value` kind is `{ kind: "value", items: { title, body }[4] }` with no `read` — so a consumer narrows on `kind` before reading `read`; `specialtyFeedBlocks(code, { value })` now takes the value block's content, and `specialtyFeedBlockRead` accepts only read-backed kinds. The api's feed envelope carries the value block right after the events block, one editorial copy for every specialty (no new endpoint). The doctor feed renders it below the nearest events: the four items and nothing else — the canvas closing strip is not built, and the block makes no statement about money or who pays (LD-9).

- [#3945](https://github.com/doctor-school/ds-platform/pull/3945) [`b697504`](https://github.com/doctor-school/ds-platform/commit/b697504df84a2278ea4151847ea444f84fcff516) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Смежные области» on the specialty feed (018 EARS-8, [#1503](https://github.com/doctor-school/ds-platform/issues/1503)). Breaking for `@ds/schemas` and `@ds/api-client`: the `SpecialtyFeed` block union gains the read-backed `adjacent` kind (last in the F-018-1 order), so an exhaustive switch over `kind` needs a new case; new `AdjacentAreas` schema `{ items: { specialty, direction: { id, slug, title }, feedHref }[] }`. The api adds `GET /v1/storefront/feed/{specialty}/adjacent` (public): adjacent specialties reached only through the managed direction ↔ specialty links and the direction adjacency relation, one entry per specialty through its highest-weight edge, never the chosen specialty or «Другое». `@ds/design-system`: `Link` gains a `chip` variant (a bordered pill link). `@ds/events-storefront`: new `./block` export re-exporting `BlockError` and `BlockRetry`. The doctor feed renders the block last: one chip per adjacent specialty opening that specialty's feed, a statement when there are none, and its own error + «Повторить».

- [#2711](https://github.com/doctor-school/ds-platform/pull/2711) [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Events storefront wave 2 ([#2028](https://github.com/doctor-school/ds-platform/issues/2028)), the read contract of the one feed view on both hosts: `GET /v1/public/events?timeframe=…` accepts the horizon `from`/`to` of the one listing codec and echoes `horizon { from, to, nextTo, nextFrom, remaining, nextBatch }`; a read stating neither a bound nor a cursor page (`cursor` / `limit`) is the horizon read of the tense's default extent, so the bare «Будущие» and «Прошедшие» reads offer «Показать ещё». The cursor page stays for a read that states `cursor` or `limit` and never combines with a horizon. Every Academy listing card carries its event `kind`, attendance `format` and the colleagues' `signUpCount`; the listing `counts` gain `upcomingSchools`, the distinct schools among the upcoming listing-eligible events («N эфиров · M школ»). The new `GET /v1/public/events/live` serves the Academy «Идёт сейчас» from the one live resolution the doctor host uses.

  The doctor feed `GET /v1/storefront/doctor/events` selects each tense by lifecycle, as the Academy listing does: «Будущие» = published and live events, soonest first; «Прошедшие» = ended and archived events, newest first. Both feed reads carry `nextFrom` («Прошедшие» widens backward), `remaining` (the M of «Показать ещё N из M») and `nextBatch` (the N — the events the next widening step adds). «Прошедшие» has no age floor — «Показать ещё» walks back to the oldest archived event, and a requested `from` older than every matching event is echoed clamped to that event's day. «Будущие» reaches at most a year ahead of today. Every horizon response carries at most 500 events in whole days: a larger extent keeps the days next to the edge «Показать ещё» advances — the oldest («Прошедшие») / farthest («Будущие») — and echoes the moved opposite bound (`to` / `from`), so the next «Показать ещё» URL carries both returned bounds and slides the window; every step brings new events until nothing lies beyond. A doctor feed card of an ended event carries the same 014 `recording` projection as the Academy past card, and the projection gains `durationSec`, the primary cut's length.

  **Breaking:**

  - `@ds/api` / `@ds/api-client`: `GET /v1/storefront/doctor/events/live` returns a list of strips (`[]` when nothing is live) instead of one strip or `null`; `GET /v1/storefront/doctor/events` no longer returns today's ended events under «Будущие» or today's not-yet-ended ones under «Прошедшие»; a bare `GET /v1/public/events?timeframe=…` returns the horizon page, not the first 20-card cursor page (send `limit` for a cursor page).
  - `@ds/schemas`: `DoctorEventsLiveStripSchema`, `DoctorEventsLiveReadSchema`, the `DoctorEventsLive*` types and `DOCTOR_EVENTS_LIVE_REFRESH_SECONDS` are removed; `UpcomingBroadcastCardSchema` requires `kind`, `format` and `signUpCount`; `DoctorEventsFeedSchema` and the listing `horizon` require `nextBatch`; `RecordingProjectionSchema` requires `durationSec`; `PublicEventListingQuerySchema.limit` has no default.

- [#3053](https://github.com/doctor-school/ds-platform/pull/3053) [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Event page wave 3 ([#2072](https://github.com/doctor-school/ds-platform/issues/2072)), the read contract of the social proof and the viewers count, on both hosts at once: `GET /v1/public/events/:idOrSlug` and `GET /v1/storefront/doctor/events/:idOrSlug` carry `signUps: { total, sameSpecialty, adjacentSpecialties } | null` and `viewers: number | null`. `signUps.total` is the same colleagues' count the feed and listing cards carry as `signUpCount`; `sameSpecialty` counts registrants whose profile specialty owns one of the event's directions and `adjacentSpecialties` those who reach one through the managed direction adjacency instead. `signUps` is `null` at zero colleague sign-ups and while the event's «Скрыть число записавшихся» option is on. `viewers` is the number of distinct doctors who were in the event's room, `null` unless the event has ended and that number is above zero. Both are the same for a guest and a signed-in reader.

  **Breaking:**

  - `@ds/schemas`: `EventPageViewSchema` (and `EventPageViewBaseSchema`) require `signUps` (`SignUpProofSchema`, whose `total` is positive) and `viewers` (a positive whole number); each is `null` when absent, never omitted.

- [#2771](https://github.com/doctor-school/ds-platform/pull/2771) [`0b41632`](https://github.com/doctor-school/ds-platform/commit/0b41632eda3cdbbf574fe202624bbdf6b1e754e3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Прошедшие» on both storefronts pages by count, not by 14-day windows (019 «Amendment — 2026-10-12», [#2768](https://github.com/doctor-school/ds-platform/issues/2768)): the bare «Прошедшие» read of `GET /v1/public/events?timeframe=past` and `GET /v1/storefront/doctor/events?tense=past` opens on the 10 most recent past events that match the facets, however old, and every `nextFrom` takes in the next 10 older ones (the last step the remainder), in whole МСК days; the control reads «Показать ещё 10 (осталось N)». «Будущие» keeps its day horizon and «Показать ещё N из M». The head subline «N эфиров · M школ» counts the open tab — on «Прошедшие» the past events and their schools — and is not rendered for a tab with no events. The month view on «Прошедшие» without an explicit month opens on the month of the latest past event under the facets.

  **Breaking:**

  - `@ds/schemas`: `PublicEventListingCountsSchema` requires `pastSchools`, the distinct schools among the past listing-eligible events; `DOCTOR_EVENTS_FEED_PAST_STEP_EVENTS` (10) is the «Прошедшие» step.

- [#2797](https://github.com/doctor-school/ds-platform/pull/2797) [`0d8d973`](https://github.com/doctor-school/ds-platform/commit/0d8d973b1e42c3ec60635d8856c1f65dc2085265) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-29/36, 046 EARS-28 ([#2770](https://github.com/doctor-school/ds-platform/issues/2770)): the admin shows every congress contact phone in one format built from its normalised E.164 value — a Russian number as `+7 (XXX) XXX-XX-XX`, any other as plain `+<digits>` — in the roster, the participant card and the 046 submission card, so one number typed two ways never reads two ways. The typed phone stays stored but is no longer displayed.

  **Breaking (`@ds/api`, `@ds/schemas`):** changed field semantics — `phone` on `CongressRosterRow`, `CongressParticipantCard` and `CongressSubmissionCard.submitter` now carries the normalised E.164 value instead of the phone exactly as typed (field names and shapes unchanged). `@ds/schemas` also adds `formatContactPhone`. `@ds/admin` (minor): the three surfaces render the phone through it.

- [#2828](https://github.com/doctor-school/ds-platform/pull/2828) [`0d4da1f`](https://github.com/doctor-school/ds-platform/commit/0d4da1f1f7cbdf106e09e1907dc2d07d5478591f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `GET /v1/ready` now also reports `checks.objectStorage`: the api checks the uploads bucket at startup and every 60 seconds, so a stale or revoked storage key shows as `down` (HTTP 503) and a single warning log with the store's reason (`InvalidAccessKeyId (HTTP 403)`) instead of staying invisible until an upload fails. Storage write and delete errors now carry that same readable reason in place of `UnknownError`. `GET /v1/health` is unchanged. A prod deploy or rollback onto a store that refuses the key now ends red at the smoke step, naming `objectStorage=down` ([#2821](https://github.com/doctor-school/ds-platform/issues/2821)).

- [#2890](https://github.com/doctor-school/ds-platform/pull/2890) [`4fcb5c7`](https://github.com/doctor-school/ds-platform/commit/4fcb5c756b1b7fcb6cade20c32f1d4c96193ea2a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Будущие» on both storefronts pages by count, not by a 14-day horizon (019 «Amendment — 2026-10-12», [#2884](https://github.com/doctor-school/ds-platform/issues/2884)): the bare «Будущие» read of `GET /v1/public/events` and `GET /v1/storefront/doctor/events` opens on the 10 nearest upcoming events that match the facets, however far ahead, and every `nextTo` takes in the next 10 later ones (the last step the remainder), in whole МСК days — a day the tenth event shares with later ones is served whole. With 10 or fewer matching events the whole tense is served and no «Показать ещё» renders. Both tenses now read «Показать ещё N (осталось M)». A day picked in the month view beyond the current «Будущие» extent widens it to take that day in.

  **Breaking:**

  - `@ds/schemas`: `DOCTOR_EVENTS_FEED_HORIZON_DAYS`, `DOCTOR_EVENTS_FEED_HORIZON_STEP_DAYS` and `DOCTOR_EVENTS_FEED_MAX_HORIZON_DAYS` are removed; `DOCTOR_EVENTS_FEED_PAST_STEP_EVENTS` is renamed `DOCTOR_EVENTS_FEED_STEP_EVENTS` (10), the step of both tenses.
  - `@ds/events-storefront`: `FEED_COPY.feed.showMorePast` is removed — `showMoreOf` is the one «Показать ещё N (осталось M)» label of both tenses.

- [#2912](https://github.com/doctor-school/ds-platform/pull/2912) [`94e9c36`](https://github.com/doctor-school/ds-platform/commit/94e9c36ccdaa90005a9a9958279b6b521e5bbf8a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Будущие» steps add exactly 10 events on both storefronts (019 LD-2, [#2908](https://github.com/doctor-school/ds-platform/issues/2908)): «Показать ещё N (осталось M)» names what the step actually adds — 10, or every remaining event when 11 or fewer remain, so there is never a one-event tail — instead of growing the step to the 10th event's whole day. A day the 10th event shares with later ones continues on the next step. The «Будущие» extent is now `from` plus a `count` cursor that «Показать ещё» grows; a stated `to` stays a whole-day extent (a month-view day click on the extent's last day takes the whole day in). With 11 or fewer matching events the default screen shows them all.

  **Breaking:**

  - `@ds/schemas`: the doctor feed and the Academy horizon page replace `nextTo` with `nextCount` (the `count` «Показать ещё» writes into the URL); `DoctorEventsFeedQuerySchema`, `PublicEventListingQuerySchema` and the events-page codec gain `count` (`DoctorEventsFeedCountSchema`).
  - `@ds/events-storefront`: `EventsFeedHorizon.nextTo` is replaced by `nextCount`.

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

- [#5274](https://github.com/doctor-school/ds-platform/pull/5274) [`c926824`](https://github.com/doctor-school/ds-platform/commit/c926824c5c7de6847ba23b47d9ce2f0ec70852ef) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#4491](https://github.com/doctor-school/ds-platform/issues/4491): when an event ends, every active registration of it gets a computed row in `participation_outcomes`: attended, whole minutes, completed (ADR-0016 design §2.19, rule version 1). A desk mark set or cleared after the end corrects `attended`. The attention points and the learning facts of the end are made from the outcomes, as before, except that a person without any registration gets none. A migration writes the outcomes of the events that ended before; it makes no points, facts or letters.

  `presence:export` reads the outcomes: `EventPresence` lists those who attended with `minutes` (now whole, or `null`), `attended`, `completed` and `basis`, computed and migrated alike. Breaking: `intervalSeconds` is gone from the answer and from the command, an event that has not ended is refused, and `DoctorPresenceMinutesSchema` is replaced by `EventPresenceDoctorSchema`. The golden seed has outcomes for its events that are over.

- [#4967](https://github.com/doctor-school/ds-platform/pull/4967) [`a131d18`](https://github.com/doctor-school/ds-platform/commit/a131d18bd386f04e261cf7ae65f748578ce1ffe1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 / 020 EARS-17 ([#4609](https://github.com/doctor-school/ds-platform/issues/4609)): the code no longer knows the free-text partner of an event; an event's partners are its organisation links. Migration 0105 changes nothing in the database: the `events.partner_ref` column stays, unread, until its own later migration, so the previous release keeps running.

  **Breaking:**

  - `@ds/db`: `events.partnerRef` is removed from the table definition.
  - `@ds/schemas`: `partnerRef` is removed from `CreateEventRequestSchema`, `UpdateEventRequestSchema` and `EventAdminDetailSchema`. A request that still carries the key is accepted and the key is ignored.
  - `@ds/api`: the admin event reads no longer return `partnerRef`.

- [#4796](https://github.com/doctor-school/ds-platform/pull/4796) [`b5a8ead`](https://github.com/doctor-school/ds-platform/commit/b5a8eadc11e92de4c6ee048527173f8d8fb51d73) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4777](https://github.com/doctor-school/ds-platform/issues/4777): the copy of Zitadel accounts in `users` follows Zitadel's event log. Every minute the API reads the changes since its bookmark (kept in Redis) and brings only the users named there in step, so a change made in Zitadel arrives within two minutes; the full comparison of the whole directory runs once a day after 03:00 Moscow, 1000 users per page. `ACCOUNT_SYNC_INTERVAL_MS` is the period of that tick (default 60000; `0` disables the background sync); it replaces `RECONCILE_SWEEP_INTERVAL_MS`, and a leftover value of the old name is ignored. A user whose write keeps failing is logged by id and does not hold up the others. A failed pass logs no email or phone.

  Removed: `POST /v1/auth/zitadel/webhook`, which nothing ever called, its request and response schemas, and `IDP_WEBHOOK_SECRET` (a leftover value is ignored).

- [#5023](https://github.com/doctor-school/ds-platform/pull/5023) [`2d53b9c`](https://github.com/doctor-school/ds-platform/commit/2d53b9ce24edcfdd5232b687f9a378bab8678fde) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-17 / 004 EARS-1 ([#4985](https://github.com/doctor-school/ds-platform/issues/4985)): the public event reads of both storefronts no longer carry the `partners` field, which had answered an empty list since the names moved to the authenticated `GET /v1/events/:idOrSlug/partners`. That read and the partners plate are unchanged.

  **Breaking:** the response field `partners` is removed from `GET /v1/public/events/:idOrSlug` and `GET /v1/storefront/doctor/events/:idOrSlug`, from the schemas `PublicEventPageSchema` and `EventPageViewSchema`, and from the generated client types. A consumer built against the previous schema rejects the new answer as incomplete.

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

- [#5093](https://github.com/doctor-school/ds-platform/pull/5093) [`2182895`](https://github.com/doctor-school/ds-platform/commit/21828953c57df005af31ac9ebc41f8dfa45330fa) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-5/12/19/35/39/41/58/64 ([#5034](https://github.com/doctor-school/ds-platform/issues/5034)): a correct password on an account whose e-mail is not confirmed answers `otp_sent` and mails a code; the accepted code signs in and keeps the password and the confirmed phone. A first confirmation by a code without the password, or by a completed reset, ends the earlier sessions and keeps only what the confirming person set. The address is recorded as confirmed only when every step succeeded; otherwise the answer is `503`, and only the next accepted code or completed reset finishes it: until then a password goes on by a code and a live sign-in-host record gets the form. Before a first confirmation starts, an account without a mirror row gets one, unconfirmed, and a row that holds the e-mail confirmed while the IdP holds the current address unconfirmed becomes unconfirmed and keeps its phone. With the proof of the password, a submitted password that cannot be set answers `503` too. A Congress sign-up that cannot read the e-mail state of an account without a row answers `503` and writes none. A phone resolves an account only while its e-mail is confirmed, and the account sync leaves the confirmation of an existing row to that code or reset. `removePhone` reads Zitadel's «phone not found» by its error id.

- [#5316](https://github.com/doctor-school/ds-platform/pull/5316) [`83ff066`](https://github.com/doctor-school/ds-platform/commit/83ff066c62000b5879586f393996766e79b0b85b) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 004 EARS-12 ([#5311](https://github.com/doctor-school/ds-platform/issues/5311)): every full date of an event carries its year, the current year included — the day headings and the cards of the lists, the day agenda of the month, «Мои события», the lists of an expert and a partner, the event card at the sign-in, the calendar leaf and the link name of an event in a course path, and the reschedule and cancellation letters. `formatEventTime` returns it as `fullDate` («16 июля 2026») and `dayLabel` («16 июля 2026, четверг»), without «г.». A month cell and a heading that already names the year do not change.

- [#5218](https://github.com/doctor-school/ds-platform/pull/5218) [`e0efb4a`](https://github.com/doctor-school/ds-platform/commit/e0efb4a5a2f684f68595dbc68eed8b9429982745) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 004 EARS-12 ([#5206](https://github.com/doctor-school/ds-platform/issues/5206)): the zone label beside every event time counts from Moscow time — «МСК», «МСК+7», «МСК−1» (the minus sign U+2212), «МСК+2:30» — and replaces «GMT±N» on both storefronts, in the sign-in card and in the room. `formatEventTime` takes the difference between the shown zone and Moscow at the start of the event, so a zone with daylight saving can read differently in July and in January. Which zone an event is shown in does not change.

- [#4534](https://github.com/doctor-school/ds-platform/pull/4534) [`b7b2f39`](https://github.com/doctor-school/ds-platform/commit/b7b2f3979a63ec6f923b09811473916cba2728b9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 004 EARS-20 ([#4434](https://github.com/doctor-school/ds-platform/issues/4434)): the public page of a `cancelled` event answers by the state it left. One cancelled from `draft` stays not-found on both hosts (`GET /v1/public/events/:idOrSlug`, `GET /v1/storefront/doctor/events/:idOrSlug`), indistinguishable from a non-existent event, and so do its speakers, projects and directions reads. One cancelled from `published` answers 200 with `state: "cancelled"` and `cancellation: { publicText, replacement }` — the replacement's slug, title and start only while the replacement is `published`, `live` or `ended` (007 EARS-23), so a hidden, archived, draft or cancelled replacement is not named; never the reason category or the left state. Every other page carries `cancellation: null`.

  The event page's hero badge reads «Отменено» for a cancelled event; the full cancelled render (notice, public text, replacement) is 020 EARS-30.

- [#4531](https://github.com/doctor-school/ds-platform/pull/4531) [`3e5d784`](https://github.com/doctor-school/ds-platform/commit/3e5d7841bb990d843bea6bc868f6ac01d67557e5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 004 EARS-21 ([#4435](https://github.com/doctor-school/ds-platform/issues/4435)): an event cancelled after it was published keeps its slot on the date-ordered public lists of both storefronts — the Academy and doctor feeds, the month grid, dot grid and day agenda, and the project/direction event lists — marked «Отменено» with the shared `WebinarCard` cancelled look (badge inside the time plate, struck time, muted card, no participation signal). An event cancelled as a draft stays non-public. Cancelled events are excluded from the live and past sets, the home and specialty teasers and the yearly event counter. `UpcomingBroadcastCardState`, `MonthBroadcastEntryState` and `DoctorEventCardState` gain `cancelled`.

- [#5249](https://github.com/doctor-school/ds-platform/pull/5249) [`3e39ff9`](https://github.com/doctor-school/ds-platform/commit/3e39ff99fe82497cee17e47f47e24777d04982e3) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 006 EARS-20, EARS-22…EARS-24, EARS-26 ([#5233](https://github.com/doctor-school/ds-platform/issues/5233)): the live room of both storefronts plays a Kinescope broadcast. `GET /v1/events/:idOrSlug/room` carries `stream.viewerToken` (`{ value, expiresInSec }`) for `kinescope` and `null` for every other provider or without a signing key; only a registered doctor in a `live` event gets it. Before the studio's signal and after a long loss of it the room shows a waiting state and brings the picture up by itself, with no reload; a failure keeps its two automatic retries and «Перезапустить плеер», and a minute of playback gives the retries back. The end of a stream, which the Kinescope player reports only as a pause, is read from its HLS playlist. A recording at the same link is never shown. A broadcast longer than its token goes on: the room reads its grant again before the next player. Attendance minutes and the other four providers are unchanged. Before the scheduled start the phone eyebrow «Эфир не начался» is muted.

- [#4319](https://github.com/doctor-school/ds-platform/pull/4319) [`7c69aa0`](https://github.com/doctor-school/ds-platform/commit/7c69aa082318b3513ec5b711ff16bda37b747137) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-14 ([#4305](https://github.com/doctor-school/ds-platform/issues/4305)): `GET /v1/admin/events` sorts by one column (`sort` = `startsAt` | `title` | `school` | `state`, `dir` = `asc` | `desc`) and filters by lifecycle `state` and a Moscow-day start period (`startsFrom` / `startsTo`, inclusive); the `q` search also matches the school. A query without `sort` keeps the alphabetical title order the pickers read, and the query stays strict.

  The admin «Мероприятия» list runs on the shared admin list: it opens newest start date first, sorts by «Название», «Школа / серия», «Дата и время (МСК)» or «Статус» in either direction, filters instantly by the search, the state and a «Дата проведения» period as removable chips with «Сбросить всё», keeps the whole view in the address, opens an event from its row, and shows record cards with a «Сортировка» select on a phone.

  An address search longer than the route's 160 characters opens as its first 160 characters instead of no search.

- [#4444](https://github.com/doctor-school/ds-platform/pull/4444) [`edcf6f2`](https://github.com/doctor-school/ds-platform/commit/edcf6f2b661479fdf6678d423a0dd72af8f54d10) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-17 ([#4427](https://github.com/doctor-school/ds-platform/issues/4427)): a `platform` event in `draft` or `published` can be cancelled through `POST /v1/admin/events/:id/cancel` (`If-Match` + `Idempotency-Key`, body `{ reason: moved | partner | speaker | other, publicText? }`, the text trimmed, at most 1000 characters, a blank one stored as none). The event moves to the new terminal lifecycle state `cancelled`; the left state, the category and the text are stored on the event (migration 0084: enum value `cancelled`, enum `event_cancellation_reason`, columns `cancelled_from`, `cancellation_reason`, `cancellation_public_text`, `replacement_event_id`, with CHECKs tying them to the state) and one `event.cancelled` ledger row carries the left state and the category. Any other state and every `legacy` event are refused 409 `INVALID_TRANSITION`; a cancelled event takes no further command, and the generic transition route no longer accepts `cancelled` as a target. `EventAdminDetail` gains `cancellation`, and `validTransitions` lists `cancelled` on a draft or published `platform` event.

- [#4445](https://github.com/doctor-school/ds-platform/pull/4445) [`2c6b386`](https://github.com/doctor-school/ds-platform/commit/2c6b386ec31fe60f214ee05502cd6089acd292c9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-22 ([#4432](https://github.com/doctor-school/ds-platform/issues/4432)): `POST /v1/admin/events/:id/copy` (`Idempotency-Key`) copies an event in any state of either machine into a new `platform` `draft` with the start the operator entered: the authored fields, classification, display flags, the active expert / project / direction links, the program-committee grants and the program PDF under a new key are copied; registrations, recordings, stream config, seats, the readiness date, the cancellation and the event-registrar grant are not. A retired kind refuses the copy with nothing written; one `event.copied` audit row names the source.

  The admin event page gets «Копировать» beside the state badge: an inline form asks for the copy's date and time (МСК), refuses an empty start, and on success opens the new draft.

- [#4528](https://github.com/doctor-school/ds-platform/pull/4528) [`24e940f`](https://github.com/doctor-school/ds-platform/commit/24e940f36a1ee46b00902dd3dfc011dc5395f701) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-23 ([#4433](https://github.com/doctor-school/ds-platform/issues/4433)): `CopyEvent` accepts `asReplacement: true` for a `cancelled` source. Under the source's `If-Match` (428 absent, 412 stale), the same transaction that creates the copy points the cancelled event's replacement at it (a later replacement copy re-points it) and appends one `event.replacement_marked` row on the cancelled event. A source that is not cancelled is refused with 409 `EVENT_NOT_CANCELLED` and nothing written.

  On a cancelled event the admin «Копировать» form offers «Это замена отменённого мероприятия»; checked, the copy is marked as the replacement.

- [#5136](https://github.com/doctor-school/ds-platform/pull/5136) [`3d9502c`](https://github.com/doctor-school/ds-platform/commit/3d9502c7511ecfc6be80f9bed831106eea990bd1) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 007 EARS-25 ([#1719](https://github.com/doctor-school/ds-platform/issues/1719), [#1720](https://github.com/doctor-school/ds-platform/issues/1720)): saving an event and its stream config requires the `If-Match` of the version it was read at — 428 without it, 412 when it is unusable or outdated, the 409 of the state first — so one administrator's save never silently replaces another's, and a refused save leaves no uploaded programme file behind. The admin forms send the version they were rendered from, say in Russian that nothing was saved, keep the input and offer the current data; an event whose state allows no edit shows its data read-only with the reason. `@ds/schemas` exports `isEventEditable` and `isStreamConfigurable`.

  012 EARS-7 ([#1978](https://github.com/doctor-school/ds-platform/issues/1978)): a refused expert link keeps the dialog, the role and the position; a taken position is said at its field.

- [#4836](https://github.com/doctor-school/ds-platform/pull/4836) [`e782e24`](https://github.com/doctor-school/ds-platform/commit/e782e24b5ed9144c2c8139b35fccd42c04703339) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-13/14 ([#1295](https://github.com/doctor-school/ds-platform/issues/1295), [#1296](https://github.com/doctor-school/ds-platform/issues/1296), [#1977](https://github.com/doctor-school/ds-platform/issues/1977)): an expert is withdrawn and restored through the lifecycle-impact preview. New `GET /v1/admin/experts/:id/lifecycle-impact` and `POST /v1/admin/experts/:id/retire|restore` (If-Match + `Lifecycle-Impact-Token`; a moved world answers 412 `LIFECYCLE_IMPACT_STALE`). The sole curator of a published project is refused with 409 `PUBLISHED_PROJECT_REQUIRES_CURATOR` naming the projects; a content-removed expert is never restored. The preview gets the row kinds `material` and `lesson` and lists a project only when it has a public page. A new project link and a curator handover on a draft project refuse a retired expert. In a lesson's interactive series an expert who is not published, a restored draft included, reads without name and photo; a series write and a lesson publish claim the experts they name. In the admin, the expert «Публикация» tab offers «Снять с публикации» / «Вернуть». The shared confirmation dialog now asserts the version its preview was read at, so a record edited in another tab no longer refuses every later confirm. A preview the api refuses (a 4xx) is never retried: the dialog closes with that refusal and the page re-reads the record, so the status and the offered action are the server's, while an unsaved edit stays. The expert preview lists event links last.

- [#4768](https://github.com/doctor-school/ds-platform/pull/4768) [`cfb91e6`](https://github.com/doctor-school/ds-platform/commit/cfb91e68017cca109c9c119beae25af930ad9d91) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-13 ([#4749](https://github.com/doctor-school/ds-platform/issues/4749)): the preview of retiring a published direction lists its published learning schools (the new `school` row kind), and every school that references the direction is in the fingerprint, so a school added or changed after the preview makes the confirmation 412 `LIFECYCLE_IMPACT_STALE`. Creating a school claims its direction and refuses a retired one with a `directionId` field error, which «Новая школа» shows at the field. The retire dialog's texts name the schools.

  030 EARS-17 ([#4751](https://github.com/doctor-school/ds-platform/issues/4751)): the «Публикация» tab of a published project without results says that the project is not on the site and why.

- [#4315](https://github.com/doctor-school/ds-platform/pull/4315) [`a2c54eb`](https://github.com/doctor-school/ds-platform/commit/a2c54eba0a7581171811371aa90f5d9967962db4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-31: an expert's link to an event carries a required programme role `speaker | moderator` («Докладчик» / «Модератор»); the link's `role` becomes an optional caption, and the public speaker item carries it or `null`. The forward migration gives every existing link `speaker` and keeps every caption.

  Admin: the «Привязать эксперта к мероприятию» dialog and its edit choose «Роль» from «Докладчик» / «Модератор» (no free text, nothing preselected), and the old role box becomes the optional «Подпись спикера», shown above the name; each link card shows both.

- [#5294](https://github.com/doctor-school/ds-platform/pull/5294) [`c0b6da8`](https://github.com/doctor-school/ds-platform/commit/c0b6da853401d23d93117224ef81b339a95f3e15) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 014 EARS-9 ([#5265](https://github.com/doctor-school/ds-platform/issues/5265)): the tab «Записи» of «Мои события» and its count hold the `in_archive` legacy events of the doctor beside the `ended` ones, newest first, on both storefronts; `MyEventState` gains `in_archive`. A retired registration and a registration of a retired event are in neither tab and in neither count.

- [#4711](https://github.com/doctor-school/ds-platform/pull/4711) [`492f37a`](https://github.com/doctor-school/ds-platform/commit/492f37ae4de5086a7b6366c9b6d40a6283b10d1a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 018 EARS-5 ([#1500](https://github.com/doctor-school/ds-platform/issues/1500)): `GET /v1/storefront/feed/{specialty}/schools` answers `FeedSchools` — every open school of the specialty's own directions in read order (`kind: "school"`, 023's course and lesson counts), the first followed by at most `FEED_SCHOOL_COURSES_LIMIT` (1, the block's depth in the read contract — LD-3; a later school's courses are on its school screen) of its published courses (`kind: "course"`, `lessonCount` = its published lessons, 023 D13, the signed-in doctor's 023 course `state`, null for a guest), and the published schools with no published course in `preparing` («Готовится», with the school's own `soonNote`). Public, `private, no-store`; an unknown specialty is the feed's 404 as on the sibling reads; no project, project id or price is a field. A course carries `partner`, the 023 EARS-22 public partner name its 024 partner mark shows, plus `document` and `nextLessonNumber`, the 023 school-read card fields, so the one course card of `@ds/learning/ui` (`courseCard`, shared with the 023 school screen) draws a course alike on the feed and on its school screen. The design-system `FeedCard` content variant gains `featured`, the canvas large size of a block's lead card. `LearningDoctorService.schoolsOfDirections` reads every school of the feed in one batch (a fixed number of queries) over the same course-read core and school status as the 023 school read, so publication, the `open`/`soon` rule and per-doctor states stay 023's. `schools` joins `SpecialtyFeed.blocks` between events and «Зачем это мне», and the doctor sees the «Школы и курсы» block in the specialty feed: every open school and the read's course as content cards in read order, drawn as the read answers with no host-side selection (the first school featured; 023 copy, «N уроков», the course document, the partner mark of a partner course), a preparing school as «Готовится» with its note, an empty block saying so in a dashed frame with «Смежные области ↓» and «Общие события платформы →» (`/events?specialty=all`), a skeleton while it loads and its own «Повторить» on a failed read.

- [#5019](https://github.com/doctor-school/ds-platform/pull/5019) [`bb3eab5`](https://github.com/doctor-school/ds-platform/commit/bb3eab599c5154a8730787fceb87ff3e6dd97d1e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 018 EARS-6 ([#1501](https://github.com/doctor-school/ds-platform/issues/1501)): `GET /v1/storefront/feed/{specialty}/lessons` answers `FeedLessons` — `{ lessonOfTheDay }`, one lesson per Moscow calendar day, the same for every reader of the specialty, or null when none qualifies. The candidates are the lessons of the published courses of the specialty's own directions that a doctor with no progress can start (not locked, not hidden, at least one step), in read order; the day's number picks one, with no storage and no job (`LearningDoctorService.lessonOfTheDay`, a fixed number of queries). The payload is the lesson's public metadata: title, length, course, school, the day it is chosen for and `href` to its first step (`doctorStepPath`); `state` is `gate` for a guest, `started` / `done` / null for a signed-in doctor. Public, `private, no-store`; an unknown specialty is the feed's 404 as on the sibling reads. `lessons` joins `SpecialtyFeed.blocks` between the schools and «Зачем это мне», and the doctor sees the «Уроки» block in the specialty feed: the lesson of the day as one featured content card with its school, course and length, leading to the lesson's first step; a started lesson says «Продолжить →», a done one carries its mark, a guest's card says «нужна регистрация» and leads to registration and back to the feed. Without a lesson the block says so; it has its own skeleton and its own «Повторить» on a failed read. The spec drops the mobile-application line until the application exists and the all-lessons link for good.

  018 EARS-11: the doctor storefront's auth flow admits a specialty feed (`/feed/<code>`, `routes.feed`) as a return target, so a guest who registers or signs in from the lesson card lands back on that specialty's feed. The Academy declares no feed and is unchanged.

- [#4526](https://github.com/doctor-school/ds-platform/pull/4526) [`de75e02`](https://github.com/doctor-school/ds-platform/commit/de75e025388e442097f044877be389626b969aba) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-31 ([#4437](https://github.com/doctor-school/ds-platform/issues/4437)): a doctor's registration on an event cancelled from `published` stays in «Мои события» → «Предстоящие» while its start is ahead, marked «Отменено», and the «Предстоящие» count includes it; it never enters «Записи», and an event cancelled as a draft is in neither tab. The `MyEvents` tab predicate admits `state = 'cancelled' AND cancelled_from = 'published'` in the upcoming window, and `MyEventItem.state` gains `cancelled`. `WebinarCard` gains `cancelled` / `cancelledLabel`: the «Отменено» badge inside the time plate on every width, the struck time and the muted card, with every participation signal (live, CTA, sign-up count, registered marker, cost, seats, recording and venue-time lines) suppressed — the one cancelled look the public lists reuse (004 EARS-21).

- [#4313](https://github.com/doctor-school/ds-platform/pull/4313) [`4349d38`](https://github.com/doctor-school/ds-platform/commit/4349d38b8190ef7f5807fc2c90779570549a1886) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-1 / EARS-2 / EARS-27 / EARS-28 ([#4282](https://github.com/doctor-school/ds-platform/issues/4282)): a module's club and the module reward. `PATCH /v1/admin/learning/modules/{id}` takes `clubEventId` (a live 020 event, `null` turns the club off; an unknown or removed event is refused naming the field) and the admin module read carries `clubEventId` with the event's title and start. The 024 rule setting `module.reward` (`points` | `document` | `both`, platform default `points`) is set at the course and the module layers through the existing rules endpoints; on a published course its change takes `learning_rules_editor`. Migration 0079 adds `learning_modules.club_event_id` and the platform seed value. In the admin the course editor picks, shows (title and Moscow start), changes and clears each module's club through the events picker, and the rules editor offers «Награда за модуль» as a choice («Баллы», «Документ», «Баллы и документ») at the course and module scopes.

- [#4278](https://github.com/doctor-school/ds-platform/pull/4278) [`40352e8`](https://github.com/doctor-school/ds-platform/commit/40352e8b68517e820c010f3e986af0039470cb06) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-26 / EARS-27 / EARS-28 ([#4018](https://github.com/doctor-school/ds-platform/issues/4018)): the school → course → module structure editor. Staff create a school by direction, leading expert and project, edit its data (facts up to four, «скоро», community, mentoring and internship offers), publish or unpublish it and order its courses; in a course they edit its data and partner, rename and order its modules and publish it once it holds a published lesson. New admin endpoints under the existing envelope: `PATCH /v1/admin/learning/schools/{id}`, `POST …/schools/{id}/publish|unpublish`, `PUT …/schools/{id}/course-order`, `PATCH …/courses/{id}`, `PUT …/courses/{id}/module-order`, `PATCH …/modules/{id}`.

  A school republished while it already has a published course sends its pending «first course open» notices once (023 EARS-7).

- [#4837](https://github.com/doctor-school/ds-platform/pull/4837) [`e671d42`](https://github.com/doctor-school/ds-platform/commit/e671d42a3993cf4903b5e430a274a9b3c63c0661) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-2 / EARS-4 / EARS-10 / EARS-13 / EARS-16 / EARS-28 / EARS-31 ([#4013](https://github.com/doctor-school/ds-platform/issues/4013)): two step types of a lesson — `microlearning` (1…30 cards, each with an optional illustration) and `clinical-case` (1…20 stages, each with an optional question).

  Server. `POST` / `PATCH /v1/admin/learning/steps` take the two payloads; the ids of cards, stages and options are the server's. `PUT` / `DELETE /v1/admin/learning/steps/{id}/cards/{cardId}/image` store and release a card's illustration: an upload is refused before its body is read when the step cannot take it, and names the file as the refused field. The doctor's facts gain `card-viewed`, `case-answered` (the first answer stands) and `case-end` (refused while a question has no answer). Every step read carries `reader`, an opaque value of the person it was made for; a fact may send it back as the optional `reader` and is refused with `409 LEARNING_READER_CHANGED` when another person has signed in since. Publishing a lesson again keeps what a doctor had finished when a card or a question was added. The golden seed holds the course `golden-course-content-steps`.

  The doctor reads a card at a time, and walks a case a stage at a time and past a question only once the answer is stored. At the first report refused because another person has signed in or the session ended, the step of any type stops and reports nothing more, a playing Kinescope or Rutube video is paused, and one alert says which of the two happened and offers a reload; nothing is read for the new person before it, and the progress of the previous person is never counted for another. For that pause `RecordingPlayer` gains `controlRef` with `pause()` and `@ds/room` `providerPauseCommand`.

  Staff compose the two types on the admin lesson screen: they order cards and stages and upload an illustration. A refused save keeps what was typed, and a save over another window's change warns first.

- [#4419](https://github.com/doctor-school/ds-platform/pull/4419) [`014853a`](https://github.com/doctor-school/ds-platform/commit/014853a9bbcd231d855fbd9a9c53ac99ba0be27f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-28 / EARS-19 ([#4014](https://github.com/doctor-school/ds-platform/issues/4014)): staff set a question's corrective step in the admin test editor. Each question has «Разбор при ошибке» listing the course's steps by module › lesson, with «Без разбора» as the empty choice; the pick is saved and read back on edit. The API accepts `correctiveStepId` on every question format only for a live step of the same course other than the test itself, otherwise it refuses with a field error on `payload.questions.<i>.correctiveStepId` and nothing changes; the admin lesson read carries `courseSteps` for the picker. A doctor who answers that question wrong sees «Разбор по этой ошибке» with «Посмотреть разбор» leading to the step.

- [#4495](https://github.com/doctor-school/ds-platform/pull/4495) [`112cd7f`](https://github.com/doctor-school/ds-platform/commit/112cd7fb12b2b6f2e797eeacd7b3b605e24975b0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-19 ([#4482](https://github.com/doctor-school/ds-platform/issues/4482)): an entry test that does not count toward the lesson is blind, as the app's pre-test. `LearningAttemptResult` gains `blind: boolean`; on `POST /v1/me/learning/attempts/{attemptId}/submit` of such a test it is `true` and `questions` is empty, so no per-question verdict, answer, correct answer, explanation or corrective step leaves the server. Score, threshold, pass, attempts left, the pause and the changes stay as before, and the stored `attempt-submitted` fact keeps its answers and score. Counting entry tests and exit tests return `blind: false` and every question as before.

  The path's test kicker facts gain `counts` (the same rule as the step read), so the kicker of an entry test that does not count names no pass mark («10 вопросов»). On the doctor step screen such an entry test's intro reads «Результат входного теста не влияет на зачёт урока. После отправки вы увидите итог в процентах — без разбора ответов.», and its result (also after a reload) is an info alert «Ответы приняты» / «Входной тест: N %.» with «Урок открыт — дальше по шагам, начиная с …» and the way to the next step — no verdict, no per-question answers, no corrective offer.

- [#4884](https://github.com/doctor-school/ds-platform/pull/4884) [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-56/57/58/61/62 ([#4839](https://github.com/doctor-school/ds-platform/issues/4839)): a lesson can refer to existing events of any kind and format. Staff add, reorder and remove them through `POST /v1/admin/learning/lessons/:id/events`, `PUT …/lessons/:id/event-order` and `DELETE …/lesson-events/:id`, under the lesson's version, on a draft and on a published lesson alike; every refusal is a field error that names its reason, and `participation: "required"` is refused until [#4880](https://github.com/doctor-school/ds-platform/issues/4880). The admin lesson read lists the events with the reason doctors do not see one. The course path and the lesson read carry `events` beside `steps`, each with the card of the doctor events feed; steps, counts, durations and statuses are unchanged. Migration 0100 adds the table `learning_lesson_events` and the enum `learning_event_participation`.

- [#4949](https://github.com/doctor-school/ds-platform/pull/4949) [`a7f0966`](https://github.com/doctor-school/ds-platform/commit/a7f0966240c116ef078743fc831a8574d5395359) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-62…EARS-65 ([#4880](https://github.com/doctor-school/ds-platform/issues/4880)): an event of a lesson can be required, and a course that has required events is done only when the doctor took part in each, in its replacement or in its substitute; lessons, steps and their unlocks do not depend on it. On the course path a required event stands on the line itself with «Участие обязательно», «Вы участвовали» or «Участие не отмечено»; the step screen says the same above the event's card, and when only required events are left the course says so. In the admin the lesson's event section sets the participation, names a substitute, marks a doctor by hand and shows which events need action. In the API staff set the participation and a substitute with `PATCH /v1/admin/learning/lesson-events/:id` (or on add), see how many doctors a change affects with `POST …/lessons/:id/events/preview` and choose whether earned completions stay, and record participation by the account's email with `POST …/lesson-events/:id/marks`. On a course that was ever published a change of requirements needs `learning_rules_editor`. The admin lesson read names the required events that need action and why. The course path and the lesson read carry `attendance`, `awaitingReplacement` and `hasSubstitute` on a required event, and the path carries `requiredEventsLeft` when only required events are left. A course completed earlier stays completed unless the staff member chose otherwise, also when the doctor finishes it while the change is being saved. A required event counts from the first publish of its lesson on, also while the lesson is unpublished for an edit: unpublishing and publishing it again completes no course for a doctor who did not take part, and while it is unpublished its requirements cannot be changed. The admin lesson read carries `requirementsInForce`. A change, a publish, an attendance mark or the end of an event that waits too long for another change answers `503 RESOURCE_BUSY` instead of a 500, and the admin says to repeat it. Migration `0102_4880_required_events` adds `learning_lesson_events.substitute_for_id`, `learning_lessons.first_published_at` (filled for the lessons published now), the subject of a rule change and an index on the replacement marks of `audit_ledger`.

- [#4470](https://github.com/doctor-school/ds-platform/pull/4470) [`e636202`](https://github.com/doctor-school/ds-platform/commit/e6362020b49e979916276d889cd42229f5b7add4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-4 / EARS-6 / EARS-8 / EARS-18 ([#4014](https://github.com/doctor-school/ds-platform/issues/4014)): the entry test. A lesson test step takes `kind: "entry"` besides `"exit"` on the admin write and reads it back; a lesson holds at most one entry test (a second is refused on `payload.kind`, nothing written). WHILE the resolved `test.entryRequired` is on, the lesson's other steps are `locked` with the new reason `{ kind: "entry-test", stepId }` («Шаг откроется после входного теста») until the doctor submits the entry test, whatever its score; WHILE `test.entryCounts` is also on, the entry test counts toward the lesson's completion only once passed. Publish refuses `entryTest` only when the rules require an entry test and the lesson has none.

  The doctor's test step read adds `counts` (does the score count toward the lesson), `attempts` and `pauseMin`; the path/lesson step's test facts add `kind`. Editors pick a lesson test's kind on the composition screen («Итоговый тест» by default / «Входной тест»), and an edited test reads its stored kind back. On the doctor storefront the strip names the entry test and notes the steps it holds, a held step opened directly shows the reason and «К входному тесту», and the entry test has its own intro (with the counts alert WHILE it counts) and result (passed / failed, the lesson open, the way to the next step) per `design-source/doctor-lesson.dc.html`.

- [#4926](https://github.com/doctor-school/ds-platform/pull/4926) [`76adeca`](https://github.com/doctor-school/ds-platform/commit/76adeca3ac5a1ab227f78a284e78c74e66f64f2e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-3, EARS-63 ([#4198](https://github.com/doctor-school/ds-platform/issues/4198)): attendance of an event becomes a learning fact. A `present` mark (044) and the end of an event with the doctor's share of room presence (006) write `event-attended` for any event and `club-attended` for every module whose club the event is, so a module's club can count toward its completion; clearing the last mark takes the credit back, and points already accrued stay. Setting a module's club to an event already attended credits its participants. The new setting `club.onlinePresenceShare` (70 % on the platform, set at a course or a module) is compared at evaluation and shown in the admin rules editor as «Участие онлайн засчитывается от». Migration `0101_4198_event_attendance_facts` seeds the setting and writes the facts of attendance recorded earlier.

- [#4529](https://github.com/doctor-school/ds-platform/pull/4529) [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-42 ([#4517](https://github.com/doctor-school/ds-platform/issues/4517)): the lesson composition screen edits an `interactive-series` step. The new-step form takes the choice heading, the prompt line and two to four options, each with an expert picked through the 012 registry search (`GET /v1/admin/experts`) and its approach; a saved series shows each picked expert's name and photo from the registry record, edits, reorders, adds and removes options, sets the intro's and each branch's video source with its media length through the part-source endpoint, and previews the step with the doctor's own `SeriesBody` (recording no fact). A fifth option, a removal below two, a removal on a published lesson or of an option a doctor has played, and an addition on a published lesson are unavailable with their reason; a refused write and a refused publish name each series field in words. The admin step read gains `playedPartIds` (the series parts any doctor holds a fact on). The editor shows the published-lesson add refusal (`409 INVALID_TRANSITION`) as unavailable before the write. On a published lesson an option switched to an expert that is not publishable (unpublished, retired or without a photo) is refused with a field error naming that expert; the choice heading, the prompt line and every part's video source stay editable there.

- [#4529](https://github.com/doctor-school/ds-platform/pull/4529) [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-35…38, EARS-43 ([#4517](https://github.com/doctor-school/ds-platform/issues/4517)): the `interactive-series` element type on the API. A series step holds an intro, the choice (heading, prompt) and two to four options, each naming an expert of the 012 registry and an approach; part ids are the server's, and each part's video source and length are set through `PUT /v1/admin/learning/steps/{stepId}/parts/{partId}/source` (also on a published lesson). Publishing names each missing series item (sources, heading, prompt, an expert published with a photo, the approach), and removing an option of a published series or one a doctor holds progress on is refused `409 LEARNING_SERIES_OPTION_REMOVAL_REFUSED`. Doctors record `branch-chosen` and per-part `position` facts (`422 LEARNING_SERIES_PART_INVALID` for a foreign part, a chosen intro or an unchosen branch); the step counts once a chosen branch is watched to `viewed.video.percent`, and `GET /v1/me/learning/steps/{stepId}` returns every part, each option's expert name and signed photo and the per-part progress for the website and the app.

- [#4581](https://github.com/doctor-school/ds-platform/pull/4581) [`752ae8f`](https://github.com/doctor-school/ds-platform/commit/752ae8f6292c7b92962be27872389b63a3e96f14) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-44…53 ([#4574](https://github.com/doctor-school/ds-platform/issues/4574)): lesson video on Kinescope. Staff upload a lesson video right on the lesson composition screen and in every series part: the browser sends the file in 16 MiB parts straight into the private DS bucket with its own uploaded share, the API completes the upload and hands the master to Kinescope, and the field shows `sending`, `processing`, `done` or `error` with its reason, with «Отправить заново» for a stored master; the source becomes `kinescope` only when Kinescope reports the video done, the earlier source playing until then, and a lesson whose video is not done is refused publish. Hand-typed provider pickers no longer offer `kinescope`. The API gains the Kinescope typed client, the handoff with its deterministic duplicate rule, the Basic-auth webhook, the reconciliation sweep, the `drmAuthToken` of the doctor's step read and the `drm-auth` callback (200/403, fail-closed). On the doctor storefront a `kinescope` video step or series part plays in the Kinescope IFrame API player with that token, its `TimeUpdate` and `DurationChange` feeding the step's watched share; a player error or stall shows the player failure state and a retry re-creates the player.

- [#4785](https://github.com/doctor-school/ds-platform/pull/4785) [`0d6c948`](https://github.com/doctor-school/ds-platform/commit/0d6c9483e85cac3b3f9870a5e02344bbd9c0d67b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-2 / EARS-16 / EARS-23 / EARS-28 ([#4013](https://github.com/doctor-school/ds-platform/issues/4013)): the partner of a download step, the lesson rating and the feedback on a partner's step, on the server. `POST` / `PATCH /v1/admin/learning/steps` take `partnerOrganisationId` (a live 032 organisation) on a `download` step and refuse it on any other type; the doctor step read carries `partner` (`{ name }`, the name `null` while the registry does not show it) and `lessonRating`, and its test body `everPassed` (the doctor has passed this test at any time; a submitted attempt now keeps whether it passed under the pass mark of its moment). `PUT /v1/me/learning/lessons/{lessonId}/rating` keeps one rating of one to five stars per doctor and lesson; `POST /v1/me/learning/steps/{stepId}/feedback` stores each feedback on a partner's step under its `Idempotency-Key` (a retry stores nothing new), answers `422 LEARNING_FEEDBACK_NOT_TAKEN` on any other step and `429 LEARNING_FEEDBACK_LIMIT_REACHED` past ten feedbacks of a doctor on a step within 24 hours. Staff read a lesson's feedback at `GET /v1/admin/learning/lessons/{id}/feedback`, newest first, without the doctor. `@ds/learning/client` gains `rateLesson` and `sendFeedback` and now reads a refusal's `errorCode`, so a test that cannot be started yet says so instead of showing the general failure. The golden seed holds partner downloads, ratings and feedback at volume.

  The admin lesson screen picks the partner of a download step (the course page's picker, now one shared field that names a saved partner outside its first page) and shows a refused organisation on that field; below the steps it lists the lesson's feedback a page at a time, without the doctor.

  The doctor's step screen marks a partner's material in its header («Партнёрский материал · <partner>», without the name while the registry does not show it) and asks «Как вам урок?» under a passed exit test, on the result and on a later visit, a later failed attempt included: one to five stars, the last pick wins even when made while an earlier one is being saved, a failed send restores the stored rating and says so. `@ds/design-system` gains the `StarRating` primitive (bespoke from the canvas: the `Button` variants carry an offset cast and 16 px icons), and `FEED_CARD_COPY.partner` takes a partner without a name.

  Under a partner's material the doctor opens «Оставить отзыв о материале» in place: the form says that Doctor.School staff read the feedback and the partner gets only an anonymised summary, refuses a blank text and names the 2000-character limit once it is passed, keeps the text when a send fails or the daily limit is reached, and gives way to the thanks when it is stored. A step without a partner offers none of it.

  The problem filter the 012, 024, 025, 033 and materials routes share no longer writes a failed query's parameters to the API log: it logs the error class, the SQLSTATE, the constraint, table and column names and the stack frames. The HTTP answers are unchanged.

- [#4346](https://github.com/doctor-school/ds-platform/pull/4346) [`bc3cb0b`](https://github.com/doctor-school/ds-platform/commit/bc3cb0b8135a5e03dc50e4831dea24b31ef73c52) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-32 / EARS-33 / EARS-4 / EARS-19 ([#4272](https://github.com/doctor-school/ds-platform/issues/4272)): test question formats. A test question takes a `format` — `choice` (the default), `multi`, `statement`, `order`, `match` or `image-choice` — each validated by its own bounds, with an optional `context` and the per-question explanation. `PUT /v1/admin/learning/questions/{id}/media` uploads an image-choice question's image with its alt text, and publishing refuses an image-choice question without both. An attempt serves opaque per-attempt ids (order items and match rights shuffled, never the correct order) recorded in `learning_attempts.presented`; a submit resolves every id through it, grades per format and refuses a malformed answer with `422 LEARNING_ANSWER_INVALID` before storing anything. The result lists, per question, the doctor's answer, the correct answer and the explanation. An attempt started before this release is graded the old way. Migration 0080 adds the question columns, `learning_question_items`, `learning_question_pairs` and `learning_attempts.presented`.

- [#4994](https://github.com/doctor-school/ds-platform/pull/4994) [`c7fc123`](https://github.com/doctor-school/ds-platform/commit/c7fc1234591c20ea4a3bb9b9445957bfc1f3a1bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-21 ([#4015](https://github.com/doctor-school/ds-platform/issues/4015)): the rule «repeat allowed» now takes effect. While it is off, a done step of a done lesson is offered as «Открыть» instead of «Повторить», its test has no start or retake, a fact that adds nothing to what the doctor already has is answered `not-recorded` with the stored progress, and an attempt is refused with `409 LEARNING_ATTEMPT_UNAVAILABLE`. The rest of a first pass — another opinion of a series, an unanswered case question, the unwatched part of a video — is recorded as usual. A step that is not done, or that the rule of an unfinished item still reads, takes facts and attempts as before. Path, lesson, step and attempt-result reads carry `repeatAllowed`. With the rule on, which is the default, no screen changes.

- [#5084](https://github.com/doctor-school/ds-platform/pull/5084) [`4b547e2`](https://github.com/doctor-school/ds-platform/commit/4b547e23a92079bd4881378b480efdf91a70844f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-20 ([#4014](https://github.com/doctor-school/ds-platform/issues/4014)): the test-out of a lesson. A doctor who knows the material passes a later lesson by its own test: where only the order holds the lesson, the course path of the doctor storefront offers «Перейти сюда — сдать тест по пропущенному», and «Начать досрочную сдачу» opens the test on its own screen `/courses/{courseSlug}/test-outs/{lessonId}`. A pass credits the lesson and every skipped step before it, and the path goes on from the next lesson; a fail changes nothing on the path and names when the next attempt opens. A guest gets the registration gate with this address as the return target.

  Staff keep the test on the lesson's composition screen; it is no step and changes no step count, duration or completion rule. It is offered only where the rules allow it (`testOut.allowed`), with the pause of `testOut.pauseMin` after a fail. In the API: `PUT` / `DELETE /v1/admin/learning/lessons/{id}/test-out` under the lesson's version, `GET /v1/me/learning/test-outs/{lessonId}`, `POST …/attempts` and `POST …/attempts/{attemptId}/submit`; the path marks such a lesson `test-out-reachable` and carries `testOut` and `testedOut`. Migration `0115_4014_test_out_tests` lets a test belong to a lesson instead of a step.

- [#4532](https://github.com/doctor-school/ds-platform/pull/4532) [`62ef2e0`](https://github.com/doctor-school/ds-platform/commit/62ef2e0efaed1ca7b853a3fc99728a39cf570404) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 029 EARS-16: `GET /v1/public/experts` — a public, no-auth cursor page (`limit` default 12, at most 48) of the published experts of the 012 registry, earliest `first_published_at` first with the slug tie-break; each item is exactly the 012 public expert summary (id, slug, name, role, credentials, affiliation, a read-time signed `photoUrl` or null) plus `initials` and `firstProject` — the first item of the reverse read `GET /v1/public/experts/{slug}/projects`, read for the whole page in one batched query. Drafts, retired and content-removed experts, storage keys and admin fields never appear.

- [#4246](https://github.com/doctor-school/ds-platform/pull/4246) [`16577f6`](https://github.com/doctor-school/ds-platform/commit/16577f69d81c262b1375871ac13861d0bf350b57) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 029 EARS-4: `GET /v1/public/experts/count` returns `{ count }` of the published experts of the 012 registry, computed per request, with no authentication — the number the Academy home shows on the «Экспертам» card.

- [#4585](https://github.com/doctor-school/ds-platform/pull/4585) [`5c15532`](https://github.com/doctor-school/ds-platform/commit/5c15532f4a520f3925465722d4852f9e30b28761) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 030 EARS-12 / EARS-22 ([#4564](https://github.com/doctor-school/ds-platform/issues/4564)): projects gain the mark «Показывать на главной» (`projects.show_on_home boolean not null default true`, migration 0086 — every existing project and every new one starts marked). The admin project form sets and clears it under the project's `If-Match` version; `GET /v1/public/projects?onHome=true` returns only the marked public projects in catalog order and item shape (any other `onHome` value `400`); no public item carries the mark. The Academy home's «Что мы делаем» block now reads that selection, while the hero's projects count keeps reading the full catalog.

- [#4576](https://github.com/doctor-school/ds-platform/pull/4576) [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 030 EARS-21 ([#3507](https://github.com/doctor-school/ds-platform/issues/3507)): projects gain the optional free-text field «Кого ищет проект» (`projects.sought_expert`, migration 0085; trimmed, 1–120 characters, empty ⇒ `null`). The admin project form edits it, the admin project contract validates it, and `GET /v1/public/projects/{idOrSlug}` carries it as nullable `soughtExpert`.

- [#4892](https://github.com/doctor-school/ds-platform/pull/4892) [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 031 EARS-1, 3, 7 ([#4827](https://github.com/doctor-school/ds-platform/issues/4827)): the public reads of the Academy expert page. New `GET /v1/public/experts/{slug}` answers one published expert with the biography, and `GET /v1/public/experts/{slug}/broadcasts` every public broadcast the person takes part in, for both sites, as running, upcoming and past ones with the number of all past ones. The items of `GET /v1/public/experts/{slug}/projects` carry `outputs`. All three answer the same `404` for an unknown, draft, retired or removed expert. The golden seed holds an expert for each state of the page.

- [#5021](https://github.com/doctor-school/ds-platform/pull/5021) [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-15, 16, 17, 29, 30, 31 ([#5006](https://github.com/doctor-school/ds-platform/issues/5006)): the reads of the Academy partner page. For anyone, `GET /v1/public/organisations/{slug}` answers one public organisation with its roles and description, `…/projects` its public projects and `…/experts` the experts of those projects. For a signed-in visitor only, `GET /v1/organisations/{slug}/events` answers its events of both sites as running, upcoming and past ones, and `GET /v1/organisations/{slug}/experts` the experts of its projects and events together. All five answer the same `404` for an unknown, draft, retired, name-hidden or catalogue-hidden organisation. The golden seed holds a partner for each state of the page.

- [#5037](https://github.com/doctor-school/ds-platform/pull/5037) [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-21, 22, 26, 29, 32 ([#5007](https://github.com/doctor-school/ds-platform/issues/5007)): the reads of the Academy partners catalogue. For anyone, `GET /v1/public/organisations` lists the public organisations on the list contract of 050, with a search over the name, the facet «Роль» and the number of public projects on each card. For a signed-in visitor only, `GET /v1/organisations/event-counts` answers the number of events the page of each organisation of the catalogue shows. A draft, retired, name-hidden or catalogue-hidden organisation is in neither. The golden seed holds 62 organisations for the catalogue.

- [#5045](https://github.com/doctor-school/ds-platform/pull/5045) [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-24, 030 EARS-8, EARS-13 ([#5008](https://github.com/doctor-school/ds-platform/issues/5008)): the `investor` of an item of `GET /v1/public/projects` and every organization of `GET /v1/public/projects/{idOrSlug}` carry `slug`, the address of the partner page, or `null` when the organization is hidden from the partners catalogue and has no page.

- [#5021](https://github.com/doctor-school/ds-platform/pull/5021) [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-33 ([#5006](https://github.com/doctor-school/ds-platform/issues/5006)): the organisation form of the admin has a third checkbox, «Скрыть из каталога партнёров», off by default. It is `catalogueHidden` in the create, update and detail contracts and `organisations.catalogue_hidden` in the database (additive migration `0109_5006_catalogue_hidden`, every existing organisation stays not hidden). The names of a hidden organisation on projects and events, and the partner count, do not change.

- [#5083](https://github.com/doctor-school/ds-platform/pull/5083) [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 032 EARS-34 ([#5009](https://github.com/doctor-school/ds-platform/issues/5009)): an item of the signed-in `GET /v1/events/:idOrSlug/partners` carries `slug`, the address of the organization's partner page, or `null` when it has none. Who is named, the order and the 401 of a guest are unchanged.

- [#5095](https://github.com/doctor-school/ds-platform/pull/5095) [`76a7d69`](https://github.com/doctor-school/ds-platform/commit/76a7d694820ba6764341711aab83215395ec4770) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 032 EARS-4/6/7/8 ([#3493](https://github.com/doctor-school/ds-platform/issues/3493)): an organization is published, and stays published through an edit, only with an active role (`409 PUBLISH_REQUIREMENTS_NOT_MET` on `roleIds`). `GET /v1/admin/organisations/{id}/lifecycle-impact`, `POST …/retire` and `POST …/restore` take it off publication behind the signed preview, which lists every public page, project, course, lesson, material and event that names it, and return it to a draft. `POST /v1/admin/organisation-roles/{id}/retire` is refused with `409 ORGANISATION_ROLE_IN_USE` while a draft or published organization holds the role; `…/restore` makes it active again. A material, a course and a lesson step that name an organization now claim its row, so none slips past a retire being confirmed; a course and a step that already name a retired one stay editable and keep it.

- [#5105](https://github.com/doctor-school/ds-platform/pull/5105) [`0414416`](https://github.com/doctor-school/ds-platform/commit/04144165b50d7087a936735b16ec392db8260092) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 032 EARS-9/10 ([#3495](https://github.com/doctor-school/ds-platform/issues/3495)): `GET /v1/admin/organisations` takes `roleId`. `GET /v1/admin/organisations/similar?title&websiteUrl&excludeId` names at most 10 retained organizations with the same title, case and outer spaces aside, or the same website host, a leading `www.` aside.

- [#4248](https://github.com/doctor-school/ds-platform/pull/4248) [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 admin queue API: `/v1/admin/applications*` — the «Заявки» list (newest first, kind and status filters, cursor paging), the detail with the applicant's current contact, status moves with their outcome under `If-Match`, internal notes and the erasure on request, each audited under the acting administrator.

- [#4235](https://github.com/doctor-school/ds-platform/pull/4235) [`2afbe91`](https://github.com/doctor-school/ds-platform/commit/2afbe9163a349ed897b2ff7071de6801f8528ad3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 queue core: the shared application queue — `POST /v1/me/applications/author` with consent, idempotency and bot protection; the daily expiry and erasure purge; the account-erasure step; the queue's PD columns masked in the audit ledger.

- [#4261](https://github.com/doctor-school/ds-platform/pull/4261) [`4cbb0a6`](https://github.com/doctor-school/ds-platform/commit/4cbb0a6fe354186f588a3a24830fa1da41e592b1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-1…5, 8, 9, 10: the Academy page «Заявка автора» at `/apply` — a guest gets the account gate «Войти / Регистрация» that returns to the open form after sign-in or registration; a signed-in expert sends topic, specialty, format, about and consent once per tap (a server failure keeps the input and retries with the same key), sees «Заявка отправлена», and on a later visit «Ваша предыдущая заявка в работе» from `GET /v1/me/applications?kind=author`.

- [#4247](https://github.com/doctor-school/ds-platform/pull/4247) [`a4ef875`](https://github.com/doctor-school/ds-platform/commit/a4ef875edfa5c30a77b4a4a65b47dbb1242212d4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 partnership kind: `POST /v1/public/applications/partnership` (guest, bot-protected, idempotent) stores the Academy home's partnership requests in the application queue; `applications:import-partnership` imports the interim form's stored records once, marked `imported` so no team notice goes out for them.

- [#4320](https://github.com/doctor-school/ds-platform/pull/4320) [`09a5a9b`](https://github.com/doctor-school/ds-platform/commit/09a5a9b4e82677e928345451a76115da096e61ae) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 034 investor requests in the admin «Заявки»: the «Вид» filter and its applied chip offer them as «Инвесторы» (each kind option now carries its `filterLabel` from the kinds table), while the rows and the detail keep the kind «Инвестор»; the other kinds keep their filter text.

- [#4317](https://github.com/doctor-school/ds-platform/pull/4317) [`1007607`](https://github.com/doctor-school/ds-platform/commit/100760758ea20b96c818a680730ad278372839bb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 034 investor kind: `POST /v1/public/applications/investor` (guest, bot-protected, idempotent) stores the Academy «Инвесторам» requests in the application queue with the consent `investor-request-personal-data` on the row, and sends the 033 team notice and «Заявка получена» receipt to the work email.

- [#4935](https://github.com/doctor-school/ds-platform/pull/4935) [`48cfb4f`](https://github.com/doctor-school/ds-platform/commit/48cfb4f9a16ceafb757770b56a164883fa9b14b7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-34 ([#4880](https://github.com/doctor-school/ds-platform/issues/4880)): staff can clear an attendance mark on a day the event no longer has. After an event is moved, the registrants list and the participant card show the marks that stand on its former days (`former: true`), and `PUT …/attendance/:day { present: false }` clears them; clearing the last standing mark withdraws the learning attendance facts. The participant card keeps a cleared former day in its history of marks. A mark still cannot be set on such a day (422 `CONGRESS_DAY_UNKNOWN`).

- [#4107](https://github.com/doctor-school/ds-platform/pull/4107) [`c092e97`](https://github.com/doctor-school/ds-platform/commit/c092e976573859a4f038cecba5e536d9c280805f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-32: «Публикации» of a feed source — list its posts, hide one from the Academy rail and return it.

- [#4113](https://github.com/doctor-school/ds-platform/pull/4113) [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-33, EARS-35: the public feed serves Telegram entries as `post` cards (text, preview signed at the read, video duration, the t.me permalink) among the own materials, from the stored entries alone — never calling Telegram.

- [#4228](https://github.com/doctor-school/ds-platform/pull/4228) [`337781d`](https://github.com/doctor-school/ds-platform/commit/337781deec3fa39a22bf0c7e56fbc273b65e3378) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 slice 3 (EARS-38…45, 47, 51): the VK connector — the Callback route, wall post and VK Видео mapping with dedup, the hourly wall reconcile with «Удалён в VK», the VK source check with the month's call count, and VK addresses on «Источники».

- [#5067](https://github.com/doctor-school/ds-platform/pull/5067) [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 050 EARS-19, EARS-20, 030 EARS-8 ([#4824](https://github.com/doctor-school/ds-platform/issues/4824)): `GET /v1/public/projects` answers on the list contract of 050 (`PUBLIC_PROJECT_LIST`): search by title and description, the facets `stage` and `output`, 12 projects by default and up to 1000, both totals and the options of the facets. `onHome=true` stays beside the contract as a fixed filter; any other parameter or value is `400`. The Academy home takes the number of running projects from the stage facet and three projects from the home selection, the application page takes one project; all of them show what they showed before.

- [#5062](https://github.com/doctor-school/ds-platform/pull/5062) [`94e86cd`](https://github.com/doctor-school/ds-platform/commit/94e86cd43a44d16a9941d5eb8ce084d2462873ca) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 052 EARS-1 to EARS-4, EARS-12 and EARS-13 ([#5025](https://github.com/doctor-school/ds-platform/issues/5025)): polls of a live event, prepared and run by staff. Migration 0112 adds `event_polls`, `event_poll_options`, `event_poll_votes` and `event_poll_vote_options`. New `/v1/admin/events/{id}/polls` endpoints for a platform admin and a broadcast director create, change, delete, open and close a poll; one poll is open at a time, and it closes by hand, at its deadline or with the broadcast. Copying an event copies its polls as drafts. The event card in the admin gains the «Опросы» tab with the drafts, the time left and the results, read again every 3 seconds while a poll is open. Polls are off until `ROOM_POLLS_ENABLED=true`: the tab is then absent and no poll can be opened.

- [#5112](https://github.com/doctor-school/ds-platform/pull/5112) [`ef1a51a`](https://github.com/doctor-school/ds-platform/commit/ef1a51a8dcccd58df558c4faa5306176ed50761b) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 052 EARS-9 and EARS-10 ([#5027](https://github.com/doctor-school/ds-platform/issues/5027)), server part: the results of a poll build up in the broadcast room. After votes come in, `poll-results` goes to the room channel without history, at most once a second per event and with the last vote always counted; the number of voters is in it only while the event shows its number of participants. The heartbeat answer carries `pollVersion`, which every opening and closing moves and a vote does not. The poll a viewer gets says what closed it (`closedBy`). Polls stay switched off in production.

- [#5162](https://github.com/doctor-school/ds-platform/pull/5162) [`ced3233`](https://github.com/doctor-school/ds-platform/commit/ced32333bb46d87eb82b5cb6b5a0f580072856af) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 052 EARS-14 ([#5028](https://github.com/doctor-school/ds-platform/issues/5028)): polls in the broadcast room are available in production. The setting `ROOM_POLLS_ENABLED` is gone and an environment that still has it is not affected. The staff list of the polls no longer has `enabled`, and the refusal `polls-disabled` no longer exists: the event card offers the «Опросы» tab for every platform event.

- [#5077](https://github.com/doctor-school/ds-platform/pull/5077) [`cc7b085`](https://github.com/doctor-school/ds-platform/commit/cc7b085c00146833a6f7a638bdbe525fd961f56d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 052 EARS-5, EARS-6, EARS-8 and EARS-13 ([#5026](https://github.com/doctor-school/ds-platform/issues/5026)), server part: the poll of a viewer in the broadcast room. `GET /v1/events/{idOrSlug}/poll` answers the open poll or the one closed last, the caller's own vote and, after a vote or the closing, the results in percent. `POST /v1/events/{idOrSlug}/polls/{pollId}/vote` stores one final vote per account; a vote counts when the whole request arrived before the deadline. Both have the room's gate and a per-account limit of 60 reads and 30 votes a minute. Every opening and closing sends a `poll-state` message to the room channel. The number of voters is withheld while the event hides its number of participants.

- [#3381](https://github.com/doctor-school/ds-platform/pull/3381) [`7c196df`](https://github.com/doctor-school/ds-platform/commit/7c196df34bf9d8b4299f1d6c8778f7e02eaae065) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1468](https://github.com/doctor-school/ds-platform/issues/1468): one runtime-env contract (`@ds/schemas/runtime-env`) lists the variables production's `api.env` must set. A production api boot (`NODE_ENV=production`) now refuses at env load, naming every missing contract variable (`DATABASE_URL`, `AUDIT_IDENTIFIER_PEPPER`, `LIFECYCLE_IMPACT_TOKEN_SECRET`; blank or `<placeholder>` counts as missing), instead of crash-looping later in DI construction; the prod release checks the same contract on the box before any state change.

- [#3678](https://github.com/doctor-school/ds-platform/pull/3678) [`ffcbc8b`](https://github.com/doctor-school/ds-platform/commit/ffcbc8b953769a71c4cce16d6540730125f1cc31) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The specialty feed (018 EARS-1, EARS-4, [#1496](https://github.com/doctor-school/ds-platform/issues/1496) / [#1499](https://github.com/doctor-school/ds-platform/issues/1499)): `GET /v1/storefront/feed/{specialty}` answers the `SpecialtyFeed` envelope (the specialty, the connected blocks in the F-018-1 order — release 1: events only — `order: "events-first"`, `viewer.loggedIn`; an unknown specialty is `SPECIALTY_FEED_NOT_FOUND`, 404) and `GET /v1/storefront/feed/{specialty}/events` the nearest three events of the specialty from 019's doctor events feed service. `@ds/events-storefront/feed` adds `SpecialtyEventsBlock`, which renders that read through the events feed's card list with the feed's own error copy, empty state and block retry. The doctor host serves `/feed/<specialty>` inside 017's shell: breadcrumbs, the specialty heading with «сменить специальность» re-opening the specialty catalog, then the nearest-events block with «Все события по специальности →» into the events feed for the specialty.

- [#2663](https://github.com/doctor-school/ds-platform/pull/2663) [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Мои события» on both storefronts ([#1972](https://github.com/doctor-school/ds-platform/issues/1972)): the page moves into `@ds/events-storefront` (`./my-events`, `MyEventsRoute`) with its row→card projection and copy, and both hosts mount it — the Academy at `/account/events` as before, the doctor storefront at its new `/account/events`, linked from the `/account` hub. Online and hybrid rows now show the viewer's time zone with an explicit label after hydration; offline rows stay МСК; the page-level «Часовой пояс · Москва · UTC+3» line is gone, each time carries its own zone. The guest door carry `withReturnTarget` moves into `@ds/schemas` (`@ds/auth-flow` uses it from there).

- [#2663](https://github.com/doctor-school/ds-platform/pull/2663) [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Мои события» on both hosts ([#1972](https://github.com/doctor-school/ds-platform/issues/1972)): every `MyEventItem` now carries `roomHref` — the calling host's room path for a registered row on a live event, otherwise `null` — and `participationFormat`, the event's attendance mode. `GET /v1/me/events` resolves the Academy room (`/webinars/<slug>/room`); the new `GET /v1/storefront/doctor/me/events` serves the same read for the doctor storefront (`/events/<slug>/room`), with the same `doctor_guest` posture.

- [#3053](https://github.com/doctor-school/ds-platform/pull/3053) [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The return-target guards keep the hybrid event page's active tab (020 LD-9 / EARS-5, [#2072](https://github.com/doctor-school/ds-platform/issues/2072)): `parseSameOriginReturnTarget` keeps a closed `mode=offline|online` next to the land-only marker (canonical order `mode=…&intent=land`; any other query is still dropped whole), the academy and doctor event-page shapes admit `?mode=offline|online` and rebuild it, and the land-only parser accepts the marker after a tab. A doctor who registers from the «Онлайн» tab lands back on it. New exports: `RETURN_TARGET_MODES`, `ReturnTargetMode`, `canonicalReturnTargetQuery`.

- [#2757](https://github.com/doctor-school/ds-platform/pull/2757) [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress roster sort (044 EARS-22, narrowed by EARS-37): `GET /v1/admin/events/:idOrSlug/roster` accepts `sort` (`fullName`, `specialty`, `city`, `phone`, `registeredAt`, `presence`) and `dir` (`asc`/`desc`), composable with `q`, the presence filter and the page. Text columns order under the Russian collation with empty cells last, the phone by its normalised digits, `presence` by the mark of `attendanceDay` (required with that key, 400 otherwise); without `sort` the order stays registration date ascending. `@ds/schemas` exports `CONGRESS_ROSTER_SORT_KEYS`, `CONGRESS_ROSTER_SORT_DEFAULT` and the sort key/direction schemas.

- [#2809](https://github.com/doctor-school/ds-platform/pull/2809) [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-23 — the congress roster route (`GET /v1/admin/events/:idOrSlug/roster`) takes server-side per-column filters, each composable with the search, the presence filter, the sort and the page: `name`, `workplace`, `email` (case-insensitive contains), `phone` (contains on digits against the normalised number, `8 …` finds `+7 …`), `city` and `region` (case-insensitive equality with the directory value), `specialtyId` (directory id), `mailStatus` (`sent` / `failed` / `none`) and `registeredFrom` / `registeredTo` (inclusive Moscow calendar days). `CongressRosterQuerySchema` declares them; the generated client carries them ([#2317](https://github.com/doctor-school/ds-platform/issues/2317)).

- [#2851](https://github.com/doctor-school/ds-platform/pull/2851) [`d343086`](https://github.com/doctor-school/ds-platform/commit/d34308684b0abd775bd38a6d79f8535a19d3ca53) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-31 — every congress roster row (`GET /v1/admin/events/:idOrSlug/roster`) carries the EARS-30 `possibleDuplicate` marker, and the route takes `possibleDuplicate=yes|no` (absent = any, anything else 400) as one more conjunct composing with the search, the column filters, the sort and the page. The marker is derived over the whole event's participants before any filter applies, so the row, the filter and the participant card never disagree; a staff account's registration never marks a participant ([#2456](https://github.com/doctor-school/ds-platform/issues/2456)). `CongressRosterQuerySchema` / `CongressRosterRowSchema` declare it; the generated client carries it ([#2328](https://github.com/doctor-school/ds-platform/issues/2328)).

- [#2719](https://github.com/doctor-school/ds-platform/pull/2719) [`8350915`](https://github.com/doctor-school/ds-platform/commit/835091584a7a9f2e44a3e5dbbc70bd27e7b17495) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 046 programme committee ([#2437](https://github.com/doctor-school/ds-platform/issues/2437)): the `congress-program-committee` role (TOTP, bound to one or more events by migration 0047), the event-scoped submission registry, card and status change with the committee letters and the three-working-day revision deadline, and the platform administrator's deadline extension (ADR-0001 A3).

- [#3043](https://github.com/doctor-school/ds-platform/pull/3043) [`3cbb163`](https://github.com/doctor-school/ds-platform/commit/3cbb16363e5cda884853b49278a30d373507c408) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress submissions deadline reminder (046 EARS-33, [#2439](https://github.com/doctor-school/ds-platform/issues/2439)): every 15 minutes the api sweeps open kinds whose intake closes within 72 hours and sends each account with unsent drafts of that kind one letter «Doctor.School — приём {вида} заканчивается {дата}» listing the drafts and the last day, with no link and the cabinet-entry paragraph — at most once per account, event, kind and closing instant (a conditional claim on `reminded_for_closes_at`, safe across parallel api instances); a moved closing instant re-arms it. The outcome is recorded on every listed draft (`last_letter_kind = 'reminder'`). `@ds/schemas` adds `CONGRESS_SUBMISSION_KIND_GENITIVE_PLURAL`.

- [#3048](https://github.com/doctor-school/ds-platform/pull/3048) [`6afe6e3`](https://github.com/doctor-school/ds-platform/commit/6afe6e336b15e8a0eaa9c502e72a17c9a1f09a99) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The congress confirmation email now takes «{место}» from the registered event
  itself ([#2517](https://github.com/doctor-school/ds-platform/issues/2517), 044 EARS-13 amendment). Every event gains an optional
  «Место проведения» field in the admin event form (`events.venue`, free text up
  to 300 characters, trimmed; an emptied field stores no venue), and an
  administrator's edit reaches the next email with no deployment. A congress
  sign-up (site form or desk) whose event has no venue is refused with the same
  generic refusal as before, before any account is created.

  Migration 0049 adds the column and sets the production congress event's venue.
  The `CONGRESS_SIGNUP_EVENT_VENUE` environment key is removed: the API no longer
  reads it, and the deploy needs no new key — the stale line may be deleted from
  the server env file after the release.

- [#3046](https://github.com/doctor-school/ds-platform/pull/3046) [`44902f9`](https://github.com/doctor-school/ds-platform/commit/44902f9e0b23af2eb8e3227ed78392f3afaa891d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff are participants, not statistics ([#2518](https://github.com/doctor-school/ds-platform/issues/2518)): a staff account's registration now appears in the congress roster (`GET /v1/admin/events/:idOrSlug/roster` — rows, total and the «возможный дубль» population), and the roster takes `hideStaff=true` to leave staff out of all three. The admin roster's «Все фильтры» panel carries the «Скрыть сотрудников» switch (off by default, kept in the address, shown as a chip). The storefront sign-up count, the room's online count and presence minutes still exclude staff. `RegistrationService.eventRoster` / `RegistrationRepository.findEventRoster` take a required `{ excludeStaff }`.

- [#2622](https://github.com/doctor-school/ds-platform/pull/2622) [`22c8d1e`](https://github.com/doctor-school/ds-platform/commit/22c8d1ef07a7ebf501389b75ae8b1309eb3e0de9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One event-time formatter (004 EARS-12 as amended): `formatEventTime` in `@ds/schemas` presents an online/hybrid event in the viewer's zone and an offline one in Moscow, with an explicit «МСК» / «GMT±N[:MM]» label and grouping keys of the shown time; `@ds/events-storefront` re-exports it and adds `useViewerZone()` (`./ui`); the design system adds the `min-w-zone-label` token. Every former Moscow-time copy (portal, admin, auth-flow, doctor feed, event page, mailer) now delegates to it pinned to Moscow — output unchanged.

- [#5248](https://github.com/doctor-school/ds-platform/pull/5248) [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 007 EARS-26, EARS-28, 004 EARS-12, 044 EARS-34 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547)): `events` stores `settlement_id`, `venue_city` and `venue_time_zone` (one additive migration, no back-fill). `CreateEvent`, `UpdateEvent` and `CopyEvent` take `startsAtLocal` for an in-person event, read by the clock of its city, and `startsAtMsk` (`startsAt` for a copy) for the other formats. A new in-person event needs a city. New read `GET /v1/admin/events/time-zones`, each zone with Russian search words; the settlement search answers the zones of each region. The day, the month and the order of the public reads, the admin list and the attendance days follow the time shown. The reschedule, cancellation and congress letters print the start with its zone label, and the reschedule letter names both cities when the city changed; the letter goes out only when the moment changes.

- [#2572](https://github.com/doctor-school/ds-platform/pull/2572) [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One email code (003 EARS-41/34/23): `/verify`, `/login/otp` and the new doctor-host `/v1/storefront/doctor/verify` accept one emailed code whatever the account state — an unverified address is verified by it and signed in (session cookie set), its pre-verification password replaced by the registration step's or invalidated on sign-in by code. A registration onto an existing address sends a link-free code mail instead of the account-exists notice; the ticked consents the account lacks are recorded only after the code is accepted, never overwriting a held one. `MAILER_PORTAL_BASE_URL` is retired — no mail carries a portal link.

- [#5137](https://github.com/doctor-school/ds-platform/pull/5137) [`8b3abd4`](https://github.com/doctor-school/ds-platform/commit/8b3abd4e224326a56958b0e8fb3a49f8465b1f3d) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#2612](https://github.com/doctor-school/ds-platform/issues/2612) (ADR-0016 design §2.17): an event of the audience `doctors` names its specialties by an ordered link to the closed Минздрав book, one of them primary, instead of typed text. Migration 0119 adds `event_specialties` and carries the texts of the events for doctors: by name or code, `Orthobiology` as «Травматология и ортопедия»; a text with no match stays in `events.specialties` and is reported by a WARNING with the event id. The doctor's feed, month grid and counts, «Идёт сейчас», the specialty feed and the split of the sign-ups take an event by this link or by its directions, so nothing visible before disappears. An event of the audience `experts` keeps its text labels, now «Для кого» in the form.

  `specialtyLinks` is new in `CreateEventRequestSchema`, `UpdateEventRequestSchema`, `LegacyBroadcastCreateBodySchema` and `EventAdminDetailSchema`. `specialties` of the public reads keeps its shape.

  **Breaking (`@ds/api`):** the admin event writes refuse a non-empty `specialties` on an event for `doctors` with a 400 on that field.

- [#2641](https://github.com/doctor-school/ds-platform/pull/2641) [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress sign-in hand-off (003 EARS-44, 044 EARS-39): an accepted `POST /v1/congress/sign-up` now answers `{status:"accepted", handoff}` — an opaque 32-byte random reference, the same shape for new, existing and repeat submissions; only its SHA-256 is kept in Redis for 24 h. The new public `POST /v1/auth/login/otp/handoff {ref}` (no captcha, EARS-13 limits, timing-equalized) sends the account's login code as a code request does and returns the address; a reference redeems at most three times, and a missing, malformed, unknown, expired or exhausted one gets the one `handoff_refused` answer with no mail.

- [#2656](https://github.com/doctor-school/ds-platform/pull/2656) [`4016b60`](https://github.com/doctor-school/ds-platform/commit/4016b60050758927b682d76baae9cddbfd2d9330) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Six-digit codes in every emailed/SMS code ([#2636](https://github.com/doctor-school/ds-platform/issues/2636)): the Zitadel generators converge to six digits, `VERIFY_CODE_PATTERN` is `^[0-9]{6}$` and the BFF refuses any other value before an IdP hop. Code cells (003 EARS-22/EARS-42, 021 EARS-11): `<OtpField charset="numeric">` takes the `design-source/auth.dc.html` code-cell attributes (`pattern="[0-9]*"`, `autocapitalize`/`autocorrect` off, no spellcheck) and keeps only the digits of every keystroke, paste and autofill — a letter never fills a cell; `<OtpFocusScreen>` and `<PasswordRecoveryCard>` take the numeric charset — the digit keypad and one-time-code autofill on every registration, sign-in and reset code step of both storefronts. `resolveVerificationCode` follows the six-digit `VERIFY_CODE_PATTERN`.

- [#2667](https://github.com/doctor-school/ds-platform/pull/2667) [`a8eed16`](https://github.com/doctor-school/ds-platform/commit/a8eed16a5c10884386df93c1af1fd650296ef2d9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The Congress «Войти в кабинет» sign-in link now works in a browser that is already signed in ([#2659](https://github.com/doctor-school/ds-platform/issues/2659)). Signed in as the link's own account, `/login` goes straight to the carried target with no code (the hand-off answers `already_signed_in`, sends nothing and counts no redemption); signed in as another account, the code goes to the link's account and the code sign-in revokes the prior session, so the browser ends with the link account's session only.

- [#2787](https://github.com/doctor-school/ds-platform/pull/2787) [`d2df276`](https://github.com/doctor-school/ds-platform/commit/d2df276fae7fa13cedbd6c3ba22a628908b7b1d0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A signed-in user can confirm a phone number from `/account` ([#2774](https://github.com/doctor-school/ds-platform/issues/2774)): `POST /v1/me/phone` sends a six-digit code by SMS through the IdP, `POST /v1/me/phone/confirm` makes the number the account's confirmed phone and emails a security notice. A phone signs in and resets only while it is confirmed, and `GET /v1/me/profile` suggests the phone from the latest congress registration (`suggestedPhone`). A number confirmed on another account gets the ordinary answer and no SMS, so the surface reveals no registered numbers.

- [#2863](https://github.com/doctor-school/ds-platform/pull/2863) [`8c46e5a`](https://github.com/doctor-school/ds-platform/commit/8c46e5a7a9c912d43e9dbe69c46810cbbc2f5a1b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Doctor events reads refuse an impossible day (`2026-02-31`) or a `day`/`from`/`to`/`month`/`year` outside the served years 1900–2999 at the boundary, answering 400 instead of a 500 from the horizon or month arithmetic ([#2831](https://github.com/doctor-school/ds-platform/issues/2831)). The events page URL keeps the day shape only (`DoctorEventsFeedDayShapeSchema`), so a refused day still reaches the read and the feed block alone reports the failure.

- [#2889](https://github.com/doctor-school/ds-platform/pull/2889) [`477fb14`](https://github.com/doctor-school/ds-platform/commit/477fb1436b9796becaf35b3f390576afc2e15bc0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor events feed falls back to every specialty when the doctor's default «Моя и смежные» — own specialty plus adjacent areas — has no events (019 LD-9, EARS-9, [#2871](https://github.com/doctor-school/ds-platform/issues/2871)); a doctor whose own specialty is empty but whose adjacent areas have events keeps «Моя и смежные». When the read names no specialty scope and the remembered specialty's directions and their adjacent ones carry no upcoming doctors-audience event, `GET /v1/storefront/doctor/events` (and the month reads) answer with `targeting.mode: "all"`; an explicit `specialty` in the request is honoured as before. The new `targeting.defaultScopeEmpty` describes the visitor, not the query: every read reports it, whatever scope the request names. `DoctorEventsFeedQuerySchema.specialty` and the month query's `specialty` are optional with no default, so an absent scope is distinguishable from an explicit «Моя и смежные». The shared facet panel shows «Все специальности» selected under the fall-back as this visitor's default: `EventsFilter` takes `defaultSpecialtyScope` and `countAppliedFacets` an `AppliedCountOptions`, so the default scope is counted in neither «Применено: N» nor «Фильтры (N)» and «Сбросить» appears only for a facet beyond it. For this visitor an explicit `specialty=all` is the default too (uncounted, left out of the URL), while «Моя и смежные» is a narrowing: counted with «Сбросить», written as `specialty=mine-and-adjacent` and kept across later facet changes, so the fall-back does not take it back. Removing the last picked specialty returns to the visitor's default scope (`EventsFilter` uses `defaultSpecialtyScope`), and `hasAppliedFacets` / the empty state treat only that default as no facet. In the no-match state, a picked specialty whose removal falls back to every specialty is passed over — no «Показать смежные специальности» — and the next applied facet is weakened (`WidenMatching` now answers a `WidenRead`).

- [#2921](https://github.com/doctor-school/ds-platform/pull/2921) [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff access (047 EARS-1…EARS-6, EARS-8, EARS-9 grant half): `GET /v1/admin/staff-access` lists every holder of a grantable staff role, one row per person, role and event, reading every page of the IdP grant search; `POST /v1/admin/staff-access/grants` (`platform_admin`, live revalidation, `stepUp`) finds or creates the account, adds the role to its existing IdP grant, writes the event binding and the `auth.role.granted` row, and returns a one-time temporary password for a new account or one without a password; an existing account whose email was never verified is refused with `409 STAFF_GRANT_EMAIL_UNVERIFIED` and nothing changed. An email that more than one IdP account holds is refused with `409 STAFF_GRANT_EMAIL_AMBIGUOUS` and nothing changed. Grants for one email are serialized under a per-email advisory lock. A stale second factor answers `STEP_UP_REQUIRED` with `stepUpUrl: "/mfa/challenge?mode=reverify"`; `POST /v1/admin/auth/mfa/reverify` refreshes the session's second factor in place and appends `auth.step_up.*` rows. `@ds/schemas` exports the staff-access and reverify contracts; `@ds/db` adds the event-grant list and insert helpers.

- [#3200](https://github.com/doctor-school/ds-platform/pull/3200) [`0212f80`](https://github.com/doctor-school/ds-platform/commit/0212f80678da2fb087688192404cf0c5447f1521) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The sign-in host's API (003 EARS-5/24/44/60/64/66–71, ADR-0015 §4, [#3170](https://github.com/doctor-school/ds-platform/issues/3170)):
  `/v1/sign-in-host/*` reads a Zitadel auth request, picks the storefront by
  `client_id`, runs the storefront's own sign-in, code, registration and reset
  steps under the same guards, and keeps one shared browser session per browser
  (`sign_in_host_records`, sealed at rest, 30-day lifetime, 7-day idle). Revoking
  every session of a person (reset, first verification) now also ends their
  sign-in-host records. Disabled (404) until the whole configuration block is set.

- [#3265](https://github.com/doctor-school/ds-platform/pull/3265) [`d8ab3cf`](https://github.com/doctor-school/ds-platform/commit/d8ab3cfd6532eec4e41db63a5953a4d114c50d82) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Войти», registration and password reset on both storefronts now run on the shared sign-in page, and the person comes back signed in on the page they started from. Signing out on a storefront also ends the shared sign-in, so the next «Войти» asks for the password again.

- [#3449](https://github.com/doctor-school/ds-platform/pull/3449) [`c8c05f2`](https://github.com/doctor-school/ds-platform/commit/c8c05f2845da1edaf3376eeda5a8c0fa103ad8b7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A doctor signed in on one storefront now opens pages on the other storefront already signed in, with no second «Войти» and no signed-out page shown first. Without a shared sign-in the page is the usual guest page.

- [#3482](https://github.com/doctor-school/ds-platform/pull/3482) [`ee5f0d5`](https://github.com/doctor-school/ds-platform/commit/ee5f0d5cc4b86a1e6dc45722ff88cc03cf690dd5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The colleagues' sign-up count is hidden by default on every event (007 EARS-12, 019 EARS-19, [#3479](https://github.com/doctor-school/ds-platform/issues/3479)). Migration `0053` sets `events.hide_sign_up_count` to `default true` and back-fills `true` on every existing event, so every public read (doctor feed and month read, 018 nearest-events block, Academy listing, 020 event page) serves `signUpCount: null` / `signUps: null` until an operator turns «Скрыть число записавшихся» off for that event. `CreateEventRequest.hideSignUpCount` now defaults to `true` when omitted; `UpdateEvent` is unchanged. `@ds/admin`: the event create form starts «Скрыть число записавшихся» ticked; the edit form keeps showing the event's own state.

- [#3543](https://github.com/doctor-school/ds-platform/pull/3543) [`fb38777`](https://github.com/doctor-school/ds-platform/commit/fb387779501473a8c19f1aaf19272b4b4bc3962e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Organisation registry (032, [#3492](https://github.com/doctor-school/ds-platform/issues/3492)): migration 0054 renames the partner registry to `organisations` / `project_organisations` with every id, slug, state and link kept, adds the organisation-role reference book (Инвестор, Клиническая площадка, Образовательный лицензиат) and gives every absorbed partner the investor role. The admin API moves to `/v1/admin/organisations` and gains a description, two public display rules and a role set; `/v1/admin/organisation-roles` lists, adds and renames roles. In the admin, «Партнёры» become «Организации» — a list with roles, status and update date, and a full-page form with a description, the roles as checkboxes and the two display rules — and the new «Роли организаций» section lists the roles with their holder counts, adds and renames them.

- [#3592](https://github.com/doctor-school/ds-platform/pull/3592) [`7ac7bd1`](https://github.com/doctor-school/ds-platform/commit/7ac7bd1567b47af7d321d87b94a68eb171e2598b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Organisation public display rules and count (032, [#3494](https://github.com/doctor-school/ds-platform/issues/3494)): every public read that projects an organisation — a project's partners, a partner's projects and the primary partner embedded in project summaries — now honours the two display rules. An organisation whose name may not be shown is left out entirely (its own partner page answers 404 like an unknown one, and a project it leads shows no primary partner); one whose logo may not be shown keeps its place with no logo. The new `GET /v1/public/organisations/count` returns `{ count }` of the published organisations of any role, hidden ones included, computed on every request.

- [#4025](https://github.com/doctor-school/ds-platform/pull/4025) [`7ce803d`](https://github.com/doctor-school/ds-platform/commit/7ce803d52e9f4dd7df9f71d19d0e912030205174) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Public project reads of the Academy (030 EARS-8, EARS-9, EARS-13, [#3505](https://github.com/doctor-school/ds-platform/issues/3505)). The api adds `GET /v1/public/projects` (catalog cards: running and soon first, then completed, each in the operator's order; the outputs line from the distinct kinds of the results; the investor projected by 032 EARS-5; no kind), `GET /v1/public/projects/scale` (`{ projects, partners, broadcasts, firstBroadcastYear }`, partners being the 032 EARS-12 count), `GET /v1/public/projects/{idOrSlug}` (hero fields, the curator's display name only, counts, since-year, organisations, `investorPlaceOpen`) and `…/results` (results in order); a draft, retired, non-public or unknown project answers `404` alike. New `@ds/schemas` contract `public-project.ts`; `PublicProjectSummary` gains the required `stage`. `scale` and `order` are reserved project slugs.

- [#3540](https://github.com/doctor-school/ds-platform/pull/3540) [`95f8ef7`](https://github.com/doctor-school/ds-platform/commit/95f8ef7a0c9d1a2be9e0d2f530b6c2ad3452e27e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-2 ([#3511](https://github.com/doctor-school/ds-platform/issues/3511)): the material body contract and its two consumers. `@ds/schemas` adds `materials/material-body.ts` — the allowlisted ProseMirror node/mark set, `materialBodySchema` (bounds: 60 000 text characters, 2 000 nodes, nesting depth 6, links ≤ 2048 characters and absolute `https:` / `http:` / `mailto:` only), `isAllowedMaterialLinkHref`, `emptyMaterialBody` and `bodyText`. `@ds/design-system` adds the `RichTextEditor` primitive (`./rich-text-editor`, TipTap trimmed to the allowlist) and the `RichTextContent` block (`./rich-text-content`, the shared renderer). Additive only — no existing export changes.

- [#3583](https://github.com/doctor-school/ds-platform/pull/3583) [`d67683f`](https://github.com/doctor-school/ds-platform/commit/d67683f69b9df535d13e9735e2931c1647d18e7f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 materials feed ([#3512](https://github.com/doctor-school/ds-platform/issues/3512)): the `materials` and `feed_entries` tables (migration `0056_materials_feed`, 010 audit triggers, `first_published_at` and the slug pinned once published), the material authoring contract (`CreateMaterialRequestSchema`, `UpdateMaterialRequestSchema`, `AdminMaterialListQuerySchema`, `MaterialAdminDetailSchema`, `MaterialAdminListSchema`, `materialPublishMissing`) and the «Материалы» admin API — `GET/POST /v1/admin/materials`, `GET/PATCH /v1/admin/materials/{id}`, `POST /v1/admin/materials/{id}/publish` and `/unpublish` — where a publish, an edit of a published material and an unpublish write or remove the material's feed entry in the same transaction. The material cover is the 012 media slot `materials.cover_ref`: multipart `cover` part on create / edit (normalized WebP under a server-generated key), `mediaAction: "clear"` on edit, the released object handed to `media_cleanup_jobs` (`media_entity_kind` gains `material`, migration `0057_media_entity_kind_material`), and the slot registered with the 012 media-slot registry so neither media sweep deletes a live cover.

- [#3601](https://github.com/doctor-school/ds-platform/pull/3601) [`b8e3b43`](https://github.com/doctor-school/ds-platform/commit/b8e3b4300efab5408ebccc70f9b6affdfe6e2eca) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 materials feed ([#3513](https://github.com/doctor-school/ds-platform/issues/3513)): the two anonymous reads — `GET /v1/public/feed?cursor=&limit=` (cards of the common `FeedCardSchema` union, newest first with ties by id, microsecond-exact keyset cursor, `limit` 1–24 default 12, `nextCursor` `null` at the end, read from `feed_entries` joined only to the column's expert and the partner organisation) and `GET /v1/public/materials/{slug}` (`PublicMaterialSchema`; the same `404` for draft, unknown and non-public). A column is shown only while its expert is published, its card source line built at the read by the new `expertShortName` («Фамилия И. О.»); `partner` follows the 032 organisation display predicate and never hides a material.

- [#3763](https://github.com/doctor-school/ds-platform/pull/3763) [`c0c5ca6`](https://github.com/doctor-school/ds-platform/commit/c0c5ca67601210283e4ca28d6619e881196ddcd5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3740](https://github.com/doctor-school/ds-platform/issues/3740) (049 EARS-3…EARS-5): «Доступы» belongs to the superadministrator. The three staff-access endpoints require `superadmin` (live revalidation, step-up unchanged); a platform administrator no longer sees the section and `/access` shows the refusal page. The grant form offers «Режиссёр трансляций» (`broadcast_director`, no event); `superadmin` is listed («Суперадминистратор») but refused `400` on grant and revoke. Each list row carries `revocable`, and «Отозвать» is drawn only on revocable rows; revoking `platform_admin` from a holder of `superadmin` is refused `409 STAFF_REVOKE_SUPERADMIN_HOLDER` with nothing changed.

- [#3821](https://github.com/doctor-school/ds-platform/pull/3821) [`1d044ef`](https://github.com/doctor-school/ds-platform/commit/1d044eff367955f42e720b8daede06456f7edafe) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The 025 attention-points ledger core (EARS-1, 4, 22, 27, 31, [#3807](https://github.com/doctor-school/ds-platform/issues/3807)): tables `points_accounts`, `points_posting_keys`, `points_rule_versions` and the monthly-partitioned, append-only `points_postings` (migration 0058); `PointsLedgerService` in `apps/api/src/points/` — the one account-resolution API and the one fact write entry point (per-account serialisation, database-enforced dedupe by event id or dedupe key, no overdraw of available Pul, `points-account-closed` for a frozen account) — and the fact/outcome contracts in `@ds/schemas`.

- [#3825](https://github.com/doctor-school/ds-platform/pull/3825) [`b4ef887`](https://github.com/doctor-school/ds-platform/commit/b4ef8870accda653433603550d8d4c1a3ccc91d8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The 025 rule book and accrual intake (EARS-3, 12, 25, [#3808](https://github.com/doctor-school/ds-platform/issues/3808)): versioned rule parameters with the PRD defaults seeded as version 1 (migration 0059, immutable versions), `RuleBookService.activeVersion`, `PointsFactIntake.accept` turning an accrual fact into one posting per non-zero denomination and publishing `PointsCredited` after commit, the ledger core's refusal of any Bre/Con debit that is not a reversal, and `POST /v1/admin/points/rules/:ruleId/versions` for publishing a new rule version.

- [#3885](https://github.com/doctor-school/ds-platform/pull/3885) [`83a6ac3`](https://github.com/doctor-school/ds-platform/commit/83a6ac363ff91b430a20dcff73b7032f74c22e80) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The attention-points spend slice (025 EARS-13, 14, 17, 18, 19, 21, 26, 35, 41, EARS-2 read side, [#3810](https://github.com/doctor-school/ds-platform/issues/3810)): migration 0061 adds the price list (`points_prices`, any item kind, mode open/advance/threshold, Pul price) and the `points_reserves` / `points_obligations` hold projections. The engine gains reserve / settle / release effects with per-obligation netting, the `concurrentOpen` reserve limit, real `item.*` predicates and a write-free `quote`. New endpoints: admin `PUT /v1/admin/points/prices/:itemRef` (refuses lesson / module / НМО-accredited items; advance refused like threshold until [#3811](https://github.com/doctor-school/ds-platform/issues/3811)) and doctor `GET /v1/me/points/gating/:itemRef` (a decision for every valid request: `open` / `reserve` / `short` / `blocked`). The 005 registration reports `registration.created` in its transaction (a refusal fails the sign-up closed with a 4xx naming the problem); the no-show sweep releases holds; attendance settles them. The public 044 congress intake stays out of the spend path: a priced event is refused with its generic refusal (044 EARS-41).

- [#3836](https://github.com/doctor-school/ds-platform/pull/3836) [`46d306f`](https://github.com/doctor-school/ds-platform/commit/46d306fe67fe63de6527ce6aed9eae7f6545c491) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The 025 consumer read (EARS-2, EARS-30, [#3813](https://github.com/doctor-school/ds-platform/issues/3813)): `GET /v1/me/points` returns the caller's `PointsAccount` — Pul available and reserved, Bre, Con and the open advance — folded over the ledger's postings at read time, with Pul as integers in unit `Pul`; a request naming another person is refused with 403.

- [#3895](https://github.com/doctor-school/ds-platform/pull/3895) [`84f9123`](https://github.com/doctor-school/ds-platform/commit/84f9123b525232a3e028e0acaf2979adeb078c79) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 025 EARS-43 ([#3840](https://github.com/doctor-school/ds-platform/issues/3840)): the audited starter-bonus run `POST /v1/admin/points/starter-bonus { registeredBefore, reason }` (`platform_admin` only). Every doctor registered before the instant whose identity is not deactivated and whose points account is not closed gets `person.starter-bonus-eligible` recorded once through `record` (event id `starter-bonus:<personId>`, `runId` attribute), so the seeded `accrual.starter-bonus` credits +20 Pul unless the doctor already has the registration grant (shared key `welcome`). Opening and closing `audit_ledger` records name the admin, reason, instant and counts; a re-run answers `duplicate`. New problem `points-starter-bonus-no-rule` (422) when no active rule triggers on the fact.

- [#3886](https://github.com/doctor-school/ds-platform/pull/3886) [`4e438b3`](https://github.com/doctor-school/ds-platform/commit/4e438b35bd1ab456f7e0a33dc16a139521ee2ce0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The attention-points admin read API (025 EARS-45, [#3841](https://github.com/doctor-school/ds-platform/issues/3841)), `platform_admin` only, `Cache-Control: no-store`: `GET /v1/admin/points/fact-types` answers the fact-type catalog with its attribute schemas and predicates; `GET /v1/admin/points/rules` every rule and setting id with its active version and its version history; `GET /v1/admin/points/facts?personId=&cursor=&limit=` one person's fact journal with the evaluation traces as stored, newest first, cursor-paginated (`limit` 1–100, default 50); a malformed journal query is refused with problem `points-facts-query-invalid` (400). `@ds/schemas` adds `PointsFactTypeCatalogSchema`, `PointsRuleBookSchema` and the fact-journal page/query schemas.

- [#3874](https://github.com/doctor-school/ds-platform/pull/3874) [`55054a8`](https://github.com/doctor-school/ds-platform/commit/55054a8ee23840025ee7bc75cd0bf5da0139df63) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor's attention-points posting history (025 EARS-46, [#3842](https://github.com/doctor-school/ds-platform/issues/3842)): `GET /v1/me/points/postings?cursor=&limit=` answers `PostingHistory` — every posting on the caller's own account, newest first by (`occurred_at`, `id`), with a signed amount (credit +, debit −), the fact type as `action`, the content ref, rule id and version and `reversesPostingId` on a reversal; no attribution field and no other person's identifier. Cursor-paginated (`limit` 1–100, default 50, `POINTS_POSTING_HISTORY_LIMIT`); an out-of-range query is refused with problem `points-history-query-invalid` (400). `@ds/schemas` adds `PointsPostingHistorySchema` and its item/query schemas.

- [#4063](https://github.com/doctor-school/ds-platform/pull/4063) [`9843583`](https://github.com/doctor-school/ds-platform/commit/98435837f4af21a6a4bd8432e85fef8e2284fc00) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3993](https://github.com/doctor-school/ds-platform/issues/3993): 048 slice 2 source list — `feed_sources` with the slice-2 `feed_entries` columns and CHECKs (migration `0062_feed_sources`); the source contract normalizing `https://t.me/<имя>`, `t.me/<имя>`, `@<имя>`, `<имя>` to the lowercase username; `GET/POST /v1/admin/feed-sources`, `PATCH /v1/admin/feed-sources/{id}` (with the `href` rewrite) and `POST …/{id}/disable|enable` (with the entry marks in one transaction); the public feed excludes hidden and switched-off entries. Admin: «Материалы» → «Источники» — the source list with «Добавить источник», «Изменить адрес», «Выключить» (with a confirmation) / «Включить», the address refused at its field.

- [#4292](https://github.com/doctor-school/ds-platform/pull/4292) [`b786f15`](https://github.com/doctor-school/ds-platform/commit/b786f1510cb9b47fb8c03593d0ce49b60da953b4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-48…EARS-50: the public feed serves VK wall posts as `post` cards (`source.platform: "vk"`) and VK Видео videos as the new `video` card (`FeedVideoCardSchema`), with the referenced VK preview, the `vk.com` permalink and removed / hidden / switched-off entries absent; `FeedCard` draws the VK post and the VK Видео variants — chips «VK» / «VK▶», «VK ↗» / «VK Видео ↗», play mark and duration, the image sent with no referrer and the no-image layout when a preview fails to load.

- [#4052](https://github.com/doctor-school/ds-platform/pull/4052) [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4011](https://github.com/doctor-school/ds-platform/issues/4011): the admin «Обучение» section — a course list, the course's modules and lessons (new module, new lesson), the lesson composition screen (video, download and test steps of the element-type catalog, reorder, remove, publish with the missing items named in words) and the course's rule preset choice, served by `@ds/learning/admin`; the per-type step inputs are one `@ds/schemas` table (`LEARNING_STEP_INPUTS`) read by the server catalog and the admin screens.

- [#4052](https://github.com/doctor-school/ds-platform/pull/4052) [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4011](https://github.com/doctor-school/ds-platform/issues/4011): the first course path (024) — backend. New package `@ds/learning` (pure model: catalogs, layered rules with the platform seed and three presets, the evaluator and the rule-sentence builder; `./server`: admin and doctor services). Migration `0065_learning_path` adds the school → course → module → lesson → step structure, rule layers and presets, append-only progress facts and test attempts. The API serves the public path and lesson reads, the doctor's step reads, progress facts and exit-test attempts, and the admin structure, publish gate, video source / download file, rules and presets; the first completed lesson records one 025 `lesson.completed` fact.

- [#4196](https://github.com/doctor-school/ds-platform/pull/4196) [`a130564`](https://github.com/doctor-school/ds-platform/commit/a1305649303530f120c97ab77f0589bce0b8ecad) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Rules of a once-published course take the new staff role «Редактор правил обучения» (`learning_rules_editor`, 024 EARS-30, [#4012](https://github.com/doctor-school/ds-platform/issues/4012)); a draft course's rules stay with its editors. A change on such a course is previewed (how many doctors' statuses would change), keeps earned progress by default or requires it again, and is recorded once with its recompute (EARS-31); the doctor's lesson and path node show the change's reason — «Условия урока изменились», what changed and what to do now — until the next completion (EARS-24). Unpublishing a course no longer frees its rules from the role: `learning_courses.first_published_at` is kept after an unpublish.

- [#4164](https://github.com/doctor-school/ds-platform/pull/4164) [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4017](https://github.com/doctor-school/ds-platform/issues/4017): the school and the course header data (023) — backend. Migration `0067_023_school_course_data` adds the school's description, «О школе» facts, «скоро» note, community link and mentoring / internship offers, and the course's description, academic hours, document, prerequisites, partner organisation and position in its school; the 024 admin creates accept them. New public read `GET /v1/learning/schools/{schoolSlug}` answers a published school with its courses in school order and, for a signed-in doctor, each course's state; the course path read carries the course data and the rules summary, and the lesson read the lesson's first step. The golden school is published with its data.

- [#4225](https://github.com/doctor-school/ds-platform/pull/4225) [`0387fbe`](https://github.com/doctor-school/ds-platform/commit/0387fbeb2e073e0eed2399531e046462ce0f6629) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-6/7: a school with no published course shows «Скоро» and «Школа готовится»; a doctor asks to hear when it opens («Вы в списке», «Не сообщать»), a guest through registration and back; each interested doctor gets one school-opened letter when its first course is published; the admin school read counts active interests.

- [#5124](https://github.com/doctor-school/ds-platform/pull/5124) [`0165568`](https://github.com/doctor-school/ds-platform/commit/01655687edcec8436f0bfe39907d9f592da49c7a) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 023 EARS-18 / EARS-19 / EARS-20 ([#4021](https://github.com/doctor-school/ds-platform/issues/4021)): graduate reviews. A doctor who has done a course of a school rates and reviews it in a form open on the school page, sees the review's state and may change it; staff publish or reject it in «Обучение → Отзывы выпускников», and may take a published one down; everyone reads the published reviews with the average, the author's specialty and city, never the name. New endpoints: `GET /v1/learning/schools/{slug}/reviews`, `GET /v1/me/learning/schools/{id}/reviews`, `PUT /v1/me/learning/courses/{id}/review`, `GET /v1/admin/learning/reviews`, `POST …/reviews/{id}/publish|reject`. New table `learning_reviews` (migration 0118).

  `@ds/design-system`: `StarRating` takes `invalid` and `describedBy`; `StarScore` shows a given rating; `Badge` has the `danger` variant; the body of `Alert` fills its width; `Textarea` over its limit reads invalid whatever the caller passes, and `countedText` names the text its budget counts.

- [#5180](https://github.com/doctor-school/ds-platform/pull/5180) [`d47dab4`](https://github.com/doctor-school/ds-platform/commit/d47dab4959aa16ccdb711e577707f24f933c7fe9) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 023 EARS-15 / EARS-16 / EARS-17 ([#4022](https://github.com/doctor-school/ds-platform/issues/4022)): the school page goes on beyond lessons. «Вебинары-разборы» shows the club events of the school's modules through the events feed block, whatever the doctor's specialty; a school without clubs shows no event of the general feed. «Наставничество и стажировка» shows the school's offers and lets a doctor who meets `school.mentoringEligibility` (`course-done` by default, `any-doctor`) send one request, confirmed on the page; «Сообщество школы» links to its community. The school editor sets who may ask and lists the requests with the doctor's current name and email. New endpoints: `POST /v1/me/learning/schools/{id}/mentoring-requests`, `GET /v1/admin/learning/schools/{id}/mentoring-requests`; `GET /v1/storefront/doctor/events` takes `clubs`; the school read adds `mentoring` and `clubEventIds`. New table `learning_mentoring_requests` (migration 0120).

  `@ds/events-storefront`: `EventsFeed` and its block retry take `clubs`.

  A rule change that touches only `school.mentoringEligibility` or `module.reward` is always saved as «keep» and its dialog asks nothing: neither decides completion, so it can no longer take a completed course away.

- [#5208](https://github.com/doctor-school/ds-platform/pull/5208) [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 020 EARS-17 ([#4310](https://github.com/doctor-school/ds-platform/issues/4310)): an item of the signed-in `GET /v1/events/:idOrSlug/partners` carries `logoUrl`, the short-lived signed address of the organisation's logo, or `null` without a logo or while its logo rule is off. Who is named, the order, `no-store` and the 401 of a guest are unchanged. The golden seed has an event with eight partners, which show every state of a tile.

- [#5135](https://github.com/doctor-school/ds-platform/pull/5135) [`f056564`](https://github.com/doctor-school/ds-platform/commit/f0565641447e7d51af8818b167d616e874420df6) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 020 EARS-30 / 004 EARS-12 ([#4560](https://github.com/doctor-school/ds-platform/issues/4560)): the page of a cancelled event states every time in one zone. The sentence of the notice and the start of the replacement event now follow the rule of the rest of the page: online and hybrid events in the viewer's zone with its label, offline events in МСК. The replacement follows its own format, which the public read now carries as `cancellation.replacement.format`.

- [#4614](https://github.com/doctor-school/ds-platform/pull/4614) [`423ea8e`](https://github.com/doctor-school/ds-platform/commit/423ea8ed3459fa6c8f1e2f47ba5b7f6850a2f4e2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.15 ([#4603](https://github.com/doctor-school/ds-platform/issues/4603)): the region and settlement reference book. New tables `regions` (`fias_id` unique, `title`) and `settlements` (`fias_id` unique, `title`, `kind`, `region_id`, `retired_at`; a generated `search_title` with a pg_trgm GIN index), migration 0087. `pnpm gar:load <dir>` loads them from an extracted GAR archive (two levels: region and settlement), idempotent by `fias_id`, and prints a run report of rows inserted / updated / retired — a settlement GAR no longer holds as active is stamped retired, never deleted, and only within the regions the archive holds. `GET /v1/public/settlements/search?q=…&limit=…` (public) returns settlements by word prefix and by similar spelling, each with its region; retired settlements are not offered.

- [#4788](https://github.com/doctor-school/ds-platform/pull/4788) [`18010a5`](https://github.com/doctor-school/ds-platform/commit/18010a5c55d7463f7bc71918f6bc4438d1cc7967) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.16 ([#4605](https://github.com/doctor-school/ds-platform/issues/4605)): the medical organisation reference book. New table `med_organisations` (`frmo_id` unique, `title`, `short_title`, `ogrn`, `inn`, `settlement_id`, `address`, `type`, `parent_id`, `retired_at`; generated search columns with pg_trgm GIN indexes) and `organisations.med_organisation_id`, migration 0096. `pnpm frmo:load <csv>` loads it from FRMO's CSV, idempotent by `frmo_id`, and prints a run report; an organisation closed in FRMO or gone from it is stamped retired, never deleted, and a partial or defective file changes nothing. `GET /v1/public/med-organisations/search?q=…&limit=…&settlementId=…&regionId=…` (public) returns organisations by word prefix of the short or full name and by similar spelling of the short one, each with its settlement and region; retired ones are not offered.

- [#4956](https://github.com/doctor-school/ds-platform/pull/4956) [`1414aa6`](https://github.com/doctor-school/ds-platform/commit/1414aa60bc31765a8ef3900653b65e8a3b2e4efb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-17 ([#4609](https://github.com/doctor-school/ds-platform/issues/4609)): an event's partners are organisations picked from «Организации», not typed text. Migration 0103 adds `event_organisations` (role, partnership level, note, one active primary per event), the `partnership_levels` reference book and `project_organisations.partnership_level_id`, and carries every name of `events.partner_ref` into a link: a published organisation with the same title is reused, otherwise one is created. New `/v1/admin/event-partners` endpoints and `GET /v1/admin/partnership-levels`; the event page in the admin gains the «Партнёры» tab in place of the free-text field, and copying an event carries its active partner links. The public event read fills `partners` from the links — one entry per organisation, the primary first — so a page that read «A, B» now reads «A · B».

- [#5106](https://github.com/doctor-school/ds-platform/pull/5106) [`07c580f`](https://github.com/doctor-school/ds-platform/commit/07c580ffb677467a9e9cc3954a13524f55ff0c81) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#4610](https://github.com/doctor-school/ds-platform/issues/4610) (ADR-0016 design §2.18): the database holds an event's programme (days, sections, talks, ordered moderators and speakers, each of them an expert), its programme files and the pictures of its photo report. The programme PDF of an event is a `files` row linked through `event_programme_files`; create, edit, copy and read use the link, and a replaced PDF is deleted by the retained cleanup job. The code no longer names `events.program_pdf_ref`; the column stays until a later migration drops it, and the triggers of this one keep it equal to the storage key of the event's first programme file. `@ds/schemas` gains the read contract `EventProgramme`. No API response changes.

- [#4972](https://github.com/doctor-school/ds-platform/pull/4972) [`1ecd8d7`](https://github.com/doctor-school/ds-platform/commit/1ecd8d742da488cb36a8ee9ae6375ec2b961bc81) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-31, EARS-32 ([#4613](https://github.com/doctor-school/ds-platform/issues/4613)): the application queue gains the kind `support` («Обращение в поддержку») for the support requests of the old platform. It has no intake, no notices and no consent, and the daily purge neither expires nor erases it; the erasure on request and the account erasure still apply. Migration 0108 widens the kind check, makes `consent_purpose` and `consent_version_tag` nullable and adds `applications_consent_check`, which keeps them mandatory for every other kind. In the admin detail contract `consent` is `null` for this kind, and the page shows no «Согласие» section then. No row is written yet: the import is a separate change.

- [#4758](https://github.com/doctor-school/ds-platform/pull/4758) [`a87b36f`](https://github.com/doctor-school/ds-platform/commit/a87b36f47dede4e9c7ebb2509d4a8a11a2e0c695) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-1, EARS-5, EARS-10, EARS-11, EARS-13 ([#4755](https://github.com/doctor-school/ds-platform/issues/4755)): a course can lead to no document. The document kind gains `none` («Без документа» in the admin course form; the default stays `certificate`; migration 0094 only adds the enum value). For such a course the course card, the course header, the rules summary, the path and its outline name no certificate, НМО or document; the path read answers `document: null`. Courses of the two existing kinds read and render as before.

- [#4833](https://github.com/doctor-school/ds-platform/pull/4833) [`35c640c`](https://github.com/doctor-school/ds-platform/commit/35c640c64547c9963608fa361514a5e15c1c1f35) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-26…EARS-30 ([#4816](https://github.com/doctor-school/ds-platform/issues/4816)): `POST /v1/public/applications/clinical-case`, the one-step form of the expert landing. One submission creates the Doctor.School account, or finds the one the email has, files a `clinical_case` application in the queue and answers with a sign-in hand-off. The admin «Заявки» gains the kind «Клинический случай». Expand migration 0099 widens two checks; the consent document `consent-author-application` has a new edition of 2026-12-15 that names the clinical case and the contacts typed in the form.

- [#4851](https://github.com/doctor-school/ds-platform/pull/4851) [`eaf07a6`](https://github.com/doctor-school/ds-platform/commit/eaf07a6fbb742a2bcf3a446da59a1ccab8d96942) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 050 EARS-19 ([#4821](https://github.com/doctor-school/ds-platform/issues/4821)): `createPublicListContract` is the one contract of a public list — its read (`q`, facets, `limit`), its answer (`{ data, total, listTotal, facets }`) and its URL state. `GET /v1/public/experts` answers on it: search by name, the facet `project`, 24 experts by default and up to 1000; the cursor is gone. A bad value in a list link, the events pages' links included, is dropped alone instead of voiding the whole link.

  050 EARS-1…18, EARS-21 ([#4821](https://github.com/doctor-school/ds-platform/issues/4821)): `@ds/listing` is the one list module of both sites: the bar with search and facets, the removable chips, the count line, «Показать ещё» and the list states, with the URL as the only state. The fields stand in `@ds/design-system/facet-fields`; the events filter is composed of the same fields and looks as before.

- [#5332](https://github.com/doctor-school/ds-platform/pull/5332) [`3c6335f`](https://github.com/doctor-school/ds-platform/commit/3c6335f0830d8ca0762028005697f765dd07fe06) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - The events pages of both sites run on the shared list module (050 EARS-10, EARS-23). The Academy page `/webinars` gets «Поиск по названию», which narrows the feed, the month, the month counts and «Идёт сейчас»; one wrong value in a link no longer changes the rest of it. The doctor reads ignore `city` until a read offers one, and a search no longer takes a kind out of the «Вид события» filter. On a desktop a result shorter than the filter panel stays in view beside it. The month grids stand under their toolbars at the distance of the canvas. `GET /v1/public/events`, `/month-counts` and `/live` take `q` and ignore a facet value that names no public record; the events reads answer `total` and the option names `value` / `label` beside the shipped fields, and refuse a search over 160 characters. `@ds/listing` gains `ListPanel`, `ListPanelSheet`, `HorizonMore` and `ListNavigationScope`. `@ds/design-system` no longer exports `EventsFilter` and its helpers: compose the fields of `./facet-fields` through `@ds/listing`.

- [#5010](https://github.com/doctor-school/ds-platform/pull/5010) [`ba703cf`](https://github.com/doctor-school/ds-platform/commit/ba703cfbd495ad3b732f43a68ca87fc796ad64f4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-17 / 004 EARS-1 ([#4985](https://github.com/doctor-school/ds-platform/issues/4985)): a guest never sees an event's partners. The public event reads of both storefronts answer `partners: []`; the names moved to the authenticated `GET /v1/events/:idOrSlug/partners` (role `doctor_guest`, which every doctor account carries; `no-store`, a guest is 401, a draft and an unknown event are one 404). The shared event page renders the partners plate from that read, so a guest gets no plate and a failed read costs only the plate.

- [#5215](https://github.com/doctor-school/ds-platform/pull/5215) [`95a69d9`](https://github.com/doctor-school/ds-platform/commit/95a69d9992029d0b1fbae6e41888d733d11372c0) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 014 EARS-20 ([#5213](https://github.com/doctor-school/ds-platform/issues/5213)): an editor sees the linked poster of a recording on the «Записи» tab and removes it with «Убрать постер». The admin read carries its signed address as `posterFileUrl`, and `PATCH /v1/admin/events/:id/recordings/:rid` takes `posterAction: "clear"`; an update without it keeps the linked file. `posterUrl` of the public read and the poster of the playback read take up to 2,048 characters, so a long signed address no longer drops the event card.

- [#5296](https://github.com/doctor-school/ds-platform/pull/5296) [`ca9a3e4`](https://github.com/doctor-school/ds-platform/commit/ca9a3e4a643428296f1e9dc5396f53e29881722f) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 006 EARS-25 and 007 EARS-32 ([#5236](https://github.com/doctor-school/ds-platform/issues/5236)), server part: `PUT /v1/admin/events/:id/stream` also works while the event is `live`; `ended`, `hidden`, `cancelled` and a `legacy` event stay refused. Every applied save raises the new `stream_config.version`. On a `live` event the room channel then gets `stream-changed` with the version alone, and the room read and the heartbeat answer carry `streamVersion`. A failed publication does not fail the save.

- [#2390](https://github.com/doctor-school/ds-platform/pull/2390) [`ed94b36`](https://github.com/doctor-school/ds-platform/commit/ed94b36260d4ef98d16a9d8f0f1e1bdbd33c8449) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A congress desk registrar is bound to one event (044 EARS-38, [#2384](https://github.com/doctor-school/ds-platform/issues/2384)). The new
  `event_role_grants` table (migration 0039, audited by the 010 trigger) binds a
  user's `event-registrar` role to exactly one event; the roster route
  `GET /v1/admin/events/:idOrSlug/roster` becomes an `auth_check: policy` row whose
  handler admits a registrar only for the bound event — another event, an unknown
  one, or a registrar with no binding row is refused with 403 — while the platform
  administrator is not limited. `GET /v1/admin/auth/session` now also returns
  `eventGrants` (role, event id, event slug) for the admin navigation. `@ds/db`
  exports `findEventGrant` / `listEventGrantsBySub`; until the grants screen
  ([#2378](https://github.com/doctor-school/ds-platform/issues/2378)) the tech lead inserts a binding by hand (runbook in
  `apps/api/src/registration/README.md`).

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

- [#2334](https://github.com/doctor-school/ds-platform/pull/2334) [`1853c46`](https://github.com/doctor-school/ds-platform/commit/1853c46b619aa78d69e4da96c6d5e1a7a02d517d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2296](https://github.com/doctor-school/ds-platform/issues/2296) — the 044 congress sign-up intake contract and the registration answers
  column.

  New `packages/schemas/src/congress/`: `CongressSignUpRequestSchema` (EARS-3) —
  surname, first name, contact phone, email, specialty, workplace, city, region
  and the personal-data consent required, patronymic optional. Specialty is a
  `specialties_minzdrav` uuid and nothing else: the reserved «Другое / не
  медицинский работник» option is an ordinary row of that table, so free text is
  structurally unrepresentable rather than merely refused. The consent is
  `z.literal(true)` — a precondition of the command, not a field that can arrive
  `false` — and its version is server-stamped, so the client sends no version at
  all. The captcha token rides the body optionally, mirroring
  `DoctorRegisterRequestSchema` and how `BotProtectionGuard` actually reads it
  (header first, body fallback, no-op while the provider is disabled).

  `normaliseContactPhone` (EARS-29) applies the same rule the client-side input
  mask already applies — digits only, a domestic-length leading `8` rewritten to
  the `7` country code, capped at the E.164 maximum — so the server and the form
  agree on what one phone number is. `CongressSignUpAnswersSchema` is the stored
  shape: the same answers with the phone kept twice, as typed and normalised, and
  neither the consent flag nor the captcha token. `toCongressSignUpAnswers` is its
  only assembler, so no call site can hand-build the column value.

  `registrations` gains a nullable `answers` jsonb column (EARS-5, migration
  `0037_registration_answers`). Nullable is the decision: `null` means a
  platform-origin registration — a signed-in doctor registering from the feed
  submits no answers, and the roster renders that row from the account's own
  profile instead.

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

- [#2474](https://github.com/doctor-school/ds-platform/pull/2474) [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress letters (046 EARS-14, EARS-15, [#2433](https://github.com/doctor-school/ds-platform/issues/2433)): a sent submission gets the
  receipt «Doctor.School — заявка получена» after commit, with the outcome
  recorded on the submission and a mail failure never touching the status; the
  044 confirmation letter (site form and desk) gains its one action «Подать
  материалы в кабинете». Both link to `{MAILER_DOCTOR_BASE_URL}/account/congress`
  — a new REQUIRED api key: the api refuses to boot without it, so an existing
  local dev-stand `~/.ds-platform/.env.local` needs the line
  `MAILER_DOCTOR_BASE_URL=http://localhost:3004` (see `infra/dev-stand/.env.example`). `@ds/schemas`
  exports `CONGRESS_SUBMISSION_KIND_LABELS`.

- [#2346](https://github.com/doctor-school/ds-platform/pull/2346) [`096f73f`](https://github.com/doctor-school/ds-platform/commit/096f73ff412db2ac636cd04cb624209e7613da93) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The congress intake now cleans up the name a participant types ([#2340](https://github.com/doctor-school/ds-platform/issues/2340), feature
  044 EARS-33). « иван » is stored as «Иван», «ПЕТРОВ» as «Петров»,
  «анна-мария» as «Анна-Мария» and «салтыков щедрин» as «Салтыков Щедрин»:
  surrounding whitespace removed, every internal run of spaces collapsed to one,
  and each name segment capitalised, where a segment ends at a space, a hyphen or
  an apostrophe. It applies to the surname, the first name and the patronymic and
  to nothing else — workplace, city and region keep the capitalisation the
  participant gave them, because institution and place names do not obey a
  two-rule pass. What an organiser reads off the roster and the printed attendance
  sheet, and the display name of the account the intake creates, are all the
  cleaned form.

  The rule lives in the intake contract (`normaliseNameAnswer` in `@ds/schemas`),
  not in an input mask on the congress site: the intake endpoint is public, so the
  site's JavaScript cannot be the guarantee, and a mask would fight the
  participant mid-word in the one field where that is least welcome. Only the
  cleaned value is kept — unlike the contact phone, which keeps the typed form
  beside its comparison key, there is nothing here to compare, and one spelling per
  name is the point. The transform is idempotent, which it has to be: the same
  declaration validates the stored answers column that validates the submission,
  so it runs again on every read of a row it already cleaned. Existing rows are
  left exactly as they are; no migration and no configuration change.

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

- [#2355](https://github.com/doctor-school/ds-platform/pull/2355) [`7bb7040`](https://github.com/doctor-school/ds-platform/commit/7bb7040046f9ee2f2f4f0b3c007918bc9d2cba84) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the roster HTTP route over the event read model (044 EARS-18, [#2311](https://github.com/doctor-school/ds-platform/issues/2311)): `GET /v1/admin/events/:idOrSlug/roster` answers a paged, instant-searchable page of the registrar's desk roster — ФИО, specialty name, место работы, город, область, телефон as typed, email, registration instant and the confirmation-letter outcome — authorized for `event-registrar` and `platform_admin` on its own controller. It is a second, widened read (`eventRosterPage`) beside the PII-free `eventRoster()` the room gate consumes, which is unchanged. Query state is the `AdminDataList` baseline (`q`, `page`, `pageSize`) only; sorting, per-column filters and the «возможный дубль» marker on this row are EARS-22/23/30/31.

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

- [#2474](https://github.com/doctor-school/ds-platform/pull/2474) [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The author's congress submissions API (046 EARS-5…13, 16, 17, [#2433](https://github.com/doctor-school/ds-platform/issues/2433)):
  `/v1/me/congress-submissions` lists the section for an event, creates an oral
  talk draft with author 1 from the 044 registration answers, autosaves it, sends
  it through one cascade (registration, kind window, field set, limit over every
  sent status, submission consent), takes it back to a draft or withdraws it to
  «Отозвана», resends a `needs_revision` talk before its revision deadline
  (`revision-closed` after it; a new receipt, never counted against the limit a
  second time), and deletes a draft by retiring the row. Migration 0043 adds
  `congress_submissions` with `revision_due_at`; migration 0044 adds a partial
  unique index keeping one `congress-submission-personal-data` consent row per
  account and version. The submission consent is the organising committee's own
  `@ds/legal-content` document `consent-congress-submissions` (one consent for
  every kind, abstracts publication included); its version is stamped from that
  file — edition plus sha256 of its text — independently of the 044
  `CONGRESS_SIGNUP_CONSENT_VERSION`, so a new edition asks every author again.
  Each submission carries
  `statusChangedAt`, the date its committee comment is shown with.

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

- [#2341](https://github.com/doctor-school/ds-platform/pull/2341) [`5912916`](https://github.com/doctor-school/ds-platform/commit/5912916deaab5efea847a94fada3f0ea232634b1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The event roster now carries the «возможный дубль» marker ([#2327](https://github.com/doctor-school/ds-platform/issues/2327), feature 044
  EARS-30): an entry is marked when another registration of the same event holds
  the same normalised contact phone — the comparison key the intake writes onto
  the registration answers. Two people submitting from one phone are still
  accepted exactly like anyone else, with the same generic success body and no
  hint that the number is already there: the intake is not an oracle, and sorting
  a genuine family out from a genuine duplicate is the registrar's judgement, not
  the server's.

  The marker is derived on every read of the roster rather than stored as a flag.
  A window count inside the roster query groups the event's registrations by that
  normalised phone; nothing is written, no migration is added and no sweep exists,
  so when the team removes one of the sharing registrations on request the
  survivor's marker clears by itself, with no write to the surviving row. Only the
  boolean leaves the query — the phone is neither selected nor returned — so the
  roster read model keeps its no-registrant-PII invariant. A registration created
  through the signed-in platform path carries no answers payload at all, and such
  rows are never marked, not even against each other.

  `@ds/schemas` gains the required `possibleDuplicate` field on the roster entry
  contract. The read model has no HTTP route yet, so no SDK surface changes; the
  registrar-facing indicator and its roster filter land next ([#2328](https://github.com/doctor-school/ds-platform/issues/2328), [#2329](https://github.com/doctor-school/ds-platform/issues/2329)).

### Patch Changes

- [#5230](https://github.com/doctor-school/ds-platform/pull/5230) [`5edb1b3`](https://github.com/doctor-school/ds-platform/commit/5edb1b37eed552944a93e87120d6ba88c7a45322) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 024 ([#4094](https://github.com/doctor-school/ds-platform/issues/4094), [#4479](https://github.com/doctor-school/ds-platform/issues/4479), [#4478](https://github.com/doctor-school/ds-platform/issues/4478), [#4314](https://github.com/doctor-school/ds-platform/issues/4314), [#4477](https://github.com/doctor-school/ds-platform/issues/4477), [#4954](https://github.com/doctor-school/ds-platform/issues/4954)): the course path is laid out by CSS, so a phone gets the phone path from the first paint and never scrolls sideways. The line under «Путь курса» follows the resolved rules as the course header does; the header says all lessons are open at once also WHILE the order alone frees them, and says nothing of the opening WHILE no one rule is true of every lesson. The document's node says what the course needs, the club's what it is. The rules editor offers no change of a setting on a scope that may not hold it. `counts` of an exit test in the path and step reads follows `test.exitRequired`.

- [#4924](https://github.com/doctor-school/ds-platform/pull/4924) [`af1d32a`](https://github.com/doctor-school/ds-platform/commit/af1d32a7653fb42c07a7952e092f83ccc293a401) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-34 ([#4921](https://github.com/doctor-school/ds-platform/issues/4921)): attendance is marked on the days of the event whose registrants list is open. The configured congress keeps the days of `CONGRESS_SIGNUP_EVENT_DAYS`; any other event has its own Moscow calendar days, from its start to its last instant, and does not read the congress configuration. The list, the presence filter, the participant card and the mark use the same days; a day the event does not have is refused with 422 `CONGRESS_DAY_UNKNOWN`.

- [#2727](https://github.com/doctor-school/ds-platform/pull/2727) [`5922a37`](https://github.com/doctor-school/ds-platform/commit/5922a373daa5fd617f2b3076cf7ea9be97f4c32b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Events storefront wave 2 ([#2028](https://github.com/doctor-school/ds-platform/issues/2028)), the read contract of the month view and the facet panel on both hosts. The Academy reads take the 014 facets Проект, Эксперт, Тема as the repeatable slug lists `project`, `expert`, `topic` of the one listing codec (`ACADEMY_EVENT_FACETS_QUERY_CODEC`, `parseAcademyEventFacets`): `GET /v1/public/events?timeframe=…`, `?month=YYYY-MM` and `/month-counts?year=YYYY` narrow alike — values of one facet OR together, the facets AND together; a malformed slug is a 400, a slug nothing carries reads empty, and a facet on the bare legacy read is a 400. A horizon listing page carries the additive `facets { project, expert, topic }` options block (`{ slug, title, count }`, each counted under the other facets; zero-yield options stay listed at 0). The doctor storefront gains `GET /v1/storefront/doctor/events/month-counts?year=YYYY` with the month read's facets and posture, answering the Academy `MonthlyEventCount[12]`. The doctor month read `GET /v1/storefront/doctor/events/month` now covers the whole month — past days count their ended events — and carries `entries`, the month's events in the Academy `MonthBroadcastEntry` shape (the month grid's pills). The doctor feed `GET /v1/storefront/doctor/events` carries the additive `facets { city, kind }` options block in the same `{ slug, title, count }` item shape (counted under the other doctor facets over the tense's reach; a city option's `slug` is the city value). Every `MonthBroadcastEntry` (the Academy `?month=` read and the doctor month `entries`) gains `participationFormat`, so a month pill states its time in the viewer's zone like the feed card (offline in МСК). Both feed reads carry the api's «сегодня» as `today` (`YYYY-MM-DD`, МСК, the doctor month read's field): the doctor feed at the top level, the Academy horizon page inside `horizon` — the events page takes its one today from the read it renders with.

- [#2952](https://github.com/doctor-school/ds-platform/pull/2952) [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A signed-in visitor opening their own congress sign-in link is now redirected by the server straight to the account, with no login page shown. The api gains a read-only `POST /v1/auth/login/otp/handoff/own` check (session required; never redeems the link or sends a code).

- [#3620](https://github.com/doctor-school/ds-platform/pull/3620) [`b35d573`](https://github.com/doctor-school/ds-platform/commit/b35d573a0e9e15c315cf9f8e0c641c5917f9a29f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3565](https://github.com/doctor-school/ds-platform/issues/3565): the five legacy routes that minted a storefront session with no link to a shared (Zitadel) session are retired — `POST /v1/auth/login`, `/v1/auth/login/otp`, `/v1/auth/password/reset/complete`, `/v1/auth/verify` and `/v1/storefront/doctor/verify` now answer 404, and the unlinked `SessionService.establish` path is gone. Every credential check runs on the sign-in host, and a storefront session is minted only by the storefront callback (003 EARS-8 amended, EARS-69), so every session takes part in the one sign-out. The SDK drops the retired operations.

- [#3908](https://github.com/doctor-school/ds-platform/pull/3908) [`93def2c`](https://github.com/doctor-school/ds-platform/commit/93def2ccacfc1543efac5bfa68d4f173110f2754) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The attention-points event advance (025 EARS-15, 16, 20 and the advance parts of EARS-13 and 18, [#3811](https://github.com/doctor-school/ds-platform/issues/3811)). A sign-up on an advance-mode priced event with too little Pul now reserves the available Pul and covers exactly the shortfall from the system advance account (`reserve:advance`), opening a per-registration obligation — while the person's open obligations stay within `setting.advance.cap`; beyond the cap the item refuses `points-threshold-short` like a threshold one. Every later Pul credit first nets the beneficiary's open obligations in the same ledger fact (`obligation-settle:<obligationId>`, oldest first) and publishes `AdvanceSettled` after COMMIT. A release reverses the hold's advance and its own obligation's netting and annuls the obligation; other obligations keep their remaining amounts. `GET /v1/me/points/gating/:itemRef` answers `reserve-with-advance` (`reservedFromBalance` + `coveredByAdvance`), and `GET /v1/me/points` reads `advance` from the obligation projection. No migration, no contract change (doc comments only in `@ds/schemas` / `@ds/db`).

- [#4258](https://github.com/doctor-school/ds-platform/pull/4258) [`e029ee1`](https://github.com/doctor-school/ds-platform/commit/e029ee1295f9d27be72f4c4982d037b80e9f7e16) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-10: a video step completes at the media's own end. The step reports the media length and «ended» its provider's player sends (youtube `infoDelivery` duration / playerState 0, rutube `player:durationChange` / `player:playComplete`, vk event `duration` / `ended`); the server watches the step to that length — never longer than the typed length, never under half of it — while every position stays clamped by the server clock. cdnvideo reports nothing and keeps the typed length.

- [#4783](https://github.com/doctor-school/ds-platform/pull/4783) [`5989849`](https://github.com/doctor-school/ds-platform/commit/59898495b4092111a9f2b19f66b506fde7e154ce) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 018 EARS-7 ([#4778](https://github.com/doctor-school/ds-platform/issues/4778)): «Зачем это мне» on the specialty feed carries three items — a new specialty, an international placement, mentorship with an expert. The «Документ по итогам курса» item is gone, since a course may lead to no document ([#4755](https://github.com/doctor-school/ds-platform/issues/4755)). `FEED_VALUE_ITEM_COUNT` is 3, and the items fill the desktop row in three equal columns.

- [#4792](https://github.com/doctor-school/ds-platform/pull/4792) [`fa9238d`](https://github.com/doctor-school/ds-platform/commit/fa9238df95f2a1917f49a3f88645c44a765374e2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4790](https://github.com/doctor-school/ds-platform/issues/4790) (ADR-0016 design §2.15, §2.16): the public settlement and medical organisation searches have a limit. One address gets 3000 requests per 15 minutes over both reads, and at most 4 searches hold a database connection at once (always fewer than the pool, when it has more than one): 40 more wait without a connection, and beyond that the answer is `429` with `Retry-After`. A NUL character in the settlement query is `400`, not a database error.

- [#5183](https://github.com/doctor-school/ds-platform/pull/5183) [`3c48092`](https://github.com/doctor-school/ds-platform/commit/3c48092b9728e1bc5e1ef18c27d1f76c1ee50a4f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The room chat now makes its first reconnection attempt after 100–200 ms. The API uses the updated Redis and feature flag clients and encodes images with the new `webp-2` profile.

  An upload retried with an idempotency key bound to the previous profile returns 409 `IDEMPOTENCY_KEY_REUSED`. Requests without a file keep their original fingerprint and can replay across the upgrade. Existing images remain unchanged.

- [#2356](https://github.com/doctor-school/ds-platform/pull/2356) [`e26551d`](https://github.com/doctor-school/ds-platform/commit/e26551d777b683079f7dbed7f68e9ab8475a4508) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fence the `event-registrar` role to its allow-set (044 EARS-19, [#2312](https://github.com/doctor-school/ds-platform/issues/2312)): the role joins the `role → mfa_required` policy and the admin second-factor entry routes, so a registrar reaches the admin origin on the `platform_admin` TOTP flow and may hold a session — sign in, enrol/answer the factor, read back its own roles through the new `GET /v1/admin/auth/session`, sign out. Reach is unchanged everywhere else: every other real route, including every create, update and delete, omits the role and `AuthzGuard` refuses it. The generated matrix carries no denial-set column, so that half is proven by a sweep over the real registered route set.

- [#4806](https://github.com/doctor-school/ds-platform/pull/4806) [`0f0ad57`](https://github.com/doctor-school/ds-platform/commit/0f0ad57d1e3223ab7124ff38b1363be43eb579d2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - On the doctor storefront the header «Войти / Регистрация» brings the visitor back
  to the course, step or school page they were on ([#4801](https://github.com/doctor-school/ds-platform/issues/4801)), after a sign-in and after
  «Создать аккаунт». Only the page's path is carried, so no interest in a school is
  recorded. Event pages, home, feeds, the room and the Academy behave as before.

- [#2493](https://github.com/doctor-school/ds-platform/pull/2493) [`972ccca`](https://github.com/doctor-school/ds-platform/commit/972ccca5d12e9bbe83f2be7c0c4ca90aa9401e9e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The header «Войти / Регистрация» brings the visitor back to the event page and
  never registers them ([#2487](https://github.com/doctor-school/ds-platform/issues/2487)): on both storefronts, on an event page the guest
  link carries that page as a land-only return — the page plus the fixed
  `?intent=land` marker, one shape in `@ds/schemas`
  (`formatLandOnlyReturnTarget` / `parseLandOnlyReturnTarget`). The doors carry it
  end-to-end (the same-origin guard keeps exactly this marker, so the parking
  cookie keeps it too) and the shared completion lands on the page without
  `RegisterForEvent`. The event page's own registration button is unchanged. Home,
  feeds and the auth doors keep the bare route.

## 6.0.0

### Major Changes

- [#1705](https://github.com/doctor-school/ds-platform/pull/1705) [`654f3ba`](https://github.com/doctor-school/ds-platform/commit/654f3baaf2dd8772de1820e2199baa982d539102) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007/014 — optimistic concurrency on admin event writes: `events.version` + `ETag` / `If-Match`

  The six admin state-changing commands (`publish`, `open`, `close`, `archive`, `mark-ended`, bare `transition`) now REQUIRE an `If-Match` validator. A request without one is refused `428 PRECONDITION_REQUIRED`; an unparseable or stale validator is refused `412 PRECONDITION_FAILED`. Every admin event read/write that returns a detail (`create`, `detail`, `PATCH`, `PUT :id/stream`, all six transitions) emits `ETag: W/"<version>"`, and the detail body carries `version`.

  Bump rationale (`repo-conventions.md` → Bump letter, "unsure → major"): `@ds/api` **major** — an existing successful call becomes a `428` for any client that does not send the header, and `412` is a new consumer-visible refusal on endpoints that previously had neither; that is a changed request contract, not an additive one. `@ds/schemas` **major** — `EventAdminDetailSchema` gains a required `version` field, so any producer of that shape must now supply it. `@ds/db` **minor** — `events.version integer not null default 1` is purely additive (migration `0031_events_version`), no existing column changed. `@ds/admin` **minor** — the lifecycle action bar now sends the rendered version as the validator, and the event detail surface follows the re-read a refusal triggers: the refusal alert clears itself once the state it describes has been replaced, and the edit + stream forms re-project from each refetched detail while keeping fields the operator has edited. Behaviour of the operator surface is unchanged when nobody else is editing.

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

- [#1891](https://github.com/doctor-school/ds-platform/pull/1891) [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-24 — the free-text speaker contract is withdrawn from the SSOT.
  `speakers` is removed from the event create/update bodies and from every event
  read DTO, `LegacyBroadcastCreateBodySchema.speakers` is gone (the recordings
  seam), the public speaker union keeps its `source` discriminator but narrows to
  its single `expert` arm, and `legacySpeakerId` is off the `event_experts` link
  schemas.

  BREAKING: `LEGACY_SPEAKER_CONFLICT` is removed from the published error-code
  union. A client still sending `speakers` on an event create/update has the key
  STRIPPED (those bodies strip unknown keys) — the line-up it meant to set is
  silently not set; on the `.strict()` legacy-broadcast create body the same key
  is a hard 400.

### Minor Changes

- [#1739](https://github.com/doctor-school/ds-platform/pull/1739) [`98d9509`](https://github.com/doctor-school/ds-platform/commit/98d9509a65216edfd8d6c99a9074b82d011e4cd9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-3 — the day-grouped, specialty-targeted doctor events feed.

  Additive across the chain and breaking nowhere. `@ds/schemas` gains the
  `doctor-events-feed` contract plus the ONE query codec both hosts decode with;
  `@ds/api` serves `GET /v1/storefront/doctor/events` and `@ds/api-client`
  regenerates against it; `@ds/design-system`'s `EventList` widens with the
  optional `tenseControl` / `paginationMode: "none"` / `footer` props a host
  reading a single tense over a bounded horizon needs (every existing caller
  keeps its current behaviour); `@ds/doctor` gains the `/events` route.

- [#1942](https://github.com/doctor-school/ds-platform/pull/1942) [`f93d81c`](https://github.com/doctor-school/ds-platform/commit/f93d81c444ebf021f0562c18e8b76b3dc4354bd2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-6 — the «Идёт сейчас» block above the doctor events feed, server-resolved and self-clearing

  A running эфир no longer hides below the feed horizon: `GET /v1/storefront/doctor/events/live` answers the one targeted live event (earliest `startsAt` when several run at once) or `null`, and the doctor storefront renders the strip above the feed. Liveness and entry policy stay where they already live — 006's lifecycle state through `RoomService`, registration through `ParticipationService` — so a registered doctor's action opens the room and everyone else's opens the event page; the client never derives liveness from a start time. The strip itself is a shared block, `@ds/design-system/blocks` `LiveEventStrip`, built from the canvas, and it clears itself on a bounded 30-second refresh (`DOCTOR_EVENTS_LIVE_REFRESH_SECONDS`) rather than on a reload, while a failed poll keeps the last known strip.

- [#1876](https://github.com/doctor-school/ds-platform/pull/1876) [`e926d75`](https://github.com/doctor-school/ds-platform/commit/e926d75c9c71037687fc25de37e41539a3ba3d6d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 §6.1 / 006 EARS-2 ([#1722](https://github.com/doctor-school/ds-platform/issues/1722) slice 3) — the doctor storefront mounts the shared live room at `/events/:slug/room`.

  The room is the same `@ds/room` unit the Academy runs, not a second implementation: this host adds only its session forward, its own upstream base, its own route table (all three refusal branches stay on doctor.school — this host has no login route) and its own RU copy. The route lives in a new `(room)` group so it renders outside the 017 storefront chrome.

  The api's doctor route table now resolves `roomPath`, so a registered doctor on a live event gets `enter-room` with a real target on doctor.school instead of the `href: null` it carried while the route did not exist.

  020 EARS-7 is now delivered whole: the participation CTA carries `presenceCount` — the live count of colleagues already in the room — on `enter-room` and `null` on every other action, read from the SAME distinct-doctor aggregate and the SAME config-derived freshness window the 006 room grant uses. The shared `EventSignupCard` renders it as one plain-RU line («В эфире уже N коллег», correct plural forms), so both storefronts gain it at once.

  The doctor room header now carries the EARS-15 initials avatar (initials from the doctor's real saved display name only), and the room's `register` refusal carries `?from=room` like the Academy's.

  The design system gains the header chip both storefronts wear, so neither host declares it: a new `header` variant on the `Avatar` primitive (the canvas white-on-navy chip — white square, navy ink in both themes, offset `shadow-header-chip` cast, static because the doctor chip is not a link) and a new `@ds/design-system/header-chip` entry point exporting `HEADER_CHIP_SURFACE` (the one surface constant both compose) plus `HEADER_CHIP_BASE` (that surface with the neo-brutalist press chain, for interactive chips). The Academy's profile chip and its shell «Войти» chip now IMPORT `HEADER_CHIP_BASE` instead of declaring it, so the two rooms cannot drift.

  The CTA's `presenceCount` now counts COLLEAGUES: the requesting doctor's own live presence is excluded, because the line reads «В эфире уже N коллег». The 006 in-room header count is unchanged — there the number is the room population and correctly includes the viewer.

- [#1890](https://github.com/doctor-school/ds-platform/pull/1890) [`8c54c06`](https://github.com/doctor-school/ds-platform/commit/8c54c06f7f4ce452eb2665d4680d1ce80fe87ad1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(019 EARS-12): the doctor feed's guest read path and its registration hand-off

  The registration return-target guard becomes an explicit WHITELIST of declared
  shapes (021 LD-3): 005's `/webinars/<slug>` is unchanged, and a second shape —
  `/events?<feed query>&resume=<slug>` — lets a guest who chose «Участвовать» on a
  feed card come back to the feed exactly as they left it, on that card. Every
  accepted value is RECONSTRUCTED from the one feed codec's entries, so an
  undeclared parameter can never ride the return target.

  The doctor event card payload now carries its own `slug` beside `href`, and the
  doctor storefront projects a card CTA per viewer: a guest is handed off to
  `/register` with the minted return target, a doctor goes to the event page.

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

- [#1940](https://github.com/doctor-school/ds-platform/pull/1940) [`e6f4eba`](https://github.com/doctor-school/ds-platform/commit/e6f4eba29b04faac067a62ad4ce9b7fcdb09cb32) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-4 — карточка записи на событие читает НМО и стоимость в Pul из модели
  события, а не из зашитой копии. Публичное чтение события (`EventPageView`)
  получило обязательные поля `nmo` и `pulCost`; оба приходят из одного помощника
  `eventEconomyFacts` в API, который уже питает карточку ленты врача (019), — так
  карточка и страница, которую врач открывает из неё, не могут разойтись. Строка
  условий теперь идёт в порядке канваса: Участие · Формат · Длительность · НМО.
  При нулевой стоимости участие по-прежнему читается как «Бесплатно для врача» с
  акцентом успеха; ненулевая — как «250 Pul», нейтрально и никогда в рублях.
  Строка НМО и чип «НМО» в шапке появляются, только если событие начисляет баллы:
  `nmo: false` не рисует ни «нет», ни заглушку.

- [#1936](https://github.com/doctor-school/ds-platform/pull/1936) [`57ef112`](https://github.com/doctor-school/ds-platform/commit/57ef11212e6cab3c3dde3029775688ff9cc74ed4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-10 (layer 1): the same-origin return-target whitelist gains the doctor-storefront event page `/events/<slug>` as a third declared shape, and the doctor storefront gains `POST /v1/storefront/doctor/confirm` — the 003 verification hop plus the LD-8 landing (return to the point of interest, the nearest honest destination with a stated reason when it went stale, the events feed when there is no target at all).

- [#2033](https://github.com/doctor-school/ds-platform/pull/2033) [`d04e10a`](https://github.com/doctor-school/ds-platform/commit/d04e10a0c24dce99c573cc33862e8ef8bc64e823) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-6 ([#1542](https://github.com/doctor-school/ds-platform/issues/1542)) / EARS-7 ([#1543](https://github.com/doctor-school/ds-platform/issues/1543)): the doctor registration command now records consents on its own terms. `packages/schemas` declares the closed list of purposes the 021 surface renders (`DOCTOR_REGISTER_CONSENT_PURPOSES` + `isDoctorRegisterConsentPurpose`) and the command's `consent` items are refused at the I/O boundary when they name anything else — 003's `ConsentAcceptanceSchema` stays open, because it serves every surface. `doctor-register.service.ts` gains `MARKETING_COMMUNICATIONS_VERSION` and stamps the server's wording version on the marketing row exactly as it already did for the partner-data row, so a recorded consent can only ever claim wording this surface actually rendered; an undeclared purpose is dropped there too, as the domain half of the same rule.

  Net effect on the doctor: withholding the marketing opt-in costs nothing and leaves no row at all, granting it writes exactly one dated, versioned row, and a purpose no screen ever displayed can no longer reach the append-only `consent_records` table. No rendered change on either storefront.

- [#1927](https://github.com/doctor-school/ds-platform/pull/1927) [`71f382c`](https://github.com/doctor-school/ds-platform/commit/71f382ce9b17e97ad947da94773143c378f9179e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-22: the admin «Записи» tab lists recordings through the shared instant list — server-backed search, status and kind facets, removable chips, one «Сбросить всё» and a server pager. The recordings admin collection read gains the 012 list query (`page`/`pageSize`/`q`/`status`/`kind`/`includeRetired`, retired rows excluded by default) and returns an unfiltered `slots` projection beside the filtered page, so a filter can never empty the operator's two named slots. `AdminDataList` gains two optional props (`headingLevel`, `includeRetiredLabel`), both defaulted to today's behaviour.

- [#1982](https://github.com/doctor-school/ds-platform/pull/1982) [`0e0f1cf`](https://github.com/doctor-school/ds-platform/commit/0e0f1cf895748b9185ab44e5055044ba36a37a57) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-11 — the doctor registration fields declare their rules once. `@ds/schemas` gains `DOCTOR_REGISTER_FIELD_SPECS` (a `FieldSpec` per `email` / `password` / `promoCode` / `code`, each carrying its rule, mask, hint and error slot) plus the `PROMO_CODE_MAX_LENGTH`, `VERIFY_CODE_LENGTH` and `VERIFY_CODE_PATTERN` constants. `apps/doctor` derives its react-hook-form rules, its RU messages and its confirmation-code resolver from that single source, so no bound is a literal in the registration screen any more. The confirmation code is typed for the real code: alphanumeric, fixed length, accepted case-insensitively on the client because the 003 engine normalizes server-side.

- [#1807](https://github.com/doctor-school/ds-platform/pull/1807) [`5a8e03f`](https://github.com/doctor-school/ds-platform/commit/5a8e03f0746ffcc3b8fb7260d906785f4b7b9a0e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-1 — one shared event-page core: `EventPageView` (the 004 public projection widened in place with `format` and `seatsLeft`) is now read by both storefronts, the doctor host through the new `GET /v1/storefront/doctor/events/:idOrSlug` that delegates to the same service. Participation is a single server-resolved policy — `ParticipationCta` (`register` · `registered` · `enter-room` · `switch-to-online` · `sold-out` · `unavailable`) — served as a per-viewer sibling read on each host, so neither storefront branches on lifecycle, registration, format or seats of its own.

- [#1740](https://github.com/doctor-school/ds-platform/pull/1740) [`cdd7b52`](https://github.com/doctor-school/ds-platform/commit/cdd7b52c9c64d27c976c08f4060b64f0c54830bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-4 — the mandatory medical-worker declaration.

  Adds the `RegisterDoctor` command contract (`DoctorRegisterRequestSchema`) with
  `medicalWorkerDeclaration: z.literal(true)`, the `medical-worker-declaration`
  consent purpose and the stable refusal code, plus the generated client types for
  `POST /v1/storefront/doctor/register`.

- [#1850](https://github.com/doctor-school/ds-platform/pull/1850) [`dad13c3`](https://github.com/doctor-school/ds-platform/commit/dad13c3628625ef2ac5b67bcb4cc144b299ebb71) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-2 slice 1 — the registration-free decision set. The public event read
  now carries `links: AroundEvent` (school / speaker pages / community), resolved
  per host by one shared resolver from a route table each storefront owns; a
  destination that does not exist has no key at all, so the page renders plain
  text rather than a dead link. The «Программа» section now always renders — the
  PDF download when one is attached, and otherwise an honest lifecycle-specific
  statement instead of an omitted block. «О чём событие», «Программа» and the hero
  kicker move out of the two host routes into shared `@ds/design-system` blocks.

- [#1928](https://github.com/doctor-school/ds-platform/pull/1928) [`836cad8`](https://github.com/doctor-school/ds-platform/commit/836cad87fd5691ddfbcea3614cf1c3df4ca6b321) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-5 — the two-tier consent block on the doctor registration door.

  Adds the `partner-data-sharing` access-condition purpose to
  `REQUIRED_DOCTOR_REGISTER_CONSENT_PURPOSES` (so the `RegisterDoctor` command now
  refuses a payload that omits it), its own stable refusal code
  `partner_data_sharing_required` beside the declaration's, the
  `PARTNER_DATA_COMPOSITION` / `PARTNER_DATA_EXCLUDED` source of the doctor-facing
  statement with the `formatPartnerDataStatement` builder that renders it, the
  optional `marketing-communications` purpose, and the `ConsentTier` /
  `ConsentItem` read-model schemas the registration screen renders from.

- [#1711](https://github.com/doctor-school/ds-platform/pull/1711) [`c734f7b`](https://github.com/doctor-school/ds-platform/commit/c734f7b8df04c6514550da38894ffd681f702f86) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-2 — widen the shared `WebinarCard` to the full doctor-feed vocabulary, built strictly to the approved canvas (`design-source/doctor-events.dc.html`). The format/kind reads from the time-plate kicker («Вебинар», «Разбор», «Doctor Club», «Подкаст», «Конгресс»), and the card's ONE chip row carries the venue with the offline city, НМО, the cost in Pul (a zero cost renders «бесплатно для врача», never a rouble string), the sign-up count in every card state, and the remaining seats — zero seats re-wording that chip to «мест не осталось». A congress date span rides the time-plate sub-label. The format is pure catalog copy, so the primitive holds no format union and takes no dependency on the read contract; `@ds/schemas` gains `DoctorEventFormatSchema` / `DoctorEventCardSchema` as the SoT of that vocabulary and of the card payload. All additive — existing 004/006/014 callers are unchanged.

- [#1758](https://github.com/doctor-school/ds-platform/pull/1758) [`68ba282`](https://github.com/doctor-school/ds-platform/commit/68ba2821bfede1afd2d10cef8e62974450e2c889) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-8 ([#1523](https://github.com/doctor-school/ds-platform/issues/1523)): extract the portable event-listing query codec to `packages/schemas/src/events/event-listing-query.schema.ts`. The wire grammar (repeatable-parameter and boolean spelling, drop-unknown, deterministic key order) and the encode/decode round-trip now live in one shared unit; `doctor-events-feed.schema.ts` mounts it with the doctor vocabulary and defaults, and `apps/doctor/lib/events-feed.ts` keeps only the one-line `URLSearchParams` host adapter. `showMoreHref` now widens the horizon THROUGH the codec, so the «показать ещё» link is emitted in field-table order even when the incoming URL carried no `from`/`to` (it previously appended the horizon keys last). No rendered pixel changes — the same URLs decode and re-encode identically.

## 5.0.0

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

### Minor Changes

- [#1685](https://github.com/doctor-school/ds-platform/pull/1685) [`ea28861`](https://github.com/doctor-school/ds-platform/commit/ea2886168662925eb58ad522633e4a9f2bca40da) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Platform-wide post-login return-to-origin (014 EARS-6): a visitor who authenticates from a login-gated page is landed back on the page they were trying to consume — through registration, email verification and sign-in alike — and the target is consumed exactly once. Hostile targets (absolute, protocol-relative and backslash-escaped hosts) are dropped to the surface default landing rather than followed.

## 4.0.0

### Major Changes

- [#1622](https://github.com/doctor-school/ds-platform/pull/1622) [`e1b771f`](https://github.com/doctor-school/ds-platform/commit/e1b771fdeddc55990c67a5f903aba280d7d174b4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1606](https://github.com/doctor-school/ds-platform/issues/1606): converge Expert authoring with an optional unique User link and replace
  the stored free-form Expert name with required family/given names plus optional
  patronymic. Expert display names and slugs are now server-derived, and mutation
  input no longer accepts a slug. Project, Partner, Expert and Direction slugs are
  stable system-owned identities with retained-row-safe collision suffixes and
  kind fallbacks when authored text has no transliterable base.

- [#1594](https://github.com/doctor-school/ds-platform/pull/1594) [`2883a90`](https://github.com/doctor-school/ds-platform/commit/2883a90d978fe1aa51edcb409ef9984fabdc585e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-8: one canonical merged speaker projection for every public surface.

  **Breaking.** `PublicEventPage.speakers` is no longer a flat `{name, credentials}` array. It is now `PublicEventSpeakerList` — an array of the `PublicEventPageSpeaker` discriminated union on `source`: a legacy arm (`{source: "legacy", name, credentials}`) and an expert arm (`{source: "expert", expertId, expertSlug, name, credentials, photoUrl, role}`, `photoUrl` present-and-nullable, signed at read time). Any consumer that read a speaker entry as the flat shape must narrow on `source`; both arms still carry `name` and `credentials`, so a consumer that only reads those two fields needs no change.

  Adds `GET /v1/public/events/:idOrSlug/speakers`, the standalone public read of that same ordered list (404 `RESOURCE_NOT_FOUND` for an unknown or unpublished event key).

  Every public speaker surface — the event page, the upcoming-broadcast cards and the new endpoint — now resolves through the single `SpeakerProjectionService`, ordered position → source rank (expert before legacy) → stable id, with a draft/retired/removed linked expert falling back to the legacy row it matched. The duplicate assembly blocks in `EventsService` are gone.

- [#1575](https://github.com/doctor-school/ds-platform/pull/1575) [`9ee8b78`](https://github.com/doctor-school/ds-platform/commit/9ee8b78b7b3c575a5cf8ae425517040baaaf8cae) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1483](https://github.com/doctor-school/ds-platform/issues/1483) (ADR-0016 §2.8/§5): the taxonomy contract renames its curated book and
  gains the two direction relations.

  BREAKING — renamed exports: every `Topic*` schema and type is now `Direction*`
  (the entity is a direction, and the SSOT must say what the domain says). Consumers
  import the new names; nothing is aliased, because a compatibility alias would let
  the old vocabulary survive a rename whose whole point is that it does not.

  New contracts: `DirectionSpecialty*` (the link to one entry of the closed
  Минздрав nomenclature) and `DirectionAdjacency*` (a DIRECTED edge with an open
  `kind` label and an integer `weight` between 1 and 100). Both list schemas are
  `.strict()`, so an unknown query key is refused rather than silently ignored.

### Minor Changes

- [#1598](https://github.com/doctor-school/ds-platform/pull/1598) [`3833f11`](https://github.com/doctor-school/ds-platform/commit/3833f1177f9fc93d47cdc75469582069a0eb9a4b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Curated event↔topic relationships (012 EARS-11). An event is filed under topics the catalogue already holds — the new «Темы» tab on the event detail links, retires and restores them through the §3.1 preview→confirm gate, with no inline topic creation and no delete. The admin surface is served by `/v1/admin/event-topics` (list filtered by either endpoint, create, transition-specific lifecycle-impact/retire/restore) and the public reads by `/v1/public/events/:idOrSlug/topics` and `/v1/public/topics/:idOrSlug/events`. The event's own `specialties[]` free-text axis is left untouched by every one of these paths.

- [#1636](https://github.com/doctor-school/ds-platform/pull/1636) [`3a13d7c`](https://github.com/doctor-school/ds-platform/commit/3a13d7cca9ec57062a8c102ef811471a7eb86651) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1610](https://github.com/doctor-school/ds-platform/issues/1610): author all five taxonomy relationships from either endpoint with one retained command, bounded server search, and the canonical in-dropdown Combobox.

- [#1625](https://github.com/doctor-school/ds-platform/pull/1625) [`89e24a2`](https://github.com/doctor-school/ds-platform/commit/89e24a2b49f59887977271210b7ea5b333e339ad) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the shared, controlled `EventList` and the Academy `/webinars` upcoming/past tabs. The public event feed now exposes an opaque cursor page with tab counts; ended events are newest-first and carry the canonical batch-resolved recording state. Academy keeps URL state for tabs, facets, cursor/page and week/month view while preserving its registered-event overlay.

- [#1577](https://github.com/doctor-school/ds-platform/pull/1577) [`2d76e79`](https://github.com/doctor-school/ds-platform/commit/2d76e794ab7ef5d6ea937f2755d9819ef833042e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-6: a doctor's chosen specialty is remembered, and the platform keeps
  remembering it across sign-in.

  `@ds/db` gains the `(doctor, specialty, role)` link row (LD-1) with restrictive
  foreign keys, one primary specialty per doctor enforced by a partial unique
  index, the retained-row lifecycle columns, and an audit trigger — the choice is
  personal data with a recorded history, not a preference blob.

  `@ds/api` gains ONE command with two routes, because the ACTOR decides where the
  choice belongs and the actor is resolved from the request, never submitted:
  `POST /v1/public/specialty-choice` writes a guest's answer into the anonymous
  session, and `PUT /v1/me/specialty` writes a signed-in doctor's into the profile
  link row. Both are idempotent, both reject a reference that is not a member of
  the closed book, and «Другое» is a member like any other (LD-5). No client can
  name a subject, so no client can write another doctor's specialty.

  On the first authenticated read the sign-in cascade runs (LD-2): an anonymous
  choice is ADOPTED into an empty profile and DISCARDED when the profile already
  carries one — the profile always wins, with no prompt, no merge and no
  cross-device carry. `@ds/schemas` carries the shared `SpecialtyChoice` contract,
  where «resolved: nothing chosen» is a distinct answer from an unresolved read.

- [#1597](https://github.com/doctor-school/ds-platform/pull/1597) [`16dfd8b`](https://github.com/doctor-school/ds-platform/commit/16dfd8bb0388caff1a91032ee44d6c3ade0528ad) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-18 — `MarkEventEnded`: a `platform_admin` can move a published event straight to `ended` when the эфир happened off the platform, without opening a room. New `POST /v1/admin/events/:id/mark-ended` (Idempotency-Key required; refuses with `EVENT_NOT_PAST` when the scheduled end is still ahead and `INVALID_TRANSITION` from any other origin or once a room was ever opened), the `published → ended` edge in the `LIFECYCLE_TRANSITIONS` SSOT, and the admin action «Отметить завершённым (трансляция прошла вне платформы)» — offered only when the server's `validTransitions` carries the edge. The lifecycle action table is now keyed on the `(origin, target)` pair, so `live → ended` keeps firing `close` while `published → ended` fires the new command.

- [#1592](https://github.com/doctor-school/ds-platform/pull/1592) [`f9b61ce`](https://github.com/doctor-school/ds-platform/commit/f9b61ce678f906c31abcba507f3eff8e639e2c54) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-3 — one canonical edited-over-raw recording projection. `@ds/schemas`
  gains the source-free `RecordingProjectionSchema` (`state: montage | raw-only | preparing`,
  `primaryKind`, `secondaryKind`, `posterUrl`, `expectedBy`) plus `RecordingStateSchema`;
  `@ds/api` gains `RecordingsProjectionService`, exported by `RecordingsModule` as the
  single place the display rule lives. The primary/secondary choice is derived on every
  read from the published, non-retired rows alone — no ordering column is stored, so
  publishing the montage later promotes it with no operator edit — and the batch form
  resolves a whole listing page in one statement.

- [#1599](https://github.com/doctor-school/ds-platform/pull/1599) [`ba859b3`](https://github.com/doctor-school/ds-platform/commit/ba859b3d90fe7a9436dd677f92045ccbd79e8dbb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Project↔expert and project↔partner relationships (012 EARS-9 / EARS-10). A project now carries its people and its sponsors as first-class curated links: experts are listed with a `curator | member` role under an at-most-one-active-curator invariant (a published project is never committed with zero or two curators), and the curator seat is handed over by the atomic, version-checked `POST /v1/admin/projects/:id/replace-curator` rather than by a second create. Partners carry `isPrimary` as an ordinary row attribute — a second active primary is refused with 409 `RELATIONSHIP_CONFLICT` and zero mutation — and `PublicProjectSummary.primaryPartner` is now populated on every public route that emits it, through one shared builder instead of a copy per vertical. Admin surfaces: `/v1/admin/project-experts` and `/v1/admin/project-partners` (list filtered by either endpoint, create, patch, retire, restore); public reads: `/v1/public/projects/:idOrSlug/{experts,partners}`, `/v1/public/experts/:idOrSlug/projects`, `/v1/public/partners/:idOrSlug/projects`. Two new admin panels are embedded bidirectionally on the project, expert and partner detail pages.

- [#1617](https://github.com/doctor-school/ds-platform/pull/1617) [`b1533e3`](https://github.com/doctor-school/ds-platform/commit/b1533e318780e09c96689bb7de54283bf09c0e69) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-8: storefront targeting now resolves from the chosen closed-book
  specialty through active managed specialty-to-direction links and directed
  adjacency edges.

  `@ds/schemas` gains the shared `TargetingSet` contract. Own and adjacent
  directions carry explicit roles, adjacent rows retain their authored kind and
  weight, and «Другое» is represented as an explicit general, non-targeted
  selection with Russian explanatory copy rather than an empty targeted result.

  `@ds/api` exports the read-through `TargetingService` for subsequent storefront
  blocks. It excludes retired rows, reverse-only edges and inferred relations,
  orders by authored weight with a stable tie-break, and de-duplicates a direction
  reached from multiple own directions without ever re-labelling an own direction
  as adjacent.

## 3.4.0

### Minor Changes

- [#1572](https://github.com/doctor-school/ds-platform/pull/1572) [`efb730f`](https://github.com/doctor-school/ds-platform/commit/efb730f3fce255c9cbd9eee0de7cfd4ac4791d13) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-2 (LD-3): the doctor storefront serves its four home-hero scale
  counters — doctors, specialties, lessons and events per year — from ONE computed
  public read, `GET /v1/public/statistics`, carrying a required `computedAt`.

  `@ds/schemas` gains the `ScaleStatistics` contract. Each counter is optional and
  an ABSENT key means the counter has no available source, so `0` on the wire is
  always a measured zero and a missing source is never rendered as one. The
  specialties counter binds to `SpecialtyBook.total`, so no surface carries a count
  literal. `lessons` has no source on the platform yet and is therefore omitted
  from every response rather than stubbed.

  Figures are computed off the request path behind a bounded staleness window; no
  counter is operator-typed and the read counts no rows.

- [#1574](https://github.com/doctor-school/ds-platform/pull/1574) [`d2237c2`](https://github.com/doctor-school/ds-platform/commit/d2237c2f75e308574a7e6f1b01f8b3c1fa265a5c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-5: the closed Минздрав specialty book gains its search read,
  `GET /v1/public/specialties/search?q=…` — a public, cacheable, read-only route
  over the WHOLE book, «Другое» included.

  The matching rule lives in `@ds/schemas` as one shared, DB-free predicate
  (`normalizeSpecialtyQuery` + `specialtyNameMatchesQuery`): NFC-normalized,
  lowercased, ё folded to е in BOTH directions, whitespace collapsed, and matched
  as a substring ANYWHERE in the official name — not a prefix. One rule serves the
  api and the storefront, so the two can never disagree about what «кардио» finds.

  The response is strict `{ query, entries, total }` where `total` is the size of
  the MATCH set; `SpecialtyBook.total` remains the single source of the catalog's
  «Показать весь список — N», so the two totals stay distinct by contract. A query
  matching nothing returns an empty entry list, not an error; an over-long query is
  rejected with 400 as RFC-7807 problem+json. The storefront's scoped exception
  filter now passes a deliberate client-error refusal through with its own status
  instead of collapsing it into an opaque 500, so a malformed query on a public
  route is answered as the client error it is and no longer mints an ERROR-level
  log line. Only `@Get` is declared — there is no write path.

## 3.3.0

### Minor Changes

- [#1570](https://github.com/doctor-school/ds-platform/pull/1570) [`f1a6062`](https://github.com/doctor-school/ds-platform/commit/f1a606231c5c3c5ead47465023db479fb4d3b416) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-3 — the platform gains the closed Минздрав specialty reference book. A new `specialties_minzdrav` table is populated by a provenance-stamped seed from Приказ Минздрава России от 14.05.2026 № 435н (Раздел I, in force from 01.09.2026) plus the single «Другое» catch-all, and served by two public reads: `GET /v1/public/specialties` (the whole book with its own `total` — no count literal exists anywhere) and `GET /v1/public/specialties/frequent` (the ordered frequent subset the search-first catalog renders). `@ds/schemas` gains the `SpecialtyRef` / `SpecialtyBook` / `FrequentSpecialties` contracts, the `SPECIALTY_NOT_IN_BOOK` error code and the reusable `isSpecialtyBookMember` predicate; the book has no write path, and any specialty reference outside it is refused fail-closed with RFC 7807.

## 3.2.0

### Minor Changes

- [#1422](https://github.com/doctor-school/ds-platform/pull/1422) [`f81468d`](https://github.com/doctor-school/ds-platform/commit/f81468d52165898f8c7b1f0de553917f4d0ed18b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-4 — descriptive partner authoring vertical ([#1286](https://github.com/doctor-school/ds-platform/issues/1286))

  Additive across four packages, no breaking change to an existing export; the
  slice consumes the W1a ([#1283](https://github.com/doctor-school/ds-platform/issues/1283)) taxonomy foundation and the [#1284](https://github.com/doctor-school/ds-platform/issues/1284) expert
  precedent byte-for-byte rather than forking either.

  - `@ds/db`: the `partners` entity — slug grammar CHECK, canonical-UUID
    exclusion, the `partners_website_url_https` CHECK that admits only `https://`
    addresses, the set-once `first_published_at` trigger, the `partners_audit`
    mirror and a `pg_trgm` GIN index over `title`/`slug` for operator search.
  - `@ds/schemas`: partner DTOs (create/update/list/detail) — a title, an optional
    https-only website address and the permanent public identity, with `.strict()`
    refusing the bio/description fields a partner does not have. The website
    validator is a single exported pattern, the exact twin of the DB CHECK, so one
    rule governs both edges.
  - `@ds/api`: `GET/POST /v1/admin/partners` and `GET/PATCH /v1/admin/partners/:id`
    — multipart `logo` through the shared still-image normalizer, fenced
    idempotency, ETag/If-Match concurrency, RFC 7807 problems and audit writes.
  - `@ds/admin`: the `partners` resource — list on the shared taxonomy list shell,
    tabbed create/detail with «Основное», the generated-slug preview that is
    editable until the first publication, and the logo dropzone with upload /
    replace / clear. Unlike an expert, a partner has no initials fallback: an
    empty logo slot stays empty, because a partner's mark is the brand's, not a
    derivation of its name.

- [#1427](https://github.com/doctor-school/ds-platform/pull/1427) [`2226016`](https://github.com/doctor-school/ds-platform/commit/222601672d17079eb06914a34dd894b6993dc4c3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-7 — explicit expert-to-legacy-speaker matching ([#1289](https://github.com/doctor-school/ds-platform/issues/1289))

  Additive across four packages, no breaking change to an existing export; the
  slice binds the taxonomy `experts` entity to the legacy `event_speakers` rows an
  event already carries, so an event's line-up stops being two disconnected lists.

  - `@ds/db`: the `event_experts` link table with the `relationship_status`
    (`active|retired`) enum, the composite FK that keeps a matched legacy speaker
    inside its own event, the eligibility-blind partial unique index that reserves
    one `(event_id, position)` slot per active link, and the `event_experts_audit`
    mirror. Rider: nullable `event_speakers.content_removed_at` (additive, no
    backfill).
  - `@ds/schemas`: the link DTOs — create/update/list/detail with `role` 1–80
    trimmed, `position` 0–32767 and a nullable `legacySpeakerId`.
  - `@ds/api`: `GET/POST /v1/admin/event-experts`, `GET/PATCH
/v1/admin/event-experts/:id` and the `retire`/`restore` transitions — fenced
    idempotency, weak-ETag `If-Match` concurrency, the §2.3 lock protocol over the
    candidate link set, RFC 7807 problems and audit writes. An occupied slot now
    answers 409 `SPEAKER_POSITION_OCCUPIED` on both the application pre-check and
    the constraint edge, never an unclassified 500.
  - `@ds/admin`: the «Эксперты» tab on the event card — link an expert with a role
    and a running-order position, see matched/unmatched against the legacy
    speakers at a glance, and clear a stale match (unmatch); retire hides a link
    from the line-up without deleting it, restore brings it back. Picking a legacy
    speaker to CREATE a match ships with [#1426](https://github.com/doctor-school/ds-platform/issues/1426) (it needs the [#1306](https://github.com/doctor-school/ds-platform/issues/1306) speakers read).

- [#1429](https://github.com/doctor-school/ds-platform/pull/1429) [`d388a70`](https://github.com/doctor-school/ds-platform/commit/d388a70455b8c04eb9fe69fbb534da2765fe25a5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-6 — retained event↔project relationships with the §3.1 lifecycle-impact gate ([#1288](https://github.com/doctor-school/ds-platform/issues/1288))

  Additive across four packages, no breaking change to an existing export. This is
  the FIRST join vertical of feature 012, so it also authors the shared
  preview→confirm seam every later relationship ([#1290](https://github.com/doctor-school/ds-platform/issues/1290)–[#1296](https://github.com/doctor-school/ds-platform/issues/1296)) reuses.

  - `@ds/db`: the `event_projects` join table — the logical pair unique across
    ACTIVE AND RETAINED rows (a retired relation is RESTORED, same row and id,
    never re-inserted), both FKs `RESTRICT`, the `retired ⇔ deleted_at` CHECK, a
    reverse-direction index for the project-side traversal and the
    `event_projects_audit` mirror. `withAuditContext` / `withRequestAuditContext`
    gained an optional transaction-config passthrough so a confirmation can open
    its transaction SERIALIZABLE.
  - `@ds/schemas`: the relationship DTOs — create/list/detail, the two public
    summary shapes with their cursor page envelopes, and the `LifecycleImpact`
    preview contract. Every public DTO is `.strict()`.
  - `@ds/api`: `GET/POST /v1/admin/event-projects`, `GET
/v1/admin/event-projects/:id`, its `lifecycle-impact` preview and the
    `retire`/`restore` transitions — fenced idempotency, weak-ETag `If-Match`
    concurrency, a signed single-transition impact token, a SERIALIZABLE
    confirmation and RFC 7807 problems. Plus both public traversals:
    `GET /v1/public/events/:idOrSlug/projects` and
    `GET /v1/public/projects/:idOrSlug/events`. There is no PATCH and no DELETE —
    the join carries no mutable attribute and nothing here is ever physically
    removed.
  - `@ds/admin`: the «Проекты» tab on the event card (authoring, retire, restore)
    and the read-only «События» view on the project card, both served by one
    panel. Retiring or restoring a link opens a dialog that first shows WHICH
    public pages the change would affect and only then accepts the confirmation;
    if the situation moved while the operator was reading it, the preview reloads
    instead of the action going through on stale information.

  Deploy note: `LIFECYCLE_IMPACT_TOKEN_SECRET` must be set in the production and
  stand environments before this ships — the impact service fails closed without
  it.

## 3.1.0

### Minor Changes

- [#1414](https://github.com/doctor-school/ds-platform/pull/1414) [`f17dca0`](https://github.com/doctor-school/ds-platform/commit/f17dca0366368a3b59dedb6e8c7aa604081eaca5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-3 — curated topic authoring vertical ([#1285](https://github.com/doctor-school/ds-platform/issues/1285))

  Additive across four packages, no breaking change to an existing export; the
  slice consumes the W1a ([#1283](https://github.com/doctor-school/ds-platform/issues/1283)) taxonomy foundation and the [#1284](https://github.com/doctor-school/ds-platform/issues/1284) expert
  precedent byte-for-byte rather than forking either.

  - `@ds/db`: the `topics` entity — slug grammar CHECK, canonical-UUID exclusion,
    the set-once `first_published_at` trigger, the `topics_audit` mirror and a
    `pg_trgm` GIN index over `title`/`slug` for operator search.
  - `@ds/schemas`: topic DTOs (create/update/list/detail) — the thinnest of the
    four entities: a title (1–120, trimmed) plus its permanent public identity,
    with `.strict()` refusing the description/media fields a topic does not have.
  - `@ds/api`: `GET/POST /v1/admin/topics` and `GET/PATCH /v1/admin/topics/:id`
    — JSON-only writes (no media part anywhere), fenced idempotency,
    ETag/If-Match concurrency, RFC 7807 problems and audit writes.
  - `@ds/admin`: the `topics` resource — list on the shared taxonomy list shell,
    tabbed create/detail with «Основное», and the generated-slug preview that is
    editable until the first publication. The data provider's resource map now
    admits a resource with NO file part, so a topic write can never be shaped as
    multipart.

- [#1381](https://github.com/doctor-school/ds-platform/pull/1381) [`1789e78`](https://github.com/doctor-school/ds-platform/commit/1789e785c2e129a8876389215cf67e9a8d72bb63) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-1..2: retained event recordings — attach, publish, unpublish, retire and restore a recording on its own lifecycle, independent of the event's; the admin event detail becomes tabbed and gains a «Записи» tab plus the «запись ожидается к» readiness date; `@ds/design-system` gains the `Dialog` / `AlertDialog` element class.

## 3.0.0

### Major Changes

- [#1396](https://github.com/doctor-school/ds-platform/pull/1396) [`74a1731`](https://github.com/doctor-school/ds-platform/commit/74a173134347ad1bafad8b54e3e16d62a4d8ec33) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-36 — the creation-password policy is now **length only**: at least 8
  characters, with no upper-case, lower-case, digit, or symbol requirement.

  - `@ds/schemas` exports `PASSWORD_MIN_LENGTH` / `PASSWORD_MAX_LENGTH` as the single
    SSOT constants mirroring the explicitly-provisioned Zitadel instance
    password-complexity policy (`minLength = 8`, every character-class flag `false`).
    **Breaking:** `NEW_PASSWORD_COMPLEXITY` (the four-class regex) is removed, and
    `NewPasswordSchema` no longer enforces a composition rule.
  - `@ds/design-system` `NewPasswordFieldSchema` composes the same constants, so the
    portal's client-side pre-validation (EARS-22) cannot drift from the API baseline.
  - The login guard is deliberately unchanged (permissive shape check): every
    credential created under the previous four-class policy keeps authenticating —
    nothing is rotated, invalidated, or re-validated.

### Minor Changes

- [#1379](https://github.com/doctor-school/ds-platform/pull/1379) [`717921a`](https://github.com/doctor-school/ds-platform/commit/717921ab7da5745cff5f833bbbc049736b6a96d3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-2 — expert authoring vertical ([#1284](https://github.com/doctor-school/ds-platform/issues/1284))

  Additive across four packages, no breaking change to an existing export; the
  slice consumes the W1a ([#1283](https://github.com/doctor-school/ds-platform/issues/1283)) taxonomy foundation byte-for-byte rather than
  forking it.

  - `@ds/db`: the `experts` entity — slug grammar CHECK, canonical-UUID
    exclusion, the set-once `first_published_at` trigger, a tombstone-ready
    `content_removed_at` column, the `experts_audit` mirror and a `pg_trgm` GIN
    index over `name`/`slug` for operator search.
  - `@ds/schemas`: expert DTOs (create/update/list/detail), the shared
    `expertInitials` derivation and the 012 error codes the surface can raise.
  - `@ds/api`: `GET/POST /v1/admin/experts` and `GET/PATCH /v1/admin/experts/:id`
    — multipart `photo` through the shared still-image normalizer, fenced
    idempotency, ETag/If-Match concurrency, RFC 7807 problems and audit writes.
  - `@ds/admin`: the `experts` resource — list on the shared taxonomy list shell,
    tabbed create/detail with «Основное», the generated-slug preview and the
    deterministic-initials `Avatar` fallback when an expert has no photo. The
    data provider now dispatches its media part off a resource map instead of a
    hardcoded `projects` branch.

## 2.3.0

### Minor Changes

- [#1356](https://github.com/doctor-school/ds-platform/pull/1356) [`fde1591`](https://github.com/doctor-school/ds-platform/commit/fde1591457f63310d24ad5867b08695c7c263da2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-1 — project authoring vertical ([#1283](https://github.com/doctor-school/ds-platform/issues/1283))

  Additive across five packages, no breaking change to an existing export:

  - `@ds/db`: the `projects` entity, the extended retained `idempotency_keys`
    contract and `media_cleanup_jobs`, all with DB-enforced retained lifecycles.
  - `@ds/schemas`: taxonomy DTOs, the exact 012 `errorCode` set, the idempotency /
    ETag protocol helpers and the shared canonical slugifier.
  - `@ds/api`: `GET/POST /v1/admin/projects`, `GET/PATCH /v1/admin/projects/:id`,
    the fenced idempotency service, the shared still-image normalizer and the
    durable media-cleanup worker; the object-storage port gains an opt-in
    write-once PUT.
  - `@ds/design-system`: two new primitives — `Textarea` (with a
    no-truncation character counter) and `MediaDropzone`.
  - `@ds/admin`: the shared taxonomy admin list shell and the tabbed project
    detail/create surfaces.
  - `@ds/showcase`: catalogue entries for the two new primitives.

## 2.2.0

### Minor Changes

- [#1214](https://github.com/doctor-school/ds-platform/pull/1214) [`823f0d3`](https://github.com/doctor-school/ds-platform/commit/823f0d319994754e6eb24092508ff5c76189cb88) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 011 EARS-9/11/13 ([#1193](https://github.com/doctor-school/ds-platform/issues/1193)) — the admin tier's audit trail and endpoint-authz floor are now verified end to end, and the operator factor-removal endpoint `DELETE /v1/admin/users/:id/mfa` ships with them.

  - **EARS-13 (additive endpoint + DTO).** A `platform_admin`-only, high-stakes route that removes another admin's registered TOTP factor, admitted only on the caller's **own current TOTP code** in the request (route-local fresh-possession proof — the general step-up mechanism is unbuilt, so the matrix row carries the honest `step_up: false`). It emits the canonical `auth.mfa.reset` row naming the operator in `by_admin`, and returns the target to forced enrollment. The `@ds/schemas` factor-removal request/response shapes are additive.
  - **EARS-9 (audit trail).** Every admin-session/MFA lifecycle event appends exactly one terminal `audit_ledger` row under **exactly** the canonical ADR-0001 design §7.3 wire id its domain event maps to, carrying `tier: "admin"` so admin rows stay separable from the doctor portal's on the shared `auth.session.*` / `auth.login.*` classes. `auth.session.rejected` — the one id 011 adds, a new event inside the existing `auth.session` class — is now registered upstream by a forward-reference row in the ADR-0001 design §7.3 taxonomy table (EN + RU).
  - **EARS-11 (raised floor).** Every admin route is classified `access: authenticated` + `required_roles: platform_admin` on top of an MFA-verified admin session; a session carrying the role but not a verified second factor is refused on **all** of them — never downgraded, never partially served. The 007 admin-events commands keep their shape.

- [#1207](https://github.com/doctor-school/ds-platform/pull/1207) [`d6b365f`](https://github.com/doctor-school/ds-platform/commit/d6b365fbeb28732c2b561f78b420ea060e96970b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 011 EARS-4/5 — forced-enrollment gate + self-serve TOTP enrollment.

  A `platform_admin` who completes primary auth with no registered TOTP factor is
  now held in `mfa_pending_enrollment`: the API refuses every admin route for that
  state and admits only the two enrollment endpoints, and the admin app renders the
  enrollment screen — QR, the same secret as selectable text, and a six-digit code
  field. A correct first code registers the factor, appends a secret-free
  `auth.mfa.enrolled` row, and upgrades the pending authentication in place into
  `__Host-ds_admin_session`, so the operator lands in admin with no second login.

  Additive: `POST /v1/admin/auth/mfa/enroll/{start,verify}`, the `IdpPort` TOTP
  register/verify seam, the enrollment schemas, and the `pending-auth`
  endpoint-authz access class.

- [#1210](https://github.com/doctor-school/ds-platform/pull/1210) [`40f50a8`](https://github.com/doctor-school/ds-platform/commit/40f50a8d316a17b00642d78de8bc64439ab0464d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 011 EARS-6/7 — TOTP challenge on admin login, with the ADR-0001 §7 failure discipline behind it.

  An enrolled `platform_admin` completing primary auth at the admin origin is now presented a TOTP challenge, and `POST /v1/admin/auth/mfa/verify` is the only thing that turns their pending authentication into `__Host-ds_admin_session` — verified against the IdP session itself, single-use within its window, with nothing on the admin surface reachable in between. A new `GET /v1/admin/auth/state` read reports where a browser sits in that flow (the enum and nothing else — no budget, no lock, no subject), which is what the admin app routes on now that the cookies carrying the answer are `HttpOnly`.

  Failed verifications on **both** the enrollment and challenge surfaces now count against the shared per-user/per-IP budgets, append an `auth.mfa.failure` row, and soft-lock the account at the §7 threshold with an `auth.lockout.triggered` row and an email notice — a locked account is refused even on a correct code, and every refusal stays one uniform message.

  `apps/admin` moves off the doctor-portal session onto the admin tier end to end: login → challenge or enrollment → admin, admin writes carrying the CSRF double-submit header, and the new RU challenge screen. Both code screens now disable their submit control until six digits are present, so a cleared field after a failed code no longer leaves a button that looks live and cannot act.

- [#1201](https://github.com/doctor-school/ds-platform/pull/1201) [`2114512`](https://github.com/doctor-school/ds-platform/commit/2114512b17822587280804a012b875e1512d4343) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 011 EARS-1/2/3/10 — dedicated `__Host-ds_admin_session` tier, `role → mfa_required` policy, pending-auth.

  `@ds/schemas` (minor, additive): `AdminAuthStateSchema`, `AdminLoginRequestSchema`, `AdminLoginResponseSchema`, `AdminLogoutResponseSchema` and their inferred types.

  `@ds/api` (major, breaking runtime semantics): admin routes (`/v1/admin/**`) now authenticate **exclusively** via `__Host-ds_admin_session`. The doctor-portal `__Host-ds_session` — which authenticated the admin surface in the ADR-0004 design §3.2 wave-1 posture — is refused there as unauthenticated (`401`, plus an `auth.session.rejected` audit row), and state-changing admin endpoints additionally require the CSRF double-submit header. Primary auth at `POST /v1/admin/auth/login` issues no session: a `platform_admin` receives a short-lived pending-auth reference and the required next step. Portal session behaviour is unchanged.

## 2.1.0

### Minor Changes

- [#1159](https://github.com/doctor-school/ds-platform/pull/1159) [`88bc412`](https://github.com/doctor-school/ds-platform/commit/88bc412cb3620e83202979c9026e8505d3a696d1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Instant in-room presence counter — server-published count over Centrifugo (006 EARS-5, [#1141](https://github.com/doctor-school/ds-platform/issues/1141)).

  The live «N врачей в комнате» webinar-room counter now publishes a fresh doctor's
  +1 within ~1 s of their accepted beat; when that doctor's beats stop, the −1 is
  published within ~1 s after the `2 × N` freshness window expires — instead of
  only on the observer's own next heartbeat (the [#1122](https://github.com/doctor-school/ds-platform/issues/1122) "frozen until my beat" perception). The count stays the same
  server-authoritative distinct-doctor aggregate (never Centrifugo native channel
  presence); sponsor minutes remain the separate accepted-beat N-bucket derivation,
  with no trailing `2 × N` award.

  - `@ds/schemas` — a new `RoomPresenceCountMessage` (a `type: "presence-count"`
    discriminant) fanned out over the room channel; it never cross-parses a chat
    message.
  - `@ds/api` — on an accepted beat that CHANGES the distinct-doctor count, or when
    stopped beats age out (caught by a per-room timer), the recomputed count
    is published to the existing `room:event:<id>` channel. Publish only on change;
    best-effort, so a Centrifugo blip never turns a beat into an error.
  - `@ds/portal` — the room's single Centrifugo connection (owned by the chat panel)
    routes the published count straight into the header. When the channel is
    unavailable the counter degrades to the heartbeat-ack refresh path ([#1136](https://github.com/doctor-school/ds-platform/issues/1136)) —
    beat-paced, never silently frozen.

- [#1154](https://github.com/doctor-school/ds-platform/pull/1154) [`7355ade`](https://github.com/doctor-school/ds-platform/commit/7355adea6c7d76b471deecdee774f339ce049750) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add VK Video and CDNVideo to the webinar stream-provider enum end-to-end ([#1134](https://github.com/doctor-school/ds-platform/issues/1134)).

  The closed `STREAM_PROVIDERS` enum grows from `rutube | youtube` to
  `rutube | youtube | vk | cdnvideo` (all RU-reachable, embeddable providers),
  additively across every layer that reads the SSOT:

  - `@ds/schemas` — per-provider `EMBED_REF_SHAPES`: VK's `oid_id_hash` triple (the
    hash is mandatory and non-derivable) and CDNVideo's host-allowlisted player URL
    (`playercdn.cdnvideo.ru/aloha/players/`, an SSRF guard on the value the room
    drops into its `<iframe src>`). CDNVideo is the recorded stored-URL exception; the
    URL-shaped-paste guard is now provider-scoped so the id-style providers still
    reject a link.
  - `@ds/db` — the Postgres `stream_provider` enum gains `vk` + `cdnvideo` via an
    additive `ALTER TYPE … ADD VALUE` migration.
  - `@ds/portal` — the room resolves the VK `video_ext.php` embed from the triple and
    embeds the CDNVideo player URL verbatim; a provider-scoped direct watch URL is
    derived per provider.
  - `@ds/admin` — ConfigureStream offers all four providers with a per-provider embed
    reference hint and provider-named RU validation errors.

## 2.0.0

### Major Changes

- [#1153](https://github.com/doctor-school/ds-platform/pull/1153) [`326df3c`](https://github.com/doctor-school/ds-platform/commit/326df3cce477af6792d9f282e594888784cab69a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(006): show viewer display names in the webinar-room live chat (EARS-17, [#1121](https://github.com/doctor-school/ds-platform/issues/1121))

  A chat message now carries the poster's own display name so every participant sees who is speaking, instead of the anonymized «Участник <tag>» label (owner decision 2026-07-23, Option A — a reversal of the earlier «visible only to you» stance for names collected under the JIT room-entry prompt).

  - **`@ds/schemas`** (major — chat-identity field-semantics change): `RoomChatMessageSchema` gains `authorName: z.string().min(1).nullish()`. The field is **nullish** (nullable + optional) so a poster with no name set carries `null` and legacy history minted before the field existed (the key absent) still parses — the portal coalesces both to the tag fallback. No migration/backfill; the `users.display_name` column already ships (EARS-14).
  - **`@ds/api`**: the `PostChatMessage` path resolves the poster's own `display_name` alongside their `authorTag` and stamps it into the fanned-out payload; `authorName: null` when unset — never a name fabricated from email/roster identity. The stable non-PII `authorTag` still rides every payload as the self-identity key.
  - **`@ds/portal`**: the chat row renders the author's real name for others, «Вы» for the reader's own message, and «Участник <tag>» when `authorName` is null/absent. The JIT «Имя и фамилия» prompt copy now discloses «Ваше имя будут видеть участники чата эфира», replacing the old «видно только вам» promise.

## 1.4.0

### Minor Changes

- [#1055](https://github.com/doctor-school/ds-platform/pull/1055) [`0cbe990`](https://github.com/doctor-school/ds-platform/commit/0cbe9904884bcf6d6b2e4801e3f85726be549cc7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the public month-calendar read side for the webinar listing (004 EARS-15/EARS-16): `GET /v1/public/events?month=YYYY-MM` returns the month's publish-visible events (`published`/`live`/`ended`, the month's already-past events included) as the thin publish-safe `MonthBroadcastEntry` allow-list, and `GET /v1/public/events/month-counts?year=YYYY` returns exactly 12 per-month event counts for the picker. Both endpoints are public (no auth), cacheable, and group by МСК (fixed UTC+3) month boundaries. Adds the `MonthBroadcastEntry` / `MonthlyEventCount` projections plus the `mskMonthRange` / `mskYearRange` SSOT helpers to `@ds/schemas`.

## 1.3.0

### Minor Changes

- [#818](https://github.com/doctor-school/ds-platform/pull/818) [`0a49a96`](https://github.com/doctor-school/ds-platform/commit/0a49a9678325f66e56b5ea4c35c28d8a2d5a9344) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat: [#770](https://github.com/doctor-school/ds-platform/issues/770) account profile v1 — `GET /v1/me/profile` (EARS-27: session-scoped self-read of `{email, emailVerified, phone, phoneVerified, displayName}`, nullable-and-present wire shape) + the real `/account` profile surface (EARS-28: canvas «Разделы» render — avatar initials + inline display-name edit, email row with verified badge, read-only phone with explicit empty state, password-reset handoff, «Мои события» link, sign-out; raw session claims removed from the DOM)

## 1.2.0

### Minor Changes

- [#797](https://github.com/doctor-school/ds-platform/pull/797) [`33f2156`](https://github.com/doctor-school/ds-platform/commit/33f2156dfb2da61cfd5e7657d7a158eaa25122eb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Display-name SSOT + self-scoped `SetDisplayName` endpoint (006 EARS-14/16, [#705](https://github.com/doctor-school/ds-platform/issues/705)): the `users` mirror gains a nullable `display_name` column (no backfill), the SSOT for a doctor's «Имя и фамилия» collected just-in-time at first webinar-room entry — never at registration. A new `me` module serves two `authenticated` / `doctor_guest` / `fast-path` routes: `PUT /v1/me/display-name` (`SetDisplayName` — writes the trimmed, non-empty-after-trim, ≤100-char name via the `packages/schemas` `SetDisplayNameRequest` SSOT to the caller's OWN row) and `GET /v1/me/display-name` (the caller's own `{ displayName: string | null }`). Self-only by construction — no endpoint takes a target user id, so no caller reaches another doctor's name — and the display name never enters chat payloads (chat identity stays the non-PII author tag). New schema exports: `SetDisplayNameRequestSchema`, `MyDisplayNameSchema`, `DisplayNameSchema`.

## 1.1.0

### Minor Changes

- [#703](https://github.com/doctor-school/ds-platform/pull/703) [`29ae731`](https://github.com/doctor-school/ds-platform/commit/29ae731096a929745d64800e97d059bded702605) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(room): 006 [#690](https://github.com/doctor-school/ds-platform/issues/690) — realize deferred webinar-room header canvas elements (live presence count + live-duration)

  Realizes two of the four canvas header elements [#584](https://github.com/doctor-school/ds-platform/issues/584) deferred as tracked
  decision-debt, each now backed by real data (no faked/hardcoded values):

  - **Live presence count** («N врачей в комнате») — a server-side aggregate over
    the existing append-only `presence_beats`: the count of distinct doctors with a
    beat inside the freshness window (2 × the heartbeat cadence N). It rides the
    EARS-1 `RoomConfig` grant (initial value) and every heartbeat ack (live
    refresh), and the portal header renders it desktop-only per the canvas. An
    integer aggregate only — never per-doctor identity or the roster (EARS-8).
  - **Live-duration «· N мин»** on the live pill — counted from the event's actual
    go-live instant. Adds a nullable `events.live_at` column stamped once by 007
    `OpenRoom` (the `published → live` transition); the grant exposes it and the
    room counts elapsed minutes from it, never the scheduled `startsAt`. A legacy
    `live` row with no `live_at` renders the pill with no suffix (truthful).

  Additive schema growth (`RoomConfig.liveAt` + `RoomConfig.presenceCount`,
  `PresenceHeartbeatAck.presenceCount`) and one additive migration
  (`events.live_at`). The theme toggle (re-deferred to [#702](https://github.com/doctor-school/ds-platform/issues/702), dark theme with it)
  and the doctor avatar (no server-side display name exists — re-deferred) remain
  canvas omissions, never dead affordances.

## 1.0.0

### Major Changes

- [#674](https://github.com/doctor-school/ds-platform/pull/674) [`05f0964`](https://github.com/doctor-school/ds-platform/commit/05f0964d92f288ba58e05364e82ae01076afb9e2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Admin forms now validate on the client with rendered RU error messages ([#665](https://github.com/doctor-school/ds-platform/issues/665), 007
  EARS-10, Stage-B feedback on [#660](https://github.com/doctor-school/ds-platform/issues/660) + rework round 2). ALL admin forms — the login
  form, the create/edit event form, and the stream-config form — derive their rules
  from the `@ds/schemas` / `@ds/design-system` field-schema SSOT (react-hook-form + a
  localized zod→RHF resolver mapping structured issues to the RU catalog), with
  native browser validation suppressed (`noValidate`), surfacing required / bounds /
  format errors inline before the round-trip while the server Zod DTO stays the
  authority.

  **Breaking (`@ds/schemas`):** the stream `embedRef` SSOT is tightened from a
  bounded free token to the provider's REAL id shape (`EMBED_REF_SHAPES`): `youtube`
  = the 11-char video id (`[A-Za-z0-9_-]{11}`), `rutube` = the 32-char lowercase-hex
  video id. A URL-shaped value stays refused with its own message; a garbage token
  (the Stage-B repro `ччсапп`) is now rejected with a provider-specific structured
  issue (`custom` + `params.shape`) — enforced identically at the api DTO boundary
  and in the admin form. Previously-accepted free-token references no longer
  validate, hence the major bump.

### Minor Changes

- [#632](https://github.com/doctor-school/ds-platform/pull/632) [`70f5e3e`](https://github.com/doctor-school/ds-platform/commit/70f5e3e80c90a1738096c2909165a682dd6ee9c7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 004 EARS-6 — draft not-found + non-public visibility policy

  Pins the non-public visibility policy over the two 004 public read endpoints (the
  design §2 visibility table) with a dedicated end-to-end spec
  (`apps/api/test/events/visibility.e2e-spec.ts`): a `draft` event's public page is
  not-found, **byte-for-byte indistinguishable** from a non-existent id (by slug and
  by id — a hidden draft leaks no "exists but private" oracle), and `draft` / `ended`
  / `archived` never appear on the upcoming-broadcasts listing, so the active-broadcasts
  projection only ever carries `published` / `live` cards (the EARS-10 invariant).

  The policy now derives from a single `@ds/schemas` source of truth rather than inline
  literals: a new `isPubliclyReachable(state)` predicate (mirroring `canTransition`) —
  built from the `PUBLIC_EVENT_STATES` allow-list, not a `draft` denylist, so a future
  non-public state is not-found by default — gates the public event page, and the
  listing filter reads the `UPCOMING_BROADCAST_STATES` constant. No public API behaviour
  changes (the mechanism was landed with EARS-1); this handler adds the authoritative
  policy spec and single-sources its two applications.

- [#634](https://github.com/doctor-school/ds-platform/pull/634) [`ce4b05d`](https://github.com/doctor-school/ds-platform/commit/ce4b05dd06d5d0c2ed39e04b87f7cca2d396185b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 005 EARS-1 — logged-in one-tap RegisterForEvent command + record

  Lands the foundation of feature 005's write side (realizes US-1, US-3): the
  `doctor_guest`-authenticated `RegisterForEvent` command, the durable registration
  record, and the per-user `EventRegistrationState` read that flips to `registered`
  the moment the write lands. These are the **first authenticated `doctor_guest`**
  endpoints in the webinar domain.

  - `@ds/api` — new `registration` module. `POST /v1/events/:idOrSlug/registration`
    (`RegisterForEvent`) records a registration against the authenticated doctor's
    account in **one action** — no confirmation round-trip — for a `published`
    (upcoming) or `live` event, and returns the registered `EventRegistrationState`
    so the event page flips immediately. `GET /v1/events/:idOrSlug/registration`
    returns the caller's own `{ registered, registeredAt? }` state (private, never a
    shared cache). Both carry the **EARS-10** endpoint-authz classification
    `authenticated` / `doctor_guest` / `fast-path`: an unauthenticated caller is
    refused (401) and any non-`doctor_guest` role (403) — never a silent success.
    Gating reads the single `EventLifecycleState` (007, read-only): a
    non-`published`/`live` state is a 409, a missing event a 404.
  - `@ds/db` — new `registrations` table (`id, user_id → users`, `event_id →
events`, `registered_at`), migration `0007_registrations.sql`. No cancelled
    state in wave 1 (owner decision).
  - `@ds/schemas` — new `EventRegistrationState` read model + `REGISTRABLE_EVENT_STATES`
    / `isRegistrable` gating SSOT (the API contract shared with the portal via the SDK).

  The one-registration invariant (`UNIQUE (user_id, event_id)` + idempotent upsert,
  EARS-3), the terminal `audit_ledger` row (EARS-8), the broader per-user reads
  (EARS-4/6), the guest-through-auth event-context carry (EARS-2), and the
  ended/archived gating detail (EARS-9) are sibling handlers. Built and E2E-driven
  against seeded fixture events until feature 007 delivers authoring/transitions
  (tracked seam, parent [#564](https://github.com/doctor-school/ds-platform/issues/564)).

- [#646](https://github.com/doctor-school/ds-platform/pull/646) [`1547fa4`](https://github.com/doctor-school/ds-platform/commit/1547fa4afa1ffcf84290e28a9b2eef368743763c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 005 EARS-2 — guest-through-auth completion carrying event context (003 round-trip)

  A guest activating «Участвовать» is now carried through the shipped 003
  login/signup flow with the **event context** and comes out **registered for that
  same event**, landing back on that event page — no re-search, no second
  «Участвовать» tap (feature 005, EARS-2; realizes US-2). This retires the legacy
  "postponed registration" parking mechanism: there is **no** server-side pending
  record — the intent lives only in the round-trip and the real `RegisterForEvent`
  (EARS-1) fires once, after the session exists.

  - `@ds/schemas` (additive) — `RegistrationIntent` / `RegistrationIntentSchema`
    (strict: the intent carries the event slug + a same-origin
    `returnTo=/webinars/:slug` only — **never** PII or a credential; any extra
    field is rejected) and the `parseReturnTarget` / `isSafeReturnTarget`
    open-redirect guard: a cross-origin, protocol-relative, backslash,
    multi-segment, traversal, or percent-encoded-separator return target resolves
    to `null`, and a safe one reconstructs the canonical `/webinars/<slug>` from
    the validated slug.
  - `@ds/portal` — the returnTo survives every hop of the auth round-trip
    (`/register → /verify`, the `/verify → /login` fallback, and the cross links
    between the auth pages) via the guard-cleaning `withReturnTarget`; on auth
    success — password login, OTP login, or the post-verify auto-login replay —
    `completeReturnTarget` fires the same `RegisterForEvent` through the
    same-origin BFF path (`lib/registration-client`) and lands the doctor on the
    event page registered (best-effort: a transient register failure still lands
    on the event page, where the per-user state read / idempotent retry recovers).
    Without a carried context the shipped `/account` landing is unchanged; a
    hostile returnTo is dropped at every hop and never navigated to.

  The live browser E2E for the full guest journey is batched at the 005
  portal-integration slice ([#574](https://github.com/doctor-school/ds-platform/issues/574)).

- [#656](https://github.com/doctor-school/ds-platform/pull/656) [`31b97f2`](https://github.com/doctor-school/ds-platform/commit/31b97f246adfad18d56c336a6559234b1a26c26a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 005 EARS-8 — durable registration record + EventRoster read model

  Adds the `EventRoster` contract to `@ds/schemas` — the set of **current**
  registrations for one event, the durable basis feature 006 (room admission) and
  the wave-2 sponsor report consume (005 EARS-8; realizes US-5).

  - `@ds/schemas` — new `EventRosterEntrySchema` / `EventRosterSchema` (+ types):
    each entry carries **no more than** the `(doctor, event, registeredAt)` fact
    (`{ userId, eventId, registeredAt }`) — no email, name, or any denormalized
    registrant PII. A consumer that needs identity joins to the 003 `users` mirror
    at read time.

  The registration record itself (the `registrations` table + `UNIQUE
(user_id, event_id)`) landed with EARS-1/EARS-3; this handler layers the roster
  read on top: `RegistrationRepository.findEventRoster` +
  `RegistrationService.eventRoster` in `apps/api` read every registration row for
  an event (wave 1 has **no** cancelled state / soft-delete, so the roster is every
  row and every entry is current — owner decision). The roster is an **internal**
  read with **no public endpoint** — never exposed on a 004 public surface, so no
  registrant PII leaks (cross-checked against the public projection). It is owned
  here and consumed cross-feature by 006 + the report — not wired here.

- [#671](https://github.com/doctor-school/ds-platform/pull/671) [`e3ce9eb`](https://github.com/doctor-school/ds-platform/commit/e3ce9eb7780d283d52e32321e1fc145ec1720981) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(room): 006 EARS-1 — server-side room admission gate (RoomAccess grant)

  The webinar room now has its server-side admission gate — the foundation the
  watch side builds on. Room content is served **only** to a caller the backend
  admits, via a server-issued `RoomAccess` grant; there is no soft UI wall over an
  ungated caller (feature 006, EARS-1; carries EARS-8; realizes US-1, US-5).

  - `@ds/api` — new `room` module. `GET /v1/events/:idOrSlug/room` returns the
    `RoomConfig` grant (`{ eventId, heartbeatIntervalSeconds }`) **only** when the
    gate admits: authenticated **AND** registered for the event **AND** the event
    `live`. A guest is refused server-side (401), an unregistered doctor (403), and
    a non-`live` event (409) — a direct URL, a shared link, or a crafted/forged
    request never yields a grant. The `registered` condition **reuses** the 005
    `EventRoster` via `RegistrationService` (006 adds no registration primitive);
    the `live` condition reads the 004/007 `EventLifecycleState` read-only. The
    heartbeat cadence N the grant carries is server config
    (`ROOM_HEARTBEAT_INTERVAL_SECONDS`, default 60 s), never hardcoded.
  - `@ds/api` — the endpoint is the **first `policy` auth_check** in the webinar
    domain (EARS-8): `access: authenticated`, `required_roles: doctor_guest`,
    `auth_check: policy`. The global `AuthzGuard` now supports a **resource-scoped**
    `policy` route (no `objectAttrs`): it enforces the role precondition and lets
    the classified handler evaluate the domain rule (registered ∧ live) and refuse
    server-side. An **object-level** `policy` route (with `objectAttrs`) still fails
    closed until the `IPolicyEngine` lands (DSO-27). Matrix regenerated.
  - `@ds/schemas` — new `RoomConfigSchema` / `RoomConfig` (the `RoomAccess` grant
    DTO SSOT). The provider enum + embed reference (EARS-2), the Centrifugo chat
    token (EARS-3), and the durable presence loop/table (EARS-4) are sibling
    handlers that extend this read model additively.

  The room's `live` window (open/close) and stream config are authored by feature
  007 (a tracked seam, parent [#576](https://github.com/doctor-school/ds-platform/issues/576)); until 007 lands the gate is built +
  E2E-driven against seeded live events with a seeded roster.

- [#684](https://github.com/doctor-school/ds-platform/pull/684) [`59bbc2e`](https://github.com/doctor-school/ds-platform/commit/59bbc2ed5ff990402c97f755b230a03696c84ff3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(room): 006 EARS-3 — live chat over Centrifugo (gated read + real-time post)

  Where the room is open, a gated doctor reads the live chat and posts messages that
  fan out to every participant in real time without a reload, over the room channel
  keyed by event id (feature 006, EARS-3; realizes US-2). Chat rides Centrifugo,
  already in the stack — 006 adds a `room:event:<id>` channel + a gate-scoped,
  subscribe-only connection token, not a new transport.

  - `@ds/schemas` — the room DTOs grow additively: `RoomConfig.chat`
    (`{ url, token, channel, selfTag } | null`, the subscribe-only Centrifugo
    credential), `PostChatMessageRequest` (`{ text }`, validated by the
    `ChatMessageTextSchema` SSOT — trimmed, non-empty, ≤2000), the published
    `RoomChatMessage` (`{ id, authorTag, text, at }` — PII-free), and
    `PostChatMessageAck`.
  - `@ds/api` — `POST /v1/events/:idOrSlug/chat` (`PostChatMessage`), behind the
    **same** admission gate as EARS-1 (`authenticated ∧ registered ∧ live`): the
    backend authorizes, then publishes to Centrifugo over the HTTP API — the **only**
    publish path. The `RoomConfig` grant carries a connection JWT whose `channels`
    claim is gate-scoped to exactly the caller's room channel and grants **no**
    publish capability, so a client can never publish directly. A guest (401),
    unregistered (403), or non-`live` (409) caller publishes nothing (EARS-8); a
    Centrifugo outage is a 503. Author identity is a non-reversible, non-PII tag
    (`authorTag`), never the roster identity. Classified `authenticated` /
    `doctor_guest` / `policy` in the endpoint-authz matrix. Config (`CENTRIFUGO_*`)
    is read from env; unconfigured ⇒ `chat: null` (fail-closed).
  - `@ds/portal` — the room's chat aside is now live: it subscribes over Centrifugo
    (`centrifuge`, MIT) and renders others' messages in real time without a reload,
    and the composer posts through the gated command. The composer enforces the same
    `ChatMessageTextSchema` reject rule as the server (empty / whitespace-only stays
    unsendable). All copy resolves through the typed message catalog (EARS-10); built
    from `@ds/design-system` tokens (EARS-11).

  Room-close refusal of posts (EARS-7, [#583](https://github.com/doctor-school/ds-platform/issues/583)) and the full both-breakpoints × both-
  themes fidelity + Stage-B live confirmation ([#584](https://github.com/doctor-school/ds-platform/issues/584)) are tracked separately.

- [#683](https://github.com/doctor-school/ds-platform/pull/683) [`f20f1da`](https://github.com/doctor-school/ds-platform/commit/f20f1da596fce75b03c6696b968e52f95566934c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(room): 006 EARS-4 — server-authoritative heartbeat presence capture (append-only)

  While a gated doctor is in a live room with the tab visible, the client posts an
  authenticated heartbeat immediately on entry / visible resume and then every N seconds; the backend appends each accepted
  beat to a durable append-only Postgres table — the durable basis for the
  per-doctor sponsor minutes (feature 006, EARS-4; realizes US-3).

  - `@ds/schemas` — new `PresenceHeartbeatAckSchema` (`{ eventId, beatAt }`): the
    server-authoritative ack of one accepted beat. `beatAt` is the server-stamped
    instant the row was appended, never a client-supplied count/timestamp — a
    client cannot inflate its own presence (requirements Constraints).
  - `@ds/db` — new append-only `presence_beats` table `(id, user_id, event_id,
beat_at)` (ADR-0003 §3). Immutable rows (no mutable column → nothing to update
    in place); `beat_at` defaults to the server clock; a composite
    `(event_id, user_id, beat_at)` index serves the EARS-5 derivation read.
  - `@ds/api` — `POST /v1/events/:idOrSlug/heartbeat` → `RecordPresenceHeartbeat`,
    behind the **same** server-side gate as the EARS-1 `RoomConfig` read (one gate,
    reused): a guest (401), an unregistered doctor (403), and a non-`live` / `ended`
    event (409) are each refused server-side and append **nothing** (EARS-8). On
    admission it appends exactly one row and returns the ack. Classified
    `authenticated` / `doctor_guest` / `policy` in the endpoint-authz matrix.
  - `@ds/portal` — the room mounts a visibility-gated `PresenceHeartbeat` loop (no
    doctor-facing affordance): it POSTs immediately on entry/re-entry and every N seconds — N from
    `RoomConfig.heartbeatIntervalSeconds` (server config, default 60 s) — while the
    tab is the visible, active tab (Page Visibility API); a backgrounded tab
    (`document.hidden`) emits none, and returning visible posts immediately before
    the N-second grid resumes. A still-visible tab cannot prove physical presence.

  Cadence N is server config, parameterized downstream: the per-doctor
  minute derivation + concurrent-tab coalescing is EARS-5 ([#581](https://github.com/doctor-school/ds-platform/issues/581)), room-close
  refusal is EARS-7 ([#583](https://github.com/doctor-school/ds-platform/issues/583)), chat is EARS-3 ([#579](https://github.com/doctor-school/ds-platform/issues/579)). The 006↔007 lifecycle seam
  (live/ended driven by seeded events until 007 lands) is unchanged.

- [#686](https://github.com/doctor-school/ds-platform/pull/686) [`b46b15a`](https://github.com/doctor-school/ds-platform/commit/b46b15ad2e7b37d0129db0461240979544438c10) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(room): 006 EARS-5 — per-doctor presence-minute derivation (parameterized over N, tab-coalesced)

  The append-only `presence_beats` rows EARS-4 captures now yield **per-doctor
  accepted-heartbeat-covered minutes** for an event — browser-observed rather than
  proof of physical attention, and the durable basis for the wave-1 sponsor report,
  by manual export (feature 006, EARS-5; realizes US-3, US-4). Read-time derivation
  only: no new write, no report UI, no public endpoint.

  - `@ds/schemas` — new `EventPresenceSchema` (`{ eventId, intervalSeconds, doctors:
[{ userId, eventId, minutes }] }`) + `DoctorPresenceMinutesSchema`: the per-event
    presence read model. `minutes` are **derived**, never stored (there is no count
    column); the per-doctor unit is the opaque domain `userId` only — no registrant
    PII (EARS-8).
  - `@ds/api` — `PresenceDerivationService.deriveForEvent(eventId, intervalSeconds?)`
    - `PresenceRepository.deriveEventMinutes` compute minutes as `(distinct N-second
buckets a doctor emitted a beat in) × N / 60` over the append-only beats. Two
      load-bearing properties fall out of the DISTINCT bucket count: **parameterized
      over N** — `intervalSeconds` defaults to `ROOM_HEARTBEAT_INTERVAL_SECONDS`, so an
      operator-confirmed different cadence recomputes the SAME beats with no code
      change; and **concurrent tabs never inflate** — a doctor's parallel-session beats
      land in the same buckets and collapse under DISTINCT (two tabs in one bucket
      count once).
  - `@ds/api` — the wave-1 **manual sponsor export** is a standalone ops CLI
    (`pnpm --filter @ds/api presence:export -- <event-id-or-slug> [intervalSeconds]`),
    an HTTP-less Nest context that prints the `EventPresence` JSON — **not** a public
    endpoint (the derivation is never exposed on a public surface, EARS-8).

  The wave-2 auto report «Отчёт партнёра V2» + auto-NMO consume this same derivation;
  room-close windowing is EARS-7 ([#583](https://github.com/doctor-school/ds-platform/issues/583)) — minutes here are computed over the beats
  that exist (EARS-4 already refuses beats once the room leaves `live`).

- [#602](https://github.com/doctor-school/ds-platform/pull/602) [`2993933`](https://github.com/doctor-school/ds-platform/commit/29939330ee4c3e904842e699e512fe632d8deb9f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 007 EARS-1 — CreateEvent authoring vertical (draft, МСК instant, program PDF → object storage)

  Lands the write side of the Webinars event admin (feature 007, EARS-1 + EARS-8):

  - `@ds/schemas` — the shared event-admin contracts: `EventLifecycleState`, the
    closed `LIFECYCLE_TRANSITIONS` map, the `mskLocalToInstant` МСК→instant fold,
    `CreateEventRequest`, and the `EventAdminDetail` / `EventAdminList` read models.
  - `@ds/db` — the `events` + `event_speakers` tables and the
    `event_lifecycle_state` enum (Drizzle) + migration.
  - `@ds/api` — `POST /v1/admin/events` (`CreateEvent`, multipart JSON + program
    PDF), `GET /v1/admin/events` (`EventAdminList`), `GET /v1/admin/events/:id`
    (`EventAdminDetail`), all classified `authenticated` / `platform_admin` /
    `fast-path` (EARS-8); plus a new object-storage module (S3/MinIO adapter +
    in-memory fake) for the program-PDF binary.

- [#626](https://github.com/doctor-school/ds-platform/pull/626) [`1b80b39`](https://github.com/doctor-school/ds-platform/commit/1b80b39a7e69c490425d96fd0eedab1bb63d24e7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 007 EARS-2 — edit event + replaceable program PDF (current file served)

  Lands the edit handler of the Webinars event admin (feature 007, EARS-2 + EARS-8):

  - `@ds/schemas` — `UpdateEventRequest`, the **partial** edit contract: every
    field optional with **no default** (an omitted key leaves the stored value;
    `partnerRef: null` explicitly clears it), and the lifecycle `state` is not a
    field of the edit contract — an edit can never smuggle a state reversal.
  - `@ds/api` — `PATCH /v1/admin/events/:id` (`UpdateEvent`), classified
    `authenticated` / `platform_admin` / `fast-path` (EARS-8). Edits an event's
    authored fields at any **pre-archive** state; when a replacement `programPdf`
    rides the same multipart request the stored object reference is **superseded**
    (a fresh, event-scoped key) so the 004 public page serves the **current** file
    and the superseded file is no longer served. The operator never has to
    unpublish to correct a detail — an edit is not a state reversal (the PRD names
    no `published → draft`). An edit to an `archived` event is a 409, an unknown id
    a 404, a malformed field a 400; on any refusal the aggregate is untouched. Like
    create it owes no `audit_ledger` row (that obligation attaches to the lifecycle
    transitions, EARS-4/5/6).

  The admin edit **form** (stock Refine, incl. the PDF re-upload affordance) + its
  browser E2E are the integration slice ([#595](https://github.com/doctor-school/ds-platform/issues/595)); this handler ships the backend
  command + its Vitest e2e/unit.

- [#618](https://github.com/doctor-school/ds-platform/pull/618) [`c99ba53`](https://github.com/doctor-school/ds-platform/commit/c99ba534eb7b7e3b1816b43baa7b645edec98550) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 007 EARS-3 — ConfigureStream (closed provider enum + embed reference)

  Lands the stream-config handler of the Webinars event admin (feature 007, EARS-3 + EARS-8):

  - `@ds/schemas` — the shared stream-config contracts: the closed
    `STREAM_PROVIDERS` enum (`rutube | youtube`), `ConfigureStreamRequest`, and the
    produced `StreamConfig` read model the 006 room consumes; `EventAdminDetail`
    now carries `streamConfig` (`null` until configured).
  - `@ds/db` — the `stream_config` table (one row per event, `event_id` PK) and the
    `stream_provider` Postgres enum (Drizzle) + migration.
  - `@ds/api` — `PUT /v1/admin/events/:id/stream` (`ConfigureStream`), classified
    `authenticated` / `platform_admin` / `fast-path` (EARS-8). The provider is an
    explicit member of the closed enum (an unknown provider is a 400 with no config
    recorded — never a URL to be sniffed); the write is an idempotent upsert so a
    wrong reference is correctable while `published` with no state reversal;
    configuring outside the `draft`/`published` pre-air window is a 409.

  The admin stream-config **form** (stock Refine) + its browser E2E are the
  integration slice ([#595](https://github.com/doctor-school/ds-platform/issues/595)); this handler ships the backend command + its Vitest
  e2e/unit.

- [#605](https://github.com/doctor-school/ds-platform/pull/605) [`074d2e7`](https://github.com/doctor-school/ds-platform/commit/074d2e78c828fe86687c31038ed61e7285e681d9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 007 EARS-7 — single closed-set lifecycle state machine (server-enforced guard)

  Lands the heart of the Webinars event admin (feature 007, EARS-7 + EARS-8): the
  single `EventLifecycleState` state machine with a server-enforced closed
  transition set, built on the `LIFECYCLE_TRANSITIONS` SSOT shipped by EARS-1.

  - `@ds/schemas` — the closed-set guard predicate `canTransition(from, to)` (the
    single source the read-side `validTransitions` and the server guard both derive
    from) and the `TransitionEventRequest` command body (`{ to }`, constrained to
    the closed lifecycle enum).
  - `@ds/api` — `POST /v1/admin/events/:id/transition` (`platform_admin` /
    fast-path, EARS-8): applies a move only if it is one of the four legal forward
    transitions `draft→published→live→ended→archived`; every invalid jump (a
    skip-forward, any backward move, reopening `archived`, the `published→draft`
    unpublish the PRD names none, or a self-transition) is refused server-side with
    a 409 state conflict and the state is never mutated; a target outside the
    closed enum is a 400. The bare guarded transition every named command
    (EARS-4/5/6) runs through — those layer their product side-effects + audit rows
    on top.

  The named transition commands (publish / open / close / archive) with their
  side-effects + `audit_ledger` rows, and the stock-Refine admin lifecycle actions

  - browser E2E, are sibling handlers (EARS-4/5/6, integration slice [#595](https://github.com/doctor-school/ds-platform/issues/595)).

- [#649](https://github.com/doctor-school/ds-platform/pull/649) [`bac9f1e`](https://github.com/doctor-school/ds-platform/commit/bac9f1eaceca4fb20da17b4e1bdba5fe8effdd66) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 005 EARS-6 — «мои события» Предстоящие tab + `MyEvents` read model

  The portal account gains a «мои события» surface (the **Предстоящие** tab of
  `my-events.dc.html`) listing the authenticated doctor's registered **upcoming**
  events, closing the legacy "registered but can't find it" gap (feature 005,
  EARS-6; realizes US-4). Carries the EARS-10 (authz), EARS-11 (МСК), EARS-13
  (canvas fidelity) cross-cutting ACs.

  - `@ds/schemas` — the `MyEventItem` / `MyEvents` DTOs: the caller's registered
    upcoming events, each `{ eventId, slug, title, school, startsAt, state }`,
    `state` constrained to the `published`/`live` registrable set.
  - `@ds/api` — the `MyEvents` read model: `GET /v1/me/events`,
    **`doctor_guest`-authenticated** (EARS-10), returning the caller's registered
    `published`/`live` events (future or currently airing, `starts_at ≥ now −
AIR_WINDOW_MS` — mirroring the 004 upcoming listing), ordered **nearest
    `startsAt` first**. Returns ONLY the caller's own registrations; `ended`/
    `archived` and other doctors' registrations are absent. An empty result is a
    valid `[]`. The endpoint-authz matrix carries the new classified route.
  - `@ds/portal` — the «мои события» page at `/account/events` (SSR, authenticated;
    a guest is redirected to login). Day-grouped, nearest-first, each row the
    reused `@ds/design-system` `WebinarCard` unit (built to the canvas geometry:
    2px borders, `6px 6px 0` shadow, time plate) linking to `/webinars/:slug`, with
    date/time in `Europe/Moscow` labeled **МСК** (EARS-11) and the canvas
    empty-state when the list is empty. Copy resolves through the message catalog
    (EARS-12); DS tokens only (EARS-13). Wave-1 cut: the Записи / Сертификаты tabs
    and the specialty filter are a named deferral — not built.

- [#680](https://github.com/doctor-school/ds-platform/pull/680) [`da579b0`](https://github.com/doctor-school/ds-platform/commit/da579b0450b90ea48e40c37f5c7051b3e32e6f75) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 006 EARS-2 — room composition + embed player from the explicit provider enum.

  - `@ds/schemas`: `RoomConfigSchema` gains the additive, nullable `stream`
    (`{ provider, embedRef } | null`) reusing the `StreamConfig` SSOT — the
    server-produced embed source the room instantiates the player from. A gated
    caller for a `live` event with no/unknown stream config still receives a grant
    with `stream: null` (the truthful "stream unavailable" room state); the provider
    is read from the closed enum, never URL-sniffed.
  - `@ds/design-system`: new `WebinarRoomLayout` primitive — the neo-brutalist room
    composition shell to the `webinar-room.dc.html` geometry (desktop `1fr 400px`
    player + chat aside; mobile full-bleed player + Чат / О эфире tabs).

- [#606](https://github.com/doctor-school/ds-platform/pull/606) [`c959008`](https://github.com/doctor-school/ds-platform/commit/c9590083f62c08b274311dbfe101ba914425d873) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 004 EARS-1 — public event-page read endpoint + portal SSR shell

  Adds the read side of the Webinars public surface: `GET /v1/public/events/:idOrSlug`
  (NestJS, classified **public** in the endpoint-authz matrix — no auth, no cookie)
  returning the publish-safe `PublicEventPage` projection (an allow-list — no
  operator/commercial fields, no registrant PII), resolving by slug or id;
  `published`/`live`/`ended`/`archived` → 200, `draft`/unknown → 404. Plus the
  server-rendered portal `/webinars/:slug` route shell (complete HTML for an
  unauthenticated recipient, no client soft-wall) and a shared МСК time formatter.
  Read against seeded fixture events until feature 007 delivers authoring/transitions
  (tracked seam, parent [#549](https://github.com/doctor-school/ds-platform/issues/549)). Full content layout, CTA, listing, and lifecycle swap
  are sibling handlers.

- [#613](https://github.com/doctor-school/ds-platform/pull/613) [`9d5fc7c`](https://github.com/doctor-school/ds-platform/commit/9d5fc7c14cc44a0e4db071329e8581ddc3d5a211) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 004 EARS-7 — upcoming-broadcasts listing endpoint + day-grouped portal route

  Adds the listing side of the Webinars public surface: `GET /v1/public/events?upcoming`
  (NestJS, classified **public** in the endpoint-authz matrix — no auth, no cookie)
  returning the thin publish-safe `UpcomingBroadcastCard[]` projection (an allow-list —
  name-only speakers, no operator/commercial fields, no registrant PII) filtered to
  `published`/`live` events at or after the air-window cutoff, ordered nearest air date
  first; an empty result is a valid `200 []` (EARS-11). Plus the server-rendered portal
  `/webinars` route — a day-grouped nearest-first list built to the §09 canvas rhythm
  (full-bleed day band on mobile, label + rule on desktop) with the canvas empty-state
  when the projection is empty. Wave-1 minimal cut — no facets, week-paging, month view,
  or search. Cards are the minimal shell (time · МСК · live signal · school · title,
  linking to the event page); the full webinar-card choose-set is sibling EARS-8 ([#557](https://github.com/doctor-school/ds-platform/issues/557)).
  Read against seeded fixture events until feature 007 delivers authoring/transitions
  (tracked seam, parent [#549](https://github.com/doctor-school/ds-platform/issues/549)).

## 0.9.0

### Minor Changes

- [#481](https://github.com/doctor-school/ds-platform/pull/481) [`88514b6`](https://github.com/doctor-school/ds-platform/commit/88514b60c93d47805dcc71539e84f89f8b2edda8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add an optional `version` field to `HealthResponseSchema` — the deployed commit
  SHA the api reports at `GET /v1/health` (sourced from the `DEPLOY_SHA` env baked
  into the container by `pnpm deploy:prod`, DSO-127). Additive and optional: unset
  in local dev / tests where no deploy stamped a SHA.

## 0.8.0

### Minor Changes

- [#321](https://github.com/doctor-school/ds-platform/pull/321) [`0c679fa`](https://github.com/doctor-school/ds-platform/commit/0c679faae7a1639341a575638316064c7592cb56) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Resend registration verification code ([#319](https://github.com/doctor-school/ds-platform/issues/319), EARS-25): `POST /v1/auth/verify/resend`.

  - **New endpoint** — `POST /v1/auth/verify/resend` takes `{ identifier }` (the email) and re-issues the Zitadel `otp_email` registration verification code **enumeration-safely**: a code is re-issued only for an existing, **unverified** registrant; an unknown identifier or an already-verified one is a silent no-op with an identical ack (`resend_requested`), status, and timing (EARS-16). It is `@Public @RateLimited @TimingEqualized @BotProtected("verify-resend")` like the other abuse-prone unauthenticated surfaces, and appends an `otp.sent` ledger row (EARS-18) only when a code is actually issued — so the ledger is not itself an existence oracle. Lets a registrant whose first code did not arrive re-request it from the existence-agnostic `/verify` screen (EARS-24) without re-typing the password.
  - **New `@ds/schemas` exports** — `VerifyResendRequestSchema` / `VerifyResendRequest` and `VerifyResendResponseSchema` / `VerifyResendResponse` (loose `{ identifier }` contract, like `PasswordResetRequestSchema`).
  - **New IdP port method** — `IdpClient.resendEmailVerification(identifier)` resolves the identifier → Zitadel `sub` internally (mirroring `requestPasswordReset` / `requestEmailOtp`) and re-issues the code only for an existing, unverified registrant, returning a server-side boolean that drives the ledger decision (never reflected into the response). The pre-existing `requestEmailVerification(sub)` is not reused directly because it takes a resolved `sub`, whereas this endpoint receives a raw identifier and the port carries no other targeted lookup.

## 0.7.0

### Minor Changes

- [#201](https://github.com/doctor-school/ds-platform/pull/201) [`1e45957`](https://github.com/doctor-school/ds-platform/commit/1e45957ac70d20c67b80b7f612d85d8421fafb67) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Localize the creation-password complexity error to RU and validate auth forms on blur ([#200](https://github.com/doctor-school/ds-platform/issues/200), 003).

  `@ds/schemas` now exports `NEW_PASSWORD_COMPLEXITY`, the bare creation-password
  complexity regex, as the single SSOT for the pattern. `NewPasswordSchema` is
  rebuilt from it and keeps its deliberately-generic English DTO message unchanged
  (no API behavior change). The portal's `NewPasswordFieldSchema` composes the regex
  **without** a message so the localized resolver maps the resulting `invalid_format`
  issue to the RU `errors.validation.passwordComplexity` copy — in zod v4 a
  schema-level message would otherwise outrank the contextual error map and leak
  English on `/register` and `/reset`.

  `/register` and `/reset` (complete step) now resolve from portal-composed,
  channel-specific schemas built from the field primitives (mirroring the existing
  OTP-login pattern) instead of the request schemas; the submitted body and the API
  contract are unchanged. All auth forms run in `mode: "onTouched"` so a malformed
  email/phone/password is flagged on blur, before submit.

- [#199](https://github.com/doctor-school/ds-platform/pull/199) [`a381363`](https://github.com/doctor-school/ds-platform/commit/a38136342b366df2dcbac73f674e8f806cd3b6e9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(portal): [#197](https://github.com/doctor-school/ds-platform/issues/197) enforce field validation/mask by construction — semantic field primitives + ESLint gate (003)

  Portal auth forms were assembled from raw design-system `<Input>` + a per-form
  loose resolver, so validation/mask was hand-wired field-by-field and easy to
  forget — the root cause of the live defects [#192](https://github.com/doctor-school/ds-platform/issues/192) (`/login` identifier) and [#196](https://github.com/doctor-school/ds-platform/issues/196)
  (`/reset` identifier). This lands the enforced-by-construction layer of EARS-22
  (003 design §8.2):

  - **Five semantic field primitives** (`apps/portal/components/fields`):
    `EmailField`, `PhoneField`, `OtpField`, `PasswordField`, and `IdentifierField`
    (the email-or-phone union box). Each bakes in validation + (where relevant) the
    E.164 phone mask + a11y + RU copy and co-locates its zod resolver fragment, so
    no per-call wiring. The loose `@ds/schemas` request contracts are unchanged.
  - **A custom ESLint gate** (`local/no-raw-auth-field-input`) that makes a raw
    credential `<Input>` — or a hand-rolled native `<input>` — impossible to render
    on the auth surfaces; the field must come from the primitives. Rides the
    existing `lint` CI job.
  - **All auth surfaces migrated** with behavior preserved ([#192](https://github.com/doctor-school/ds-platform/issues/192)/[#175](https://github.com/doctor-school/ds-platform/issues/175) intact), and
    **/reset identifier now validated + masked-aware** — the [#196](https://github.com/doctor-school/ds-platform/issues/196) fix.
  - **`@ds/schemas`** now exports the creation-password fragment as
    `NewPasswordSchema` (was a private `NewPassword`), so the portal composes the
    complexity baseline from the SSOT instead of re-declaring the regex — additive,
    the request schemas are unchanged.

## 0.6.0

### Minor Changes

- [#152](https://github.com/doctor-school/ds-platform/pull/152) [`2f56c78`](https://github.com/doctor-school/ds-platform/commit/2f56c7853f670808fb50033f7821201bb2197162) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(schemas): [#147](https://github.com/doctor-school/ds-platform/issues/147) raise creation password contract to mirror Zitadel policy

  The `@ds/schemas` creation-password contract was weaker than the live Zitadel
  default complexity policy (`min8 + upper/lower/digit/symbol`), so a registrant
  could pass schema validation with a password Zitadel rejects (400 inside
  `createUser`) — a divergence that was neither aligned nor enumeration-checked.

  `@ds/schemas`: a new `NewPassword` (creation) schema adds the four-class
  complexity requirement and applies it to `RegisterRequest.password` and
  `PasswordResetCompleteRequest.newPassword`, mirroring the Zitadel default as a
  **baseline, not a ceiling** (Zitadel remains the credential authority and may be
  configured stricter). `LoginPassword` (login) stays permissive — no complexity —
  so legacy credentials that predate the policy can still authenticate. This is a
  consumer-visible contract tightening (a password that previously validated may
  now be rejected), hence a pre-1.0 minor bump.

  `@ds/api`: closes the enumeration-safe residual race where a live Zitadel
  configured stricter than baseline 400s inside `createUser`. The adapter raises a
  typed `IdpPasswordPolicyError` only on a password/complexity 400 (any other 4xx
  stays opaque → 500, fail-closed), and `AuthService.register` maps it to a generic
  **422** identical regardless of account existence — never a 500, never an oracle.
  The existing 409→`alreadyExisted` enumeration hinge is untouched.

- [#129](https://github.com/doctor-school/ds-platform/pull/129) [`6109639`](https://github.com/doctor-school/ds-platform/commit/610963971ea88b65796b80b59a571e92def6d9ca) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(api): [#87](https://github.com/doctor-school/ds-platform/issues/87) passwordless login — email-OTP + SMS-OTP + SMS budget (003 F3)

  Implements EARS-6 (email-OTP login via Zitadel `otp_email`), EARS-7 (SMS-OTP
  login via `otp_sms`), and EARS-14 (SMS toll-fraud budget circuit-breaker), per
  003-design §2/§6/§10 and ADR-0001 §4/§7. Both OTP variants converge on the F2
  session-establishment step (`SessionService.establish`), so the `__Host-`
  cookie / token logic exists exactly once across every login variant.

  `@ds/api`: extends the `IdpClient` port with `requestEmailOtp` /
  `loginWithEmailOtp` / `requestSmsOtp` / `loginWithSmsOtp` (the verify methods
  return a checked `IdpSession`, the same shape `passwordLogin` yields; fake is
  fully exercised, the Zitadel adapter carries them as documented design-§11
  integration seams alongside the existing token-exchange seam). Adds a
  `SmsBudgetService` — four fixed-window counters (per-phone 3/h, per-IP 10/h,
  per-ASN 100/h, global daily ≤2000) that gate before the provider send and refuse
  fail-closed with a generic throttled response, consuming nothing on refusal. New
  public routes `POST /v1/auth/login/otp/request` and `POST /v1/auth/login/otp`
  (channel discriminator; SMS request budget-gated, ASN from the edge `x-asn`
  header). Enumeration-safe throughout (EARS-16): unknown identifier and
  wrong/expired code are indistinguishable; budget refusals leak no threshold.

  `@ds/schemas`: adds the `OtpChannel`, `OtpRequest` / `OtpRequestResponse`
  (`otp_sent`) and `OtpVerify` contracts (verify reuses the `authenticated`
  `LoginResponse`).

## 0.5.0

### Minor Changes

- [#127](https://github.com/doctor-school/ds-platform/pull/127) [`cad6ad3`](https://github.com/doctor-school/ds-platform/commit/cad6ad3c7d1297ecc5a2e05a37d4b2d4b161b9ab) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(api): [#89](https://github.com/doctor-school/ds-platform/issues/89) password reset (003 F5)

  Implements EARS-11 (enumeration-resistant reset initiate → Zitadel
  forgot-password code flow; identical response whether or not the identifier
  exists) and EARS-12 (complete → IdP sets the new password against the reset
  code, every existing session of the subject is revoked, `PasswordResetCompleted`
  emitted), per 003-design §6/§10 and ADR-0001 §6/§7.

  `@ds/api`: `IdpClient.requestPasswordReset` / `completePasswordReset` (fake +
  Zitadel User v2 adapter, both enumeration-safe / fail-closed), a new
  `SessionStore.deleteBySub` global-revocation primitive backed by a `sub → sids`
  index (in-memory + Redis), `SessionService.revokeAllForSub`, and the public
  `POST /v1/auth/password/reset` (`@BotProtected`) + `POST
/v1/auth/password/reset/complete` routes.

  `@ds/schemas`: adds the `PasswordResetRequest`/`PasswordResetResponse`
  (`reset_requested`) and `PasswordResetCompleteRequest`/`PasswordResetCompleteResponse`
  (`reset_completed`) contracts.

- [#125](https://github.com/doctor-school/ds-platform/pull/125) [`03d5d2e`](https://github.com/doctor-school/ds-platform/commit/03d5d2e79ffc84f13b88eac2e34c043e0b3ee294) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(api): [#88](https://github.com/doctor-school/ds-platform/issues/88) session refresh rotation + logout (003 F4)

  Implements EARS-9 (single-use refresh rotation; RFC-6819 reuse → chain
  invalidation + session revoke + `RefreshReuseDetected`) and EARS-10 (logout →
  server-side session DELETE + `__Host-` cookie cleared + `SessionRevoked`), per
  003-design §3 and ADR-0001 §6/§7.

  `@ds/api`: `IdpClient.refreshTokens` (IdP-owned reuse detection), `SessionStore`
  `rotate` + `delete`, `SessionService.refresh` / `.logout`, an `AuthAuditLog`
  seam (`AUTH_AUDIT`, in-memory until the F6 durable writer), and the
  `doctor_guest`-protected `POST /v1/auth/refresh` + `POST /v1/auth/logout` routes.

  `@ds/schemas`: adds the token-free `RefreshResponse` (`refreshed`) and
  `LogoutResponse` (`logged_out`) contracts.

## 0.4.0

### Minor Changes

- [#123](https://github.com/doctor-school/ds-platform/pull/123) [`2db1879`](https://github.com/doctor-school/ds-platform/commit/2db18796e2db751abe31c1f5287c9400fb9e3f84) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(api): [#86](https://github.com/doctor-school/ds-platform/issues/86) password login + BFF session establishment + token exchange (003 F2)

  Implements EARS-5 (password login) and EARS-8 (BFF session over a `__Host-`
  cookie) — the single session-establishment step every login variant converges on
  (design §3/§6).

  `@ds/schemas`: adds the `LoginRequest` / `LoginResponse` contracts (single
  `identifier` box, token-free response) and `SessionClaims` (the principal subset
  `sub, roles[], mfa` the BFF surfaces).

  `@ds/api`:
  - Extends the `IdpClient` port with `passwordLogin` (Zitadel Session v2 check;
    unknown-identifier and wrong-password are indistinguishable, EARS-16; the
    native lockout counter increments on the IdP side, EARS-15) and
    `exchangeSessionForTokens` (OIDC exchange → access JWT + opaque rotating
    refresh + principal claims). The in-memory fake implements both; the real
    Zitadel adapter implements the session check and fails closed on the
    OIDC exchange until the per-recipe OIDC app config is plumbed (design §11).
  - Adds a `SessionStore` port (server-side `ActiveSession`, design §3) with an
    in-memory fake (default / CI binding) and a Redis adapter bound only when
    `REDIS_URL` is set (the production binding, ADR-0001 §6) — mirroring the IdP
    fake/real split so the suite runs without a live Redis.
  - `SessionService` establishes the session: OIDC exchange → fresh `sid` →
    server-side record (tokens never leave the BFF) → `__Host-` HttpOnly+Secure+
    SameSite=Lax cookie with a fingerprint (`hash(UA + IP/24 + accept-language)`).
  - `POST /v1/auth/login` (public) sets the cookie and returns a token-free body;
    failures are a single generic 401 (EARS-16). `GET /v1/auth/session`
    (`doctor_guest`-protected, design §7.2) returns the principal claims.
  - A Fastify `onRequest` hook populates the request subject the global `AuthzGuard`
    reads — the authentication seam left open in `authz.guard.ts` — rejecting a
    cookie whose re-derived fingerprint diverges from the bound one.

  The login captcha-after-N-failures policy (EARS-17 login surface) and refresh
  rotation / logout (EARS-9/10) are owned by F6 ([#90](https://github.com/doctor-school/ds-platform/issues/90)) and F4 ([#88](https://github.com/doctor-school/ds-platform/issues/88)). Closes [#86](https://github.com/doctor-school/ds-platform/issues/86).

## 0.3.0

### Minor Changes

- [#120](https://github.com/doctor-school/ds-platform/pull/120) [`6e7bd0c`](https://github.com/doctor-school/ds-platform/commit/6e7bd0c30e98f04fe0ccd9f3c93b4f3067006a2e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(api): [#85](https://github.com/doctor-school/ds-platform/issues/85) registration + verification + consent + mirror sync (003 F1, EARS-1,2,3,4,19,20)

  The first functional slice of the 003 auth vertical. `@ds/api` gains an `auth`
  module (the BFF over Zitadel, design §1/§2): self-service registration with
  email+password or phone+password (EARS-1/2), a consent gate that records the
  accepted per-purpose versions atomically with the `doctor_guest` mirror row and
  refuses any PD-bearing row without consent (EARS-20), email/SMS OTP verification
  that flips the mirror `*_verified` flag (EARS-3/4), and a Zitadel Action webhook
  plus reconciliation sweep that upsert the mirror and ensure the role grant
  (EARS-19). Register/verify responses are enumeration-resistant — an existing
  identifier yields the identical response with no duplicate account (EARS-16) —
  and registration is `@BotProtected` (EARS-17 mechanism from [#84](https://github.com/doctor-school/ds-platform/issues/84)).

  Every credential operation is delegated to Zitadel through a new `IdpClient`
  port (design §2 native-vs-custom boundary): `apps/api` hashes no password,
  generates no code, and verifies none itself. The port is bound to the real
  `ZitadelIdpClient` (User v2 API) when a service token is configured and to an
  in-memory fake otherwise, so the cascade runs end-to-end against a real Postgres
  without a live IdP. `@ds/schemas` gains the F1 request/response contracts.
  Audit-ledger emission (EARS-18) and the periodic reconcile schedule remain
  documented seams for F6. Closes [#85](https://github.com/doctor-school/ds-platform/issues/85).

## 0.2.0

### Minor Changes

- [#62](https://github.com/doctor-school/ds-platform/pull/62) [`275d575`](https://github.com/doctor-school/ds-platform/commit/275d575a0a5878c8a077146971b6e4cc7ce88d11) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(api): GET /v1/ready with Postgres + pgvector probes

  Adds a readiness endpoint that probes Postgres (`SELECT 1`) and the pgvector
  extension (`to_regtype('vector')`) via `Promise.allSettled`, returning a
  Zod-validated body (HTTP 200 when both pass, HTTP 503 — same shape — when any
  probe fails). `@ds/schemas` gains `ReadinessResponseSchema` + `CheckStatusSchema`
  (reusable building block for future Redis/MinIO/Centrifugo probes). Closes [#60](https://github.com/doctor-school/ds-platform/issues/60).

## 0.1.0

### Minor Changes

- [#9](https://github.com/doctor-school/ds-platform/pull/9) [`1fa06ec`](https://github.com/doctor-school/ds-platform/commit/1fa06eccfbb41aae1b0de016f2012874b07a3f9e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Bootstrap `apps/api` (NestJS 11 + Fastify + nestjs-zod, ESM, Node 22) with the first endpoint `GET /v1/health` returning `{ status: 'ok', uptime, timestamp }` via `VersioningType.URI`. Bootstrap `packages/schemas` from stub to host `HealthResponseSchema` — the first Zod entry in the API SSOT (ADR-0002 §3, ADR-0006 §6.2).
