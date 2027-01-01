# @ds/api

## 5.0.0

### Major Changes

- [#4715](https://github.com/doctor-school/ds-platform/pull/4715) [`0731e61`](https://github.com/doctor-school/ds-platform/commit/0731e61b027ae12c89aa9f0201a440b9fd41cb6f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 030 EARS-4/5/7 ([#3504](https://github.com/doctor-school/ds-platform/issues/3504)): BREAKING — a project↔organisation link create now requires `roleId`. A link now carries the role the organisation plays in the project and an optional note. `POST /v1/admin/project-partners` requires `roleId` (one of the organisation's active 032 roles — otherwise 400 `VALIDATION_FAILED` on `roleId`) and takes `note` (trimmed, up to 160 characters); `PATCH` re-roles a link and edits or clears its note; the admin detail carries `roleId`, `roleTitle` and `note`. New `GET` / `PUT /v1/admin/projects/order` («Порядок показа»): every non-retired project in display order with the order's ETag; a save stores the whole order in one write under `If-Match` (stale → 412 `PRECONDITION_FAILED`), and a created or restored project goes last. Admin: the project's «Организации» tab adds and edits a link through one dialog (organisation, its role, a note, the «Инвестор проекта» mark) with every refusal on its field, and the new «Порядок показа» screen, reached from the project list, moves projects up and down and saves the whole order, refusing a stale save with «Обновить».

- [#2711](https://github.com/doctor-school/ds-platform/pull/2711) [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Events storefront wave 2 ([#2028](https://github.com/doctor-school/ds-platform/issues/2028)), the read contract of the one feed view on both hosts: `GET /v1/public/events?timeframe=…` accepts the horizon `from`/`to` of the one listing codec and echoes `horizon { from, to, nextTo, nextFrom, remaining, nextBatch }`; a read stating neither a bound nor a cursor page (`cursor` / `limit`) is the horizon read of the tense's default extent, so the bare «Будущие» and «Прошедшие» reads offer «Показать ещё». The cursor page stays for a read that states `cursor` or `limit` and never combines with a horizon. Every Academy listing card carries its event `kind`, attendance `format` and the colleagues' `signUpCount`; the listing `counts` gain `upcomingSchools`, the distinct schools among the upcoming listing-eligible events («N эфиров · M школ»). The new `GET /v1/public/events/live` serves the Academy «Идёт сейчас» from the one live resolution the doctor host uses.

  The doctor feed `GET /v1/storefront/doctor/events` selects each tense by lifecycle, as the Academy listing does: «Будущие» = published and live events, soonest first; «Прошедшие» = ended and archived events, newest first. Both feed reads carry `nextFrom` («Прошедшие» widens backward), `remaining` (the M of «Показать ещё N из M») and `nextBatch` (the N — the events the next widening step adds). «Прошедшие» has no age floor — «Показать ещё» walks back to the oldest archived event, and a requested `from` older than every matching event is echoed clamped to that event's day. «Будущие» reaches at most a year ahead of today. Every horizon response carries at most 500 events in whole days: a larger extent keeps the days next to the edge «Показать ещё» advances — the oldest («Прошедшие») / farthest («Будущие») — and echoes the moved opposite bound (`to` / `from`), so the next «Показать ещё» URL carries both returned bounds and slides the window; every step brings new events until nothing lies beyond. A doctor feed card of an ended event carries the same 014 `recording` projection as the Academy past card, and the projection gains `durationSec`, the primary cut's length.

  **Breaking:**

  - `@ds/api` / `@ds/api-client`: `GET /v1/storefront/doctor/events/live` returns a list of strips (`[]` when nothing is live) instead of one strip or `null`; `GET /v1/storefront/doctor/events` no longer returns today's ended events under «Будущие» or today's not-yet-ended ones under «Прошедшие»; a bare `GET /v1/public/events?timeframe=…` returns the horizon page, not the first 20-card cursor page (send `limit` for a cursor page).
  - `@ds/schemas`: `DoctorEventsLiveStripSchema`, `DoctorEventsLiveReadSchema`, the `DoctorEventsLive*` types and `DOCTOR_EVENTS_LIVE_REFRESH_SECONDS` are removed; `UpcomingBroadcastCardSchema` requires `kind`, `format` and `signUpCount`; `DoctorEventsFeedSchema` and the listing `horizon` require `nextBatch`; `RecordingProjectionSchema` requires `durationSec`; `PublicEventListingQuerySchema.limit` has no default.

- [#5137](https://github.com/doctor-school/ds-platform/pull/5137) [`8b3abd4`](https://github.com/doctor-school/ds-platform/commit/8b3abd4e224326a56958b0e8fb3a49f8465b1f3d) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#2612](https://github.com/doctor-school/ds-platform/issues/2612) (ADR-0016 design §2.17): an event of the audience `doctors` names its specialties by an ordered link to the closed Минздрав book, one of them primary, instead of typed text. Migration 0119 adds `event_specialties` and carries the texts of the events for doctors: by name or code, `Orthobiology` as «Травматология и ортопедия»; a text with no match stays in `events.specialties` and is reported by a WARNING with the event id. The doctor's feed, month grid and counts, «Идёт сейчас», the specialty feed and the split of the sign-ups take an event by this link or by its directions, so nothing visible before disappears. An event of the audience `experts` keeps its text labels, now «Для кого» in the form.

  `specialtyLinks` is new in `CreateEventRequestSchema`, `UpdateEventRequestSchema`, `LegacyBroadcastCreateBodySchema` and `EventAdminDetailSchema`. `specialties` of the public reads keeps its shape.

  **Breaking (`@ds/api`):** the admin event writes refuse a non-empty `specialties` on an event for `doctors` with a 400 on that field.

- [#2797](https://github.com/doctor-school/ds-platform/pull/2797) [`0d8d973`](https://github.com/doctor-school/ds-platform/commit/0d8d973b1e42c3ec60635d8856c1f65dc2085265) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-29/36, 046 EARS-28 ([#2770](https://github.com/doctor-school/ds-platform/issues/2770)): the admin shows every congress contact phone in one format built from its normalised E.164 value — a Russian number as `+7 (XXX) XXX-XX-XX`, any other as plain `+<digits>` — in the roster, the participant card and the 046 submission card, so one number typed two ways never reads two ways. The typed phone stays stored but is no longer displayed.

  **Breaking (`@ds/api`, `@ds/schemas`):** changed field semantics — `phone` on `CongressRosterRow`, `CongressParticipantCard` and `CongressSubmissionCard.submitter` now carries the normalised E.164 value instead of the phone exactly as typed (field names and shapes unchanged). `@ds/schemas` also adds `formatContactPhone`. `@ds/admin` (minor): the three surfaces render the phone through it.

- [#2869](https://github.com/doctor-school/ds-platform/pull/2869) [`65af6b1`](https://github.com/doctor-school/ds-platform/commit/65af6b1b8c7490cb0982233a3c41fa4bf0009da1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-28 / 019 EARS-7, EARS-17 (Amendment — 2026-10-13, owner decision «Даже если вид снят с публикации, это не повод его исключать из фильтров.»): a retired event kind stays a storefront filter value. `@ds/api`: `GET /v1/public/event-kinds` now serves published and retired kinds (same `{ id, slug, title }`, no status, never a draft), and the doctor feed's kind facet offers a retired kind under its title while its events are in the reading — breaking for any consumer that read the list as «published only». `@ds/design-system`: `EventsFilterOptions` gains the optional `appliedNames`, so an applied «Формат» / «Вид события» value the reading does not offer stays a selected, removable chip under the name the host gives it. Behaviour change for a host that passes no `appliedNames`: such an applied value is now drawn as a chip labelled by its raw id (before: no chip, yet counted), and a chip facet with no options now renders while it has an applied value. `@ds/events-storefront`: an applied kind is always named by its title from the public dictionary (panel and empty state); a kind slug the dictionary does not carry is dropped before any read, like a format outside the fixed set; adds `fetchEventKindTitles` (`null` on a failed read), `KindTitle`, `withKnownKinds`; `FacetColumn`, `FeedSection` and `MonthView` take the required `kinds` dictionary.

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

- [#4642](https://github.com/doctor-school/ds-platform/pull/4642) [`71828f2`](https://github.com/doctor-school/ds-platform/commit/71828f201f4c381ffd8ab4f461d8bb532efd389d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.20 ([#4604](https://github.com/doctor-school/ds-platform/issues/4604)): the old-platform migration's provenance tables — `migration_crosswalk` (one row per source record, unique by source system, entity and id), `merge_log` (reversible merges of two person or expert rows, made by a migration run or a reviewer) and `value_crosswalk` (old reference-field strings matched to the reference books, with a review status), migration 0089. Expand step of `old_platform_people`: the shipped old ids, source date and run times are copied into `migration_crosswalk`, one row per old record of a person, each with its own last change; the old columns stay, unread and unwritten, until a following release drops them. Breaking: the consent source values are renamed in place to the evidence kinds — `form-registrant` → `form-checkbox`, `bulk-2023` → `no-evidence` — in the `old_platform_consent_source` enum.

- [#4971](https://github.com/doctor-school/ds-platform/pull/4971) [`489038a`](https://github.com/doctor-school/ds-platform/commit/489038adcfd20bbd956bbb966d68a2f93980014e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-17 ([#4609](https://github.com/doctor-school/ds-platform/issues/4609)): the column `events.partner_ref` leaves the database, and with it the partner names as they were typed (the audit ledger keeps the ones it recorded); the partners themselves are the event's organisation links, which migration 0103 made from those names. The `agent_ro` manifest no longer lists the column.

  **Breaking:** an API release that still declares the column cannot run on this schema: its every read of `events` names it.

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

- [#4534](https://github.com/doctor-school/ds-platform/pull/4534) [`b7b2f39`](https://github.com/doctor-school/ds-platform/commit/b7b2f3979a63ec6f923b09811473916cba2728b9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 004 EARS-20 ([#4434](https://github.com/doctor-school/ds-platform/issues/4434)): the public page of a `cancelled` event answers by the state it left. One cancelled from `draft` stays not-found on both hosts (`GET /v1/public/events/:idOrSlug`, `GET /v1/storefront/doctor/events/:idOrSlug`), indistinguishable from a non-existent event, and so do its speakers, projects and directions reads. One cancelled from `published` answers 200 with `state: "cancelled"` and `cancellation: { publicText, replacement }` — the replacement's slug, title and start only while the replacement is `published`, `live` or `ended` (007 EARS-23), so a hidden, archived, draft or cancelled replacement is not named; never the reason category or the left state. Every other page carries `cancellation: null`.

  The event page's hero badge reads «Отменено» for a cancelled event; the full cancelled render (notice, public text, replacement) is 020 EARS-30.

- [#4531](https://github.com/doctor-school/ds-platform/pull/4531) [`3e5d784`](https://github.com/doctor-school/ds-platform/commit/3e5d7841bb990d843bea6bc868f6ac01d67557e5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 004 EARS-21 ([#4435](https://github.com/doctor-school/ds-platform/issues/4435)): an event cancelled after it was published keeps its slot on the date-ordered public lists of both storefronts — the Academy and doctor feeds, the month grid, dot grid and day agenda, and the project/direction event lists — marked «Отменено» with the shared `WebinarCard` cancelled look (badge inside the time plate, struck time, muted card, no participation signal). An event cancelled as a draft stays non-public. Cancelled events are excluded from the live and past sets, the home and specialty teasers and the yearly event counter. `UpcomingBroadcastCardState`, `MonthBroadcastEntryState` and `DoctorEventCardState` gain `cancelled`.

- [#5238](https://github.com/doctor-school/ds-platform/pull/5238) [`2ad264f`](https://github.com/doctor-school/ds-platform/commit/2ad264f22822bfdb635080c7c207186165a42cb1) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 006 EARS-21, 007 EARS-34 ([#5231](https://github.com/doctor-school/ds-platform/issues/5231)): `POST /v1/integrations/kinescope/drm-auth` decides from the request alone only for `type: vod`. Every other `type`, or none, also needs an event in `live` whose stream is that Kinescope event; the state is held for at most 5 seconds from the start of its read, and a failed or slow read answers 403. New optional settings: `KINESCOPE_LIVE_PROJECT_ID` (unset: no live call, every question about a broadcast is refused), `KINESCOPE_LIVE_DRM_TOKEN_TTL_SEC`, `KINESCOPE_LIVE_STATE_HOLD_MS`. At boot the DRM callback also goes to the live project. The Kinescope client gains the calls of a live event, not used by any route yet. A migration adds an index on `stream_config.embed_ref`.

- [#5249](https://github.com/doctor-school/ds-platform/pull/5249) [`3e39ff9`](https://github.com/doctor-school/ds-platform/commit/3e39ff99fe82497cee17e47f47e24777d04982e3) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 006 EARS-20, EARS-22…EARS-24, EARS-26 ([#5233](https://github.com/doctor-school/ds-platform/issues/5233)): the live room of both storefronts plays a Kinescope broadcast. `GET /v1/events/:idOrSlug/room` carries `stream.viewerToken` (`{ value, expiresInSec }`) for `kinescope` and `null` for every other provider or without a signing key; only a registered doctor in a `live` event gets it. Before the studio's signal and after a long loss of it the room shows a waiting state and brings the picture up by itself, with no reload; a failure keeps its two automatic retries and «Перезапустить плеер», and a minute of playback gives the retries back. The end of a stream, which the Kinescope player reports only as a pause, is read from its HLS playlist. A recording at the same link is never shown. A broadcast longer than its token goes on: the room reads its grant again before the next player. Attendance minutes and the other four providers are unchanged. Before the scheduled start the phone eyebrow «Эфир не начался» is muted.

- [#4319](https://github.com/doctor-school/ds-platform/pull/4319) [`7c69aa0`](https://github.com/doctor-school/ds-platform/commit/7c69aa082318b3513ec5b711ff16bda37b747137) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-14 ([#4305](https://github.com/doctor-school/ds-platform/issues/4305)): `GET /v1/admin/events` sorts by one column (`sort` = `startsAt` | `title` | `school` | `state`, `dir` = `asc` | `desc`) and filters by lifecycle `state` and a Moscow-day start period (`startsFrom` / `startsTo`, inclusive); the `q` search also matches the school. A query without `sort` keeps the alphabetical title order the pickers read, and the query stays strict.

  The admin «Мероприятия» list runs on the shared admin list: it opens newest start date first, sorts by «Название», «Школа / серия», «Дата и время (МСК)» or «Статус» in either direction, filters instantly by the search, the state and a «Дата проведения» period as removable chips with «Сбросить всё», keeps the whole view in the address, opens an event from its row, and shows record cards with a «Сортировка» select on a phone.

  An address search longer than the route's 160 characters opens as its first 160 characters instead of no search.

- [#4444](https://github.com/doctor-school/ds-platform/pull/4444) [`edcf6f2`](https://github.com/doctor-school/ds-platform/commit/edcf6f2b661479fdf6678d423a0dd72af8f54d10) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-17 ([#4427](https://github.com/doctor-school/ds-platform/issues/4427)): a `platform` event in `draft` or `published` can be cancelled through `POST /v1/admin/events/:id/cancel` (`If-Match` + `Idempotency-Key`, body `{ reason: moved | partner | speaker | other, publicText? }`, the text trimmed, at most 1000 characters, a blank one stored as none). The event moves to the new terminal lifecycle state `cancelled`; the left state, the category and the text are stored on the event (migration 0084: enum value `cancelled`, enum `event_cancellation_reason`, columns `cancelled_from`, `cancellation_reason`, `cancellation_public_text`, `replacement_event_id`, with CHECKs tying them to the state) and one `event.cancelled` ledger row carries the left state and the category. Any other state and every `legacy` event are refused 409 `INVALID_TRANSITION`; a cancelled event takes no further command, and the generic transition route no longer accepts `cancelled` as a target. `EventAdminDetail` gains `cancellation`, and `validTransitions` lists `cancelled` on a draft or published `platform` event.

- [#4488](https://github.com/doctor-school/ds-platform/pull/4488) [`1cc3ec8`](https://github.com/doctor-school/ds-platform/commit/1cc3ec8f8814b94ffbe4766041300466122b5ccb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-19 ([#4429](https://github.com/doctor-school/ds-platform/issues/4429)): a start change committed by `UpdateEvent` is recorded in the same transaction — one `event.rescheduled` audit row with the previous and the new instant on a `published` event, one `event.date_corrected` row on a `live` / `ended` event, nothing on a `draft` or when the start equals the stored one (so a retried edit records nothing twice). The reschedule letter to registrants is EARS-20 ([#4430](https://github.com/doctor-school/ds-platform/issues/4430)).

  The admin edit form states under the date field «Записавшимся придёт письмо о новой дате.» while the start of a published event differs from the stored one.

- [#4497](https://github.com/doctor-school/ds-platform/pull/4497) [`bedfa9d`](https://github.com/doctor-school/ds-platform/commit/bedfa9d3878ce42086d4f92f1ad3fb3837d9f5e5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-20 — when a published event's start is moved, every active registrant gets one letter with the title, the previous and the new start in МСК and the event page on the storefront its audience names; sent after the edit commits, never failing it.

- [#4524](https://github.com/doctor-school/ds-platform/pull/4524) [`e43fcd1`](https://github.com/doctor-school/ds-platform/commit/e43fcd1931a0872e3395819eac89ea7b9196a9d7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-21 — when a published event is cancelled, every active registrant gets one letter with the title, the start that will not take place in МСК, the operator's public text when given and the cancelled event page on the storefront its audience names; sent after the cancel commits, never failing it. Cancelling a draft sends nothing.

- [#4445](https://github.com/doctor-school/ds-platform/pull/4445) [`2c6b386`](https://github.com/doctor-school/ds-platform/commit/2c6b386ec31fe60f214ee05502cd6089acd292c9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-22 ([#4432](https://github.com/doctor-school/ds-platform/issues/4432)): `POST /v1/admin/events/:id/copy` (`Idempotency-Key`) copies an event in any state of either machine into a new `platform` `draft` with the start the operator entered: the authored fields, classification, display flags, the active expert / project / direction links, the program-committee grants and the program PDF under a new key are copied; registrations, recordings, stream config, seats, the readiness date, the cancellation and the event-registrar grant are not. A retired kind refuses the copy with nothing written; one `event.copied` audit row names the source.

  The admin event page gets «Копировать» beside the state badge: an inline form asks for the copy's date and time (МСК), refuses an empty start, and on success opens the new draft.

- [#4528](https://github.com/doctor-school/ds-platform/pull/4528) [`24e940f`](https://github.com/doctor-school/ds-platform/commit/24e940f36a1ee46b00902dd3dfc011dc5395f701) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-23 ([#4433](https://github.com/doctor-school/ds-platform/issues/4433)): `CopyEvent` accepts `asReplacement: true` for a `cancelled` source. Under the source's `If-Match` (428 absent, 412 stale), the same transaction that creates the copy points the cancelled event's replacement at it (a later replacement copy re-points it) and appends one `event.replacement_marked` row on the cancelled event. A source that is not cancelled is refused with 409 `EVENT_NOT_CANCELLED` and nothing written.

  On a cancelled event the admin «Копировать» form offers «Это замена отменённого мероприятия»; checked, the copy is marked as the replacement.

- [#5136](https://github.com/doctor-school/ds-platform/pull/5136) [`3d9502c`](https://github.com/doctor-school/ds-platform/commit/3d9502c7511ecfc6be80f9bed831106eea990bd1) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 007 EARS-25 ([#1719](https://github.com/doctor-school/ds-platform/issues/1719), [#1720](https://github.com/doctor-school/ds-platform/issues/1720)): saving an event and its stream config requires the `If-Match` of the version it was read at — 428 without it, 412 when it is unusable or outdated, the 409 of the state first — so one administrator's save never silently replaces another's, and a refused save leaves no uploaded programme file behind. The admin forms send the version they were rendered from, say in Russian that nothing was saved, keep the input and offer the current data; an event whose state allows no edit shows its data read-only with the reason. `@ds/schemas` exports `isEventEditable` and `isStreamConfigurable`.

  012 EARS-7 ([#1978](https://github.com/doctor-school/ds-platform/issues/1978)): a refused expert link keeps the dialog, the role and the position; a taken position is said at its field.

- [#4836](https://github.com/doctor-school/ds-platform/pull/4836) [`e782e24`](https://github.com/doctor-school/ds-platform/commit/e782e24b5ed9144c2c8139b35fccd42c04703339) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-13/14 ([#1295](https://github.com/doctor-school/ds-platform/issues/1295), [#1296](https://github.com/doctor-school/ds-platform/issues/1296), [#1977](https://github.com/doctor-school/ds-platform/issues/1977)): an expert is withdrawn and restored through the lifecycle-impact preview. New `GET /v1/admin/experts/:id/lifecycle-impact` and `POST /v1/admin/experts/:id/retire|restore` (If-Match + `Lifecycle-Impact-Token`; a moved world answers 412 `LIFECYCLE_IMPACT_STALE`). The sole curator of a published project is refused with 409 `PUBLISHED_PROJECT_REQUIRES_CURATOR` naming the projects; a content-removed expert is never restored. The preview gets the row kinds `material` and `lesson` and lists a project only when it has a public page. A new project link and a curator handover on a draft project refuse a retired expert. In a lesson's interactive series an expert who is not published, a restored draft included, reads without name and photo; a series write and a lesson publish claim the experts they name. In the admin, the expert «Публикация» tab offers «Снять с публикации» / «Вернуть». The shared confirmation dialog now asserts the version its preview was read at, so a record edited in another tab no longer refuses every later confirm. A preview the api refuses (a 4xx) is never retried: the dialog closes with that refusal and the page re-reads the record, so the status and the offered action are the server's, while an unsaved edit stays. The expert preview lists event links last.

- [#4662](https://github.com/doctor-school/ds-platform/pull/4662) [`8b61bb0`](https://github.com/doctor-school/ds-platform/commit/8b61bb01472f9ff282a108a2b410b9dc6b33b47d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-13/14, 030 EARS-4/7 ([#4656](https://github.com/doctor-school/ds-platform/issues/4656)): a project is withdrawn and restored through the lifecycle-impact preview. New `GET /v1/admin/projects/:id/lifecycle-impact` and `POST /v1/admin/projects/:id/retire|restore` (If-Match + `Lifecycle-Impact-Token`; retire keeps every link and result, restore returns the same row as a draft). The project-organisation link's retire/restore now require the same preview token (428 without it, 412 `LIFECYCLE_IMPACT_STALE` on a moved world). In the admin, the project «Публикация» tab offers «Снять с публикации» / «Вернуть», and the «Организации» panel's «Снять связь» / «Вернуть связь» open the same confirmation listing the affected public rows.

- [#4768](https://github.com/doctor-school/ds-platform/pull/4768) [`cfb91e6`](https://github.com/doctor-school/ds-platform/commit/cfb91e68017cca109c9c119beae25af930ad9d91) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-13 ([#4749](https://github.com/doctor-school/ds-platform/issues/4749)): the preview of retiring a published direction lists its published learning schools (the new `school` row kind), and every school that references the direction is in the fingerprint, so a school added or changed after the preview makes the confirmation 412 `LIFECYCLE_IMPACT_STALE`. Creating a school claims its direction and refuses a retired one with a `directionId` field error, which «Новая школа» shows at the field. The retire dialog's texts name the schools.

  030 EARS-17 ([#4751](https://github.com/doctor-school/ds-platform/issues/4751)): the «Публикация» tab of a published project without results says that the project is not on the site and why.

- [#4315](https://github.com/doctor-school/ds-platform/pull/4315) [`a2c54eb`](https://github.com/doctor-school/ds-platform/commit/a2c54eba0a7581171811371aa90f5d9967962db4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-31: an expert's link to an event carries a required programme role `speaker | moderator` («Докладчик» / «Модератор»); the link's `role` becomes an optional caption, and the public speaker item carries it or `null`. The forward migration gives every existing link `speaker` and keeps every caption.

  Admin: the «Привязать эксперта к мероприятию» dialog and its edit choose «Роль» from «Докладчик» / «Модератор» (no free text, nothing preselected), and the old role box becomes the optional «Подпись спикера», shown above the name; each link card shows both.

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

- [#4495](https://github.com/doctor-school/ds-platform/pull/4495) [`112cd7f`](https://github.com/doctor-school/ds-platform/commit/112cd7fb12b2b6f2e797eeacd7b3b605e24975b0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-19 ([#4482](https://github.com/doctor-school/ds-platform/issues/4482)): an entry test that does not count toward the lesson is blind, as the app's pre-test. `LearningAttemptResult` gains `blind: boolean`; on `POST /v1/me/learning/attempts/{attemptId}/submit` of such a test it is `true` and `questions` is empty, so no per-question verdict, answer, correct answer, explanation or corrective step leaves the server. Score, threshold, pass, attempts left, the pause and the changes stay as before, and the stored `attempt-submitted` fact keeps its answers and score. Counting entry tests and exit tests return `blind: false` and every question as before.

  The path's test kicker facts gain `counts` (the same rule as the step read), so the kicker of an entry test that does not count names no pass mark («10 вопросов»). On the doctor step screen such an entry test's intro reads «Результат входного теста не влияет на зачёт урока. После отправки вы увидите итог в процентах — без разбора ответов.», and its result (also after a reload) is an info alert «Ответы приняты» / «Входной тест: N %.» with «Урок открыт — дальше по шагам, начиная с …» and the way to the next step — no verdict, no per-question answers, no corrective offer.

- [#4884](https://github.com/doctor-school/ds-platform/pull/4884) [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-56/57/58/61/62 ([#4839](https://github.com/doctor-school/ds-platform/issues/4839)): a lesson can refer to existing events of any kind and format. Staff add, reorder and remove them through `POST /v1/admin/learning/lessons/:id/events`, `PUT …/lessons/:id/event-order` and `DELETE …/lesson-events/:id`, under the lesson's version, on a draft and on a published lesson alike; every refusal is a field error that names its reason, and `participation: "required"` is refused until [#4880](https://github.com/doctor-school/ds-platform/issues/4880). The admin lesson read lists the events with the reason doctors do not see one. The course path and the lesson read carry `events` beside `steps`, each with the card of the doctor events feed; steps, counts, durations and statuses are unchanged. Migration 0100 adds the table `learning_lesson_events` and the enum `learning_event_participation`.

- [#4949](https://github.com/doctor-school/ds-platform/pull/4949) [`a7f0966`](https://github.com/doctor-school/ds-platform/commit/a7f0966240c116ef078743fc831a8574d5395359) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-62…EARS-65 ([#4880](https://github.com/doctor-school/ds-platform/issues/4880)): an event of a lesson can be required, and a course that has required events is done only when the doctor took part in each, in its replacement or in its substitute; lessons, steps and their unlocks do not depend on it. On the course path a required event stands on the line itself with «Участие обязательно», «Вы участвовали» or «Участие не отмечено»; the step screen says the same above the event's card, and when only required events are left the course says so. In the admin the lesson's event section sets the participation, names a substitute, marks a doctor by hand and shows which events need action. In the API staff set the participation and a substitute with `PATCH /v1/admin/learning/lesson-events/:id` (or on add), see how many doctors a change affects with `POST …/lessons/:id/events/preview` and choose whether earned completions stay, and record participation by the account's email with `POST …/lesson-events/:id/marks`. On a course that was ever published a change of requirements needs `learning_rules_editor`. The admin lesson read names the required events that need action and why. The course path and the lesson read carry `attendance`, `awaitingReplacement` and `hasSubstitute` on a required event, and the path carries `requiredEventsLeft` when only required events are left. A course completed earlier stays completed unless the staff member chose otherwise, also when the doctor finishes it while the change is being saved. A required event counts from the first publish of its lesson on, also while the lesson is unpublished for an edit: unpublishing and publishing it again completes no course for a doctor who did not take part, and while it is unpublished its requirements cannot be changed. The admin lesson read carries `requirementsInForce`. A change, a publish, an attendance mark or the end of an event that waits too long for another change answers `503 RESOURCE_BUSY` instead of a 500, and the admin says to repeat it. Migration `0102_4880_required_events` adds `learning_lesson_events.substitute_for_id`, `learning_lessons.first_published_at` (filled for the lessons published now), the subject of a rule change and an index on the replacement marks of `audit_ledger`.

- [#4926](https://github.com/doctor-school/ds-platform/pull/4926) [`76adeca`](https://github.com/doctor-school/ds-platform/commit/76adeca3ac5a1ab227f78a284e78c74e66f64f2e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-3, EARS-63 ([#4198](https://github.com/doctor-school/ds-platform/issues/4198)): attendance of an event becomes a learning fact. A `present` mark (044) and the end of an event with the doctor's share of room presence (006) write `event-attended` for any event and `club-attended` for every module whose club the event is, so a module's club can count toward its completion; clearing the last mark takes the credit back, and points already accrued stay. Setting a module's club to an event already attended credits its participants. The new setting `club.onlinePresenceShare` (70 % on the platform, set at a course or a module) is compared at evaluation and shown in the admin rules editor as «Участие онлайн засчитывается от». Migration `0101_4198_event_attendance_facts` seeds the setting and writes the facts of attendance recorded earlier.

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

- [#5068](https://github.com/doctor-school/ds-platform/pull/5068) [`667fac3`](https://github.com/doctor-school/ds-platform/commit/667fac32b2f6746beb230cd65278f5d942444268) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 031 EARS-5, EARS-7, EARS-9, EARS-16, EARS-20 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)): the expert page opens on doctor.school at `/experts/{slug}`. It is the page of the Academy, moved to `@ds/events-storefront/expert-page` and served by both sites from a host config; the Academy page looks and works as before. On doctor.school the names of an event's speakers, of a course author in the course header and in «Автор курса», and of a school's leading expert lead to it. There a broadcast for doctors opens on doctor.school, a broadcast for experts and a project on the Academy. The site has no experts catalogue, so `/experts` answers 404 and the page has no breadcrumb and no closing block.

  `GET /v1/storefront/doctor/events/{idOrSlug}` fills `links.speakerPages`, empty before, with the address of the expert page of each speaker. In `@ds/design-system/blocks`, `ExpertProjects` requires `projectPage`, the base of the project pages.

- [#5021](https://github.com/doctor-school/ds-platform/pull/5021) [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-15, 16, 17, 29, 30, 31 ([#5006](https://github.com/doctor-school/ds-platform/issues/5006)): the reads of the Academy partner page. For anyone, `GET /v1/public/organisations/{slug}` answers one public organisation with its roles and description, `…/projects` its public projects and `…/experts` the experts of those projects. For a signed-in visitor only, `GET /v1/organisations/{slug}/events` answers its events of both sites as running, upcoming and past ones, and `GET /v1/organisations/{slug}/experts` the experts of its projects and events together. All five answer the same `404` for an unknown, draft, retired, name-hidden or catalogue-hidden organisation. The golden seed holds a partner for each state of the page.

- [#5037](https://github.com/doctor-school/ds-platform/pull/5037) [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-21, 22, 26, 29, 32 ([#5007](https://github.com/doctor-school/ds-platform/issues/5007)): the reads of the Academy partners catalogue. For anyone, `GET /v1/public/organisations` lists the public organisations on the list contract of 050, with a search over the name, the facet «Роль» and the number of public projects on each card. For a signed-in visitor only, `GET /v1/organisations/event-counts` answers the number of events the page of each organisation of the catalogue shows. A draft, retired, name-hidden or catalogue-hidden organisation is in neither. The golden seed holds 62 organisations for the catalogue.

- [#5045](https://github.com/doctor-school/ds-platform/pull/5045) [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-24, 030 EARS-8, EARS-13 ([#5008](https://github.com/doctor-school/ds-platform/issues/5008)): the `investor` of an item of `GET /v1/public/projects` and every organization of `GET /v1/public/projects/{idOrSlug}` carry `slug`, the address of the partner page, or `null` when the organization is hidden from the partners catalogue and has no page.

- [#5021](https://github.com/doctor-school/ds-platform/pull/5021) [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-33 ([#5006](https://github.com/doctor-school/ds-platform/issues/5006)): the organisation form of the admin has a third checkbox, «Скрыть из каталога партнёров», off by default. It is `catalogueHidden` in the create, update and detail contracts and `organisations.catalogue_hidden` in the database (additive migration `0109_5006_catalogue_hidden`, every existing organisation stays not hidden). The names of a hidden organisation on projects and events, and the partner count, do not change.

- [#5083](https://github.com/doctor-school/ds-platform/pull/5083) [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 032 EARS-34 ([#5009](https://github.com/doctor-school/ds-platform/issues/5009)): an item of the signed-in `GET /v1/events/:idOrSlug/partners` carries `slug`, the address of the organization's partner page, or `null` when it has none. Who is named, the order and the 401 of a guest are unchanged.

- [#5095](https://github.com/doctor-school/ds-platform/pull/5095) [`76a7d69`](https://github.com/doctor-school/ds-platform/commit/76a7d694820ba6764341711aab83215395ec4770) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 032 EARS-4/6/7/8 ([#3493](https://github.com/doctor-school/ds-platform/issues/3493)): an organization is published, and stays published through an edit, only with an active role (`409 PUBLISH_REQUIREMENTS_NOT_MET` on `roleIds`). `GET /v1/admin/organisations/{id}/lifecycle-impact`, `POST …/retire` and `POST …/restore` take it off publication behind the signed preview, which lists every public page, project, course, lesson, material and event that names it, and return it to a draft. `POST /v1/admin/organisation-roles/{id}/retire` is refused with `409 ORGANISATION_ROLE_IN_USE` while a draft or published organization holds the role; `…/restore` makes it active again. A material, a course and a lesson step that name an organization now claim its row, so none slips past a retire being confirmed; a course and a step that already name a retired one stay editable and keep it.

- [#5105](https://github.com/doctor-school/ds-platform/pull/5105) [`0414416`](https://github.com/doctor-school/ds-platform/commit/04144165b50d7087a936735b16ec392db8260092) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 032 EARS-9/10 ([#3495](https://github.com/doctor-school/ds-platform/issues/3495)): `GET /v1/admin/organisations` takes `roleId`. `GET /v1/admin/organisations/similar?title&websiteUrl&excludeId` names at most 10 retained organizations with the same title, case and outer spaces aside, or the same website host, a leading `www.` aside.

- [#4248](https://github.com/doctor-school/ds-platform/pull/4248) [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 admin queue API: `/v1/admin/applications*` — the «Заявки» list (newest first, kind and status filters, cursor paging), the detail with the applicant's current contact, status moves with their outcome under `If-Match`, internal notes and the erasure on request, each audited under the acting administrator.

- [#4309](https://github.com/doctor-school/ds-platform/pull/4309) [`d8e5c3a`](https://github.com/doctor-school/ds-platform/commit/d8e5c3a204b4df8b2f63a817c447ade1f8d41250) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 notifications: every committed application sends the team notice (kind, time, admin link) to each active `platform_admin` and the «Заявка получена» receipt to the kind's recipient after the commit, recording `sent` / `failed` / `skipped` / `not_applicable` on the row without changing the intake's answer.

- [#4235](https://github.com/doctor-school/ds-platform/pull/4235) [`2afbe91`](https://github.com/doctor-school/ds-platform/commit/2afbe9163a349ed897b2ff7071de6801f8528ad3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 queue core: the shared application queue — `POST /v1/me/applications/author` with consent, idempotency and bot protection; the daily expiry and erasure purge; the account-erasure step; the queue's PD columns masked in the audit ledger.

- [#4261](https://github.com/doctor-school/ds-platform/pull/4261) [`4cbb0a6`](https://github.com/doctor-school/ds-platform/commit/4cbb0a6fe354186f588a3a24830fa1da41e592b1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-1…5, 8, 9, 10: the Academy page «Заявка автора» at `/apply` — a guest gets the account gate «Войти / Регистрация» that returns to the open form after sign-in or registration; a signed-in expert sends topic, specialty, format, about and consent once per tap (a server failure keeps the input and retries with the same key), sees «Заявка отправлена», and on a later visit «Ваша предыдущая заявка в работе» from `GET /v1/me/applications?kind=author`.

- [#4247](https://github.com/doctor-school/ds-platform/pull/4247) [`a4ef875`](https://github.com/doctor-school/ds-platform/commit/a4ef875edfa5c30a77b4a4a65b47dbb1242212d4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 partnership kind: `POST /v1/public/applications/partnership` (guest, bot-protected, idempotent) stores the Academy home's partnership requests in the application queue; `applications:import-partnership` imports the interim form's stored records once, marked `imported` so no team notice goes out for them.

- [#4320](https://github.com/doctor-school/ds-platform/pull/4320) [`09a5a9b`](https://github.com/doctor-school/ds-platform/commit/09a5a9b4e82677e928345451a76115da096e61ae) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 034 investor requests in the admin «Заявки»: the «Вид» filter and its applied chip offer them as «Инвесторы» (each kind option now carries its `filterLabel` from the kinds table), while the rows and the detail keep the kind «Инвестор»; the other kinds keep their filter text.

- [#4317](https://github.com/doctor-school/ds-platform/pull/4317) [`1007607`](https://github.com/doctor-school/ds-platform/commit/100760758ea20b96c818a680730ad278372839bb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 034 investor kind: `POST /v1/public/applications/investor` (guest, bot-protected, idempotent) stores the Academy «Инвесторам» requests in the application queue with the consent `investor-request-personal-data` on the row, and sends the 033 team notice and «Заявка получена» receipt to the work email.

- [#4404](https://github.com/doctor-school/ds-platform/pull/4404) [`6dd03de`](https://github.com/doctor-school/ds-platform/commit/6dd03de8096ddca791f7017f425bd31dbddb4342) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 043 EARS-16 ([#4374](https://github.com/doctor-school/ds-platform/issues/4374)): the 006 sponsor presence export (`presence:export`) leaves out an account migrated from the old platform (an `old_platform_people` row) until it holds a `partner-data-sharing` consent row; accounts that were never migrated are exported unchanged.

- [#4393](https://github.com/doctor-school/ds-platform/pull/4393) [`26f95cc`](https://github.com/doctor-school/ds-platform/commit/26f95cc01a04d6238df0959e17077d4e744226a6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 043 EARS-5 ([#4362](https://github.com/doctor-school/ds-platform/issues/4362)): new table `old_platform_people`, one row per account of a person of the old platform, written in the transaction that creates the account through `PasswordlessAccounts.createPasswordlessAccount`; no consent row is written. `PasswordlessAccountInput` names become optional: without both, the IdP gets the no-name placeholder profile `register` uses; 044 is unchanged.

- [#4410](https://github.com/doctor-school/ds-platform/pull/4410) [`ffdbb02`](https://github.com/doctor-school/ds-platform/commit/ffdbb020e3969063c096361508089902f5e5bea1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 043 EARS-7 ([#4364](https://github.com/doctor-school/ds-platform/issues/4364)): `old_platform_people` gains `consent_source` (enum `old_platform_consent_source`, NOT NULL) and `old_registered_at` (migration 0083). A person whose every parsed Bubble `Creation Date` falls on 2023-08-13/14 Europe/Moscow (at least one present) came with no consent evidence; everyone else registered through the form with the consent checkbox, `WebUser`-only people included. `old_registered_at` is the earliest creation date over the person's old records. A later run never changes a recorded source and fills the date only while empty; no consent row is written.

- [#4924](https://github.com/doctor-school/ds-platform/pull/4924) [`af1d32a`](https://github.com/doctor-school/ds-platform/commit/af1d32a7653fb42c07a7952e092f83ccc293a401) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-34 ([#4921](https://github.com/doctor-school/ds-platform/issues/4921)): attendance is marked on the days of the event whose registrants list is open. The configured congress keeps the days of `CONGRESS_SIGNUP_EVENT_DAYS`; any other event has its own Moscow calendar days, from its start to its last instant, and does not read the congress configuration. The list, the presence filter, the participant card and the mark use the same days; a day the event does not have is refused with 422 `CONGRESS_DAY_UNKNOWN`.

- [#4935](https://github.com/doctor-school/ds-platform/pull/4935) [`48cfb4f`](https://github.com/doctor-school/ds-platform/commit/48cfb4f9a16ceafb757770b56a164883fa9b14b7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-34 ([#4880](https://github.com/doctor-school/ds-platform/issues/4880)): staff can clear an attendance mark on a day the event no longer has. After an event is moved, the registrants list and the participant card show the marks that stand on its former days (`former: true`), and `PUT …/attendance/:day { present: false }` clears them; clearing the last standing mark withdraws the learning attendance facts. The participant card keeps a cleared former day in its history of marks. A mark still cannot be set on such a day (422 `CONGRESS_DAY_UNKNOWN`).

- [#4107](https://github.com/doctor-school/ds-platform/pull/4107) [`c092e97`](https://github.com/doctor-school/ds-platform/commit/c092e976573859a4f038cecba5e536d9c280805f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-32: «Публикации» of a feed source — list its posts, hide one from the Academy rail and return it.

- [#4113](https://github.com/doctor-school/ds-platform/pull/4113) [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-33, EARS-35: the public feed serves Telegram entries as `post` cards (text, preview signed at the read, video duration, the t.me permalink) among the own materials, from the stored entries alone — never calling Telegram.

- [#4228](https://github.com/doctor-school/ds-platform/pull/4228) [`337781d`](https://github.com/doctor-school/ds-platform/commit/337781deec3fa39a22bf0c7e56fbc273b65e3378) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 slice 3 (EARS-38…45, 47, 51): the VK connector — the Callback route, wall post and VK Видео mapping with dedup, the hourly wall reconcile with «Удалён в VK», the VK source check with the month's call count, and VK addresses on «Источники».

- [#5067](https://github.com/doctor-school/ds-platform/pull/5067) [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 050 EARS-19, EARS-20, 030 EARS-8 ([#4824](https://github.com/doctor-school/ds-platform/issues/4824)): `GET /v1/public/projects` answers on the list contract of 050 (`PUBLIC_PROJECT_LIST`): search by title and description, the facets `stage` and `output`, 12 projects by default and up to 1000, both totals and the options of the facets. `onHome=true` stays beside the contract as a fixed filter; any other parameter or value is `400`. The Academy home takes the number of running projects from the stage facet and three projects from the home selection, the application page takes one project; all of them show what they showed before.

- [#5062](https://github.com/doctor-school/ds-platform/pull/5062) [`94e86cd`](https://github.com/doctor-school/ds-platform/commit/94e86cd43a44d16a9941d5eb8ce084d2462873ca) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 052 EARS-1 to EARS-4, EARS-12 and EARS-13 ([#5025](https://github.com/doctor-school/ds-platform/issues/5025)): polls of a live event, prepared and run by staff. Migration 0112 adds `event_polls`, `event_poll_options`, `event_poll_votes` and `event_poll_vote_options`. New `/v1/admin/events/{id}/polls` endpoints for a platform admin and a broadcast director create, change, delete, open and close a poll; one poll is open at a time, and it closes by hand, at its deadline or with the broadcast. Copying an event copies its polls as drafts. The event card in the admin gains the «Опросы» tab with the drafts, the time left and the results, read again every 3 seconds while a poll is open. Polls are off until `ROOM_POLLS_ENABLED=true`: the tab is then absent and no poll can be opened.

- [#5112](https://github.com/doctor-school/ds-platform/pull/5112) [`ef1a51a`](https://github.com/doctor-school/ds-platform/commit/ef1a51a8dcccd58df558c4faa5306176ed50761b) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 052 EARS-9 and EARS-10 ([#5027](https://github.com/doctor-school/ds-platform/issues/5027)), server part: the results of a poll build up in the broadcast room. After votes come in, `poll-results` goes to the room channel without history, at most once a second per event and with the last vote always counted; the number of voters is in it only while the event shows its number of participants. The heartbeat answer carries `pollVersion`, which every opening and closing moves and a vote does not. The poll a viewer gets says what closed it (`closedBy`). Polls stay switched off in production.

- [#5162](https://github.com/doctor-school/ds-platform/pull/5162) [`ced3233`](https://github.com/doctor-school/ds-platform/commit/ced32333bb46d87eb82b5cb6b5a0f580072856af) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 052 EARS-14 ([#5028](https://github.com/doctor-school/ds-platform/issues/5028)): polls in the broadcast room are available in production. The setting `ROOM_POLLS_ENABLED` is gone and an environment that still has it is not affected. The staff list of the polls no longer has `enabled`, and the refusal `polls-disabled` no longer exists: the event card offers the «Опросы» tab for every platform event.

- [#5077](https://github.com/doctor-school/ds-platform/pull/5077) [`cc7b085`](https://github.com/doctor-school/ds-platform/commit/cc7b085c00146833a6f7a638bdbe525fd961f56d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 052 EARS-5, EARS-6, EARS-8 and EARS-13 ([#5026](https://github.com/doctor-school/ds-platform/issues/5026)), server part: the poll of a viewer in the broadcast room. `GET /v1/events/{idOrSlug}/poll` answers the open poll or the one closed last, the caller's own vote and, after a vote or the closing, the results in percent. `POST /v1/events/{idOrSlug}/polls/{pollId}/vote` stores one final vote per account; a vote counts when the whole request arrived before the deadline. Both have the room's gate and a per-account limit of 60 reads and 30 votes a minute. Every opening and closing sends a `poll-state` message to the room channel. The number of voters is withheld while the event hides its number of participants.

- [#3678](https://github.com/doctor-school/ds-platform/pull/3678) [`ffcbc8b`](https://github.com/doctor-school/ds-platform/commit/ffcbc8b953769a71c4cce16d6540730125f1cc31) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The specialty feed (018 EARS-1, EARS-4, [#1496](https://github.com/doctor-school/ds-platform/issues/1496) / [#1499](https://github.com/doctor-school/ds-platform/issues/1499)): `GET /v1/storefront/feed/{specialty}` answers the `SpecialtyFeed` envelope (the specialty, the connected blocks in the F-018-1 order — release 1: events only — `order: "events-first"`, `viewer.loggedIn`; an unknown specialty is `SPECIALTY_FEED_NOT_FOUND`, 404) and `GET /v1/storefront/feed/{specialty}/events` the nearest three events of the specialty from 019's doctor events feed service. `@ds/events-storefront/feed` adds `SpecialtyEventsBlock`, which renders that read through the events feed's card list with the feed's own error copy, empty state and block retry. The doctor host serves `/feed/<specialty>` inside 017's shell: breadcrumbs, the specialty heading with «сменить специальность» re-opening the specialty catalog, then the nearest-events block with «Все события по специальности →» into the events feed for the specialty.

- [#3928](https://github.com/doctor-school/ds-platform/pull/3928) [`b196077`](https://github.com/doctor-school/ds-platform/commit/b1960779456bd91bc0906788c356f822140fa855) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Зачем это мне» on the specialty feed (018 EARS-7, [#1502](https://github.com/doctor-school/ds-platform/issues/1502)). Breaking for `@ds/schemas` and `@ds/api-client`: a `SpecialtyFeed` block is now a discriminated union on `kind` — read-backed kinds (`events`) keep `{ kind, read }`, the new `value` kind is `{ kind: "value", items: { title, body }[4] }` with no `read` — so a consumer narrows on `kind` before reading `read`; `specialtyFeedBlocks(code, { value })` now takes the value block's content, and `specialtyFeedBlockRead` accepts only read-backed kinds. The api's feed envelope carries the value block right after the events block, one editorial copy for every specialty (no new endpoint). The doctor feed renders it below the nearest events: the four items and nothing else — the canvas closing strip is not built, and the block makes no statement about money or who pays (LD-9).

- [#3945](https://github.com/doctor-school/ds-platform/pull/3945) [`b697504`](https://github.com/doctor-school/ds-platform/commit/b697504df84a2278ea4151847ea444f84fcff516) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Смежные области» on the specialty feed (018 EARS-8, [#1503](https://github.com/doctor-school/ds-platform/issues/1503)). Breaking for `@ds/schemas` and `@ds/api-client`: the `SpecialtyFeed` block union gains the read-backed `adjacent` kind (last in the F-018-1 order), so an exhaustive switch over `kind` needs a new case; new `AdjacentAreas` schema `{ items: { specialty, direction: { id, slug, title }, feedHref }[] }`. The api adds `GET /v1/storefront/feed/{specialty}/adjacent` (public): adjacent specialties reached only through the managed direction ↔ specialty links and the direction adjacency relation, one entry per specialty through its highest-weight edge, never the chosen specialty or «Другое». `@ds/design-system`: `Link` gains a `chip` variant (a bordered pill link). `@ds/events-storefront`: new `./block` export re-exporting `BlockError` and `BlockRetry`. The doctor feed renders the block last: one chip per adjacent specialty opening that specialty's feed, a statement when there are none, and its own error + «Повторить».

- [#2663](https://github.com/doctor-school/ds-platform/pull/2663) [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Мои события» on both hosts ([#1972](https://github.com/doctor-school/ds-platform/issues/1972)): every `MyEventItem` now carries `roomHref` — the calling host's room path for a registered row on a live event, otherwise `null` — and `participationFormat`, the event's attendance mode. `GET /v1/me/events` resolves the Academy room (`/webinars/<slug>/room`); the new `GET /v1/storefront/doctor/me/events` serves the same read for the doctor storefront (`/events/<slug>/room`), with the same `doctor_guest` posture.

- [#3053](https://github.com/doctor-school/ds-platform/pull/3053) [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Event page wave 3 ([#2072](https://github.com/doctor-school/ds-platform/issues/2072)), the read contract of the social proof and the viewers count, on both hosts at once: `GET /v1/public/events/:idOrSlug` and `GET /v1/storefront/doctor/events/:idOrSlug` carry `signUps: { total, sameSpecialty, adjacentSpecialties } | null` and `viewers: number | null`. `signUps.total` is the same colleagues' count the feed and listing cards carry as `signUpCount`; `sameSpecialty` counts registrants whose profile specialty owns one of the event's directions and `adjacentSpecialties` those who reach one through the managed direction adjacency instead. `signUps` is `null` at zero colleague sign-ups and while the event's «Скрыть число записавшихся» option is on. `viewers` is the number of distinct doctors who were in the event's room, `null` unless the event has ended and that number is above zero. Both are the same for a guest and a signed-in reader.

  **Breaking:**

  - `@ds/schemas`: `EventPageViewSchema` (and `EventPageViewBaseSchema`) require `signUps` (`SignUpProofSchema`, whose `total` is positive) and `viewers` (a positive whole number); each is `null` when absent, never omitted.

- [#2715](https://github.com/doctor-school/ds-platform/pull/2715) [`1d16a70`](https://github.com/doctor-school/ds-platform/commit/1d16a704a67f8f88db036b45d103cde9f8b55bd7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Registration and password-reset code emails now go through one ordered chain — Postbox, then an optional mail.ru reserve, then Resend — within a 40-second budget, so a provider outage no longer leaves the visitor without a code while a doubtful send is never repeated. The mail.ru reserve is off until explicitly enabled (`MAILER_FALLBACK_SMTP_*`), and each channel's readiness is checked at startup and on every real-email switch without sending a message ([#2144](https://github.com/doctor-school/ds-platform/issues/2144)).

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

- [#5248](https://github.com/doctor-school/ds-platform/pull/5248) [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 007 EARS-26, EARS-28, 004 EARS-12, 044 EARS-34 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547)): `events` stores `settlement_id`, `venue_city` and `venue_time_zone` (one additive migration, no back-fill). `CreateEvent`, `UpdateEvent` and `CopyEvent` take `startsAtLocal` for an in-person event, read by the clock of its city, and `startsAtMsk` (`startsAt` for a copy) for the other formats. A new in-person event needs a city. New read `GET /v1/admin/events/time-zones`, each zone with Russian search words; the settlement search answers the zones of each region. The day, the month and the order of the public reads, the admin list and the attendance days follow the time shown. The reschedule, cancellation and congress letters print the start with its zone label, and the reschedule letter names both cities when the city changed; the letter goes out only when the moment changes.

- [#2572](https://github.com/doctor-school/ds-platform/pull/2572) [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One email code (003 EARS-41/34/23): `/verify`, `/login/otp` and the new doctor-host `/v1/storefront/doctor/verify` accept one emailed code whatever the account state — an unverified address is verified by it and signed in (session cookie set), its pre-verification password replaced by the registration step's or invalidated on sign-in by code. A registration onto an existing address sends a link-free code mail instead of the account-exists notice; the ticked consents the account lacks are recorded only after the code is accepted, never overwriting a held one. `MAILER_PORTAL_BASE_URL` is retired — no mail carries a portal link.

- [#2641](https://github.com/doctor-school/ds-platform/pull/2641) [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress sign-in hand-off (003 EARS-44, 044 EARS-39): an accepted `POST /v1/congress/sign-up` now answers `{status:"accepted", handoff}` — an opaque 32-byte random reference, the same shape for new, existing and repeat submissions; only its SHA-256 is kept in Redis for 24 h. The new public `POST /v1/auth/login/otp/handoff {ref}` (no captcha, EARS-13 limits, timing-equalized) sends the account's login code as a code request does and returns the address; a reference redeems at most three times, and a missing, malformed, unknown, expired or exhausted one gets the one `handoff_refused` answer with no mail.

- [#2637](https://github.com/doctor-school/ds-platform/pull/2637) [`0e7d0f9`](https://github.com/doctor-school/ds-platform/commit/0e7d0f9345dda51cb63d9ad39649ae76b870d208) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress letters carry no links (046 EARS-14 / EARS-15 amended, [#2634](https://github.com/doctor-school/ds-platform/issues/2634)). The
  submission receipt drops its «Мои заявки на Конгресс» action and instead tells
  in text how to reach the cabinet from the congress site; the 044 confirmation
  letter (site form and desk) gains one such line. `orthobio.ru` is plain text in
  both parts, never a link. With no letter linking to the doctor storefront, the
  api no longer reads `MAILER_DOCTOR_BASE_URL`: the key is no longer required at
  boot, and a leftover line in an env file is ignored.

- [#2656](https://github.com/doctor-school/ds-platform/pull/2656) [`4016b60`](https://github.com/doctor-school/ds-platform/commit/4016b60050758927b682d76baae9cddbfd2d9330) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Six-digit codes in every emailed/SMS code ([#2636](https://github.com/doctor-school/ds-platform/issues/2636)): the Zitadel generators converge to six digits, `VERIFY_CODE_PATTERN` is `^[0-9]{6}$` and the BFF refuses any other value before an IdP hop. Code cells (003 EARS-22/EARS-42, 021 EARS-11): `<OtpField charset="numeric">` takes the `design-source/auth.dc.html` code-cell attributes (`pattern="[0-9]*"`, `autocapitalize`/`autocorrect` off, no spellcheck) and keeps only the digits of every keystroke, paste and autofill — a letter never fills a cell; `<OtpFocusScreen>` and `<PasswordRecoveryCard>` take the numeric charset — the digit keypad and one-time-code autofill on every registration, sign-in and reset code step of both storefronts. `resolveVerificationCode` follows the six-digit `VERIFY_CODE_PATTERN`.

- [#2667](https://github.com/doctor-school/ds-platform/pull/2667) [`a8eed16`](https://github.com/doctor-school/ds-platform/commit/a8eed16a5c10884386df93c1af1fd650296ef2d9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The Congress «Войти в кабинет» sign-in link now works in a browser that is already signed in ([#2659](https://github.com/doctor-school/ds-platform/issues/2659)). Signed in as the link's own account, `/login` goes straight to the carried target with no code (the hand-off answers `already_signed_in`, sends nothing and counts no redemption); signed in as another account, the code goes to the link's account and the code sign-in revokes the prior session, so the browser ends with the link account's session only.

- [#2771](https://github.com/doctor-school/ds-platform/pull/2771) [`0b41632`](https://github.com/doctor-school/ds-platform/commit/0b41632eda3cdbbf574fe202624bbdf6b1e754e3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Прошедшие» on both storefronts pages by count, not by 14-day windows (019 «Amendment — 2026-10-12», [#2768](https://github.com/doctor-school/ds-platform/issues/2768)): the bare «Прошедшие» read of `GET /v1/public/events?timeframe=past` and `GET /v1/storefront/doctor/events?tense=past` opens on the 10 most recent past events that match the facets, however old, and every `nextFrom` takes in the next 10 older ones (the last step the remainder), in whole МСК days; the control reads «Показать ещё 10 (осталось N)». «Будущие» keeps its day horizon and «Показать ещё N из M». The head subline «N эфиров · M школ» counts the open tab — on «Прошедшие» the past events and their schools — and is not rendered for a tab with no events. The month view on «Прошедшие» without an explicit month opens on the month of the latest past event under the facets.

  **Breaking:**

  - `@ds/schemas`: `PublicEventListingCountsSchema` requires `pastSchools`, the distinct schools among the past listing-eligible events; `DOCTOR_EVENTS_FEED_PAST_STEP_EVENTS` (10) is the «Прошедшие» step.

- [#2787](https://github.com/doctor-school/ds-platform/pull/2787) [`d2df276`](https://github.com/doctor-school/ds-platform/commit/d2df276fae7fa13cedbd6c3ba22a628908b7b1d0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A signed-in user can confirm a phone number from `/account` ([#2774](https://github.com/doctor-school/ds-platform/issues/2774)): `POST /v1/me/phone` sends a six-digit code by SMS through the IdP, `POST /v1/me/phone/confirm` makes the number the account's confirmed phone and emails a security notice. A phone signs in and resets only while it is confirmed, and `GET /v1/me/profile` suggests the phone from the latest congress registration (`suggestedPhone`). A number confirmed on another account gets the ordinary answer and no SMS, so the surface reveals no registered numbers.

- [#2813](https://github.com/doctor-school/ds-platform/pull/2813) [`07431e2`](https://github.com/doctor-school/ds-platform/commit/07431e20f21d24d7d75dc281dbaa2e0d28c23cd1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A password reset requested with a confirmed phone sends the code by SMS ([#2775](https://github.com/doctor-school/ds-platform/issues/2775)): the IdP generates and texts the code to that phone and checks it on completion, so it never passes through the BFF. An unknown or unconfirmed number gets the same answer as any reset request and nothing is sent; such SMS sign-in and reset requests are counted (`auth_sms_unconfirmed_phone_requests_total`, by flow) with a masked log line. An SMS code is sent only to an account whose email is already verified, so a reset can never mark an unproven email verified.

- [#2828](https://github.com/doctor-school/ds-platform/pull/2828) [`0d4da1f`](https://github.com/doctor-school/ds-platform/commit/0d4da1f1f7cbdf106e09e1907dc2d07d5478591f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `GET /v1/ready` now also reports `checks.objectStorage`: the api checks the uploads bucket at startup and every 60 seconds, so a stale or revoked storage key shows as `down` (HTTP 503) and a single warning log with the store's reason (`InvalidAccessKeyId (HTTP 403)`) instead of staying invisible until an upload fails. Storage write and delete errors now carry that same readable reason in place of `UnknownError`. `GET /v1/health` is unchanged. A prod deploy or rollback onto a store that refuses the key now ends red at the smoke step, naming `objectStorage=down` ([#2821](https://github.com/doctor-school/ds-platform/issues/2821)).

- [#2889](https://github.com/doctor-school/ds-platform/pull/2889) [`477fb14`](https://github.com/doctor-school/ds-platform/commit/477fb1436b9796becaf35b3f390576afc2e15bc0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor events feed falls back to every specialty when the doctor's default «Моя и смежные» — own specialty plus adjacent areas — has no events (019 LD-9, EARS-9, [#2871](https://github.com/doctor-school/ds-platform/issues/2871)); a doctor whose own specialty is empty but whose adjacent areas have events keeps «Моя и смежные». When the read names no specialty scope and the remembered specialty's directions and their adjacent ones carry no upcoming doctors-audience event, `GET /v1/storefront/doctor/events` (and the month reads) answer with `targeting.mode: "all"`; an explicit `specialty` in the request is honoured as before. The new `targeting.defaultScopeEmpty` describes the visitor, not the query: every read reports it, whatever scope the request names. `DoctorEventsFeedQuerySchema.specialty` and the month query's `specialty` are optional with no default, so an absent scope is distinguishable from an explicit «Моя и смежные». The shared facet panel shows «Все специальности» selected under the fall-back as this visitor's default: `EventsFilter` takes `defaultSpecialtyScope` and `countAppliedFacets` an `AppliedCountOptions`, so the default scope is counted in neither «Применено: N» nor «Фильтры (N)» and «Сбросить» appears only for a facet beyond it. For this visitor an explicit `specialty=all` is the default too (uncounted, left out of the URL), while «Моя и смежные» is a narrowing: counted with «Сбросить», written as `specialty=mine-and-adjacent` and kept across later facet changes, so the fall-back does not take it back. Removing the last picked specialty returns to the visitor's default scope (`EventsFilter` uses `defaultSpecialtyScope`), and `hasAppliedFacets` / the empty state treat only that default as no facet. In the no-match state, a picked specialty whose removal falls back to every specialty is passed over — no «Показать смежные специальности» — and the next applied facet is weakened (`WidenMatching` now answers a `WidenRead`).

- [#2890](https://github.com/doctor-school/ds-platform/pull/2890) [`4fcb5c7`](https://github.com/doctor-school/ds-platform/commit/4fcb5c756b1b7fcb6cade20c32f1d4c96193ea2a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Будущие» on both storefronts pages by count, not by a 14-day horizon (019 «Amendment — 2026-10-12», [#2884](https://github.com/doctor-school/ds-platform/issues/2884)): the bare «Будущие» read of `GET /v1/public/events` and `GET /v1/storefront/doctor/events` opens on the 10 nearest upcoming events that match the facets, however far ahead, and every `nextTo` takes in the next 10 later ones (the last step the remainder), in whole МСК days — a day the tenth event shares with later ones is served whole. With 10 or fewer matching events the whole tense is served and no «Показать ещё» renders. Both tenses now read «Показать ещё N (осталось M)». A day picked in the month view beyond the current «Будущие» extent widens it to take that day in.

  **Breaking:**

  - `@ds/schemas`: `DOCTOR_EVENTS_FEED_HORIZON_DAYS`, `DOCTOR_EVENTS_FEED_HORIZON_STEP_DAYS` and `DOCTOR_EVENTS_FEED_MAX_HORIZON_DAYS` are removed; `DOCTOR_EVENTS_FEED_PAST_STEP_EVENTS` is renamed `DOCTOR_EVENTS_FEED_STEP_EVENTS` (10), the step of both tenses.
  - `@ds/events-storefront`: `FEED_COPY.feed.showMorePast` is removed — `showMoreOf` is the one «Показать ещё N (осталось M)» label of both tenses.

- [#2921](https://github.com/doctor-school/ds-platform/pull/2921) [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff access (047 EARS-1…EARS-6, EARS-8, EARS-9 grant half): `GET /v1/admin/staff-access` lists every holder of a grantable staff role, one row per person, role and event, reading every page of the IdP grant search; `POST /v1/admin/staff-access/grants` (`platform_admin`, live revalidation, `stepUp`) finds or creates the account, adds the role to its existing IdP grant, writes the event binding and the `auth.role.granted` row, and returns a one-time temporary password for a new account or one without a password; an existing account whose email was never verified is refused with `409 STAFF_GRANT_EMAIL_UNVERIFIED` and nothing changed. An email that more than one IdP account holds is refused with `409 STAFF_GRANT_EMAIL_AMBIGUOUS` and nothing changed. Grants for one email are serialized under a per-email advisory lock. A stale second factor answers `STEP_UP_REQUIRED` with `stepUpUrl: "/mfa/challenge?mode=reverify"`; `POST /v1/admin/auth/mfa/reverify` refreshes the session's second factor in place and appends `auth.step_up.*` rows. `@ds/schemas` exports the staff-access and reverify contracts; `@ds/db` adds the event-grant list and insert helpers.

- [#2953](https://github.com/doctor-school/ds-platform/pull/2953) [`8735745`](https://github.com/doctor-school/ds-platform/commit/8735745144c3cee0815777dd4f72cce6d331e3e0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff access revocation (047 EARS-7…EARS-9): `POST /v1/admin/staff-access/revocations` (`platform_admin`, live revalidation, `stepUp`) takes `{userId, role, eventId?}`, ends every admin session and pending admin sign-in of the person, removes the role at the IdP (and the IdP grant itself when it was the grant's last role), deletes the event binding and appends the `auth.role.revoked` row; it answers `204`. Refusals: `403 REVOKE_SELF_PLATFORM_ADMIN` (the caller's own platform-administrator role), `409 REVOKE_ALREADY_COMPLETE` (a role the person does not hold — nothing changed), `401 STEP_UP_REQUIRED`, `400`, and `503` when the IdP fails after the sessions were already ended. `@ds/db` adds the event-binding delete helper; the SDK is regenerated.

- [#2912](https://github.com/doctor-school/ds-platform/pull/2912) [`94e9c36`](https://github.com/doctor-school/ds-platform/commit/94e9c36ccdaa90005a9a9958279b6b521e5bbf8a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Будущие» steps add exactly 10 events on both storefronts (019 LD-2, [#2908](https://github.com/doctor-school/ds-platform/issues/2908)): «Показать ещё N (осталось M)» names what the step actually adds — 10, or every remaining event when 11 or fewer remain, so there is never a one-event tail — instead of growing the step to the 10th event's whole day. A day the 10th event shares with later ones continues on the next step. The «Будущие» extent is now `from` plus a `count` cursor that «Показать ещё» grows; a stated `to` stays a whole-day extent (a month-view day click on the extent's last day takes the whole day in). With 11 or fewer matching events the default screen shows them all.

  **Breaking:**

  - `@ds/schemas`: the doctor feed and the Academy horizon page replace `nextTo` with `nextCount` (the `count` «Показать ещё» writes into the URL); `DoctorEventsFeedQuerySchema`, `PublicEventListingQuerySchema` and the events-page codec gain `count` (`DoctorEventsFeedCountSchema`).
  - `@ds/events-storefront`: `EventsFeedHorizon.nextTo` is replaced by `nextCount`.

- [#3200](https://github.com/doctor-school/ds-platform/pull/3200) [`0212f80`](https://github.com/doctor-school/ds-platform/commit/0212f80678da2fb087688192404cf0c5447f1521) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The sign-in host's API (003 EARS-5/24/44/60/64/66–71, ADR-0015 §4, [#3170](https://github.com/doctor-school/ds-platform/issues/3170)):
  `/v1/sign-in-host/*` reads a Zitadel auth request, picks the storefront by
  `client_id`, runs the storefront's own sign-in, code, registration and reset
  steps under the same guards, and keeps one shared browser session per browser
  (`sign_in_host_records`, sealed at rest, 30-day lifetime, 7-day idle). Revoking
  every session of a person (reset, first verification) now also ends their
  sign-in-host records. Disabled (404) until the whole configuration block is set.

- [#3265](https://github.com/doctor-school/ds-platform/pull/3265) [`d8ab3cf`](https://github.com/doctor-school/ds-platform/commit/d8ab3cfd6532eec4e41db63a5953a4d114c50d82) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Войти», registration and password reset on both storefronts now run on the shared sign-in page, and the person comes back signed in on the page they started from. Signing out on a storefront also ends the shared sign-in, so the next «Войти» asks for the password again.

- [#3449](https://github.com/doctor-school/ds-platform/pull/3449) [`c8c05f2`](https://github.com/doctor-school/ds-platform/commit/c8c05f2845da1edaf3376eeda5a8c0fa103ad8b7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A doctor signed in on one storefront now opens pages on the other storefront already signed in, with no second «Войти» and no signed-out page shown first. Without a shared sign-in the page is the usual guest page.

- [#3534](https://github.com/doctor-school/ds-platform/pull/3534) [`b7e60a5`](https://github.com/doctor-school/ds-platform/commit/b7e60a50f125a4c0e587a073d979b3dd0aa7b01a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3174](https://github.com/doctor-school/ds-platform/issues/3174): one sign-out everywhere (003 EARS-10 amended, EARS-65). `POST /v1/auth/back-channel-logout` serves the storefront clients' provisioned OIDC Back-Channel Logout URI: a verified logout token revokes every storefront session linked to its `sid` on both storefronts; an invalid one revokes nothing. Refresh-token reuse on a linked session (a refresh Zitadel refuses as `invalid_grant`) now ends every linked session too; any other refused refresh — an IdP outage, a locked person — ends only the presenting session and records no theft. An IdP admin or console lock (failed passwords never lock) ends the person's sessions inside Zitadel, which refuses their refresh; the API adds no revocation of its own. Revocations record their ADR-0001 §7.3 reason: `logout`, `force` (back-channel logout, a refused refresh) or `theft_detected` (the reuse cascade). The storefront sign-out runs through its own `/auth/sign-out` route (`storefrontSignOut`, both storefronts), which calls the API sign-out and sets the signed guest marker so the next navigation runs no silent check.

- [#3482](https://github.com/doctor-school/ds-platform/pull/3482) [`ee5f0d5`](https://github.com/doctor-school/ds-platform/commit/ee5f0d5cc4b86a1e6dc45722ff88cc03cf690dd5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The colleagues' sign-up count is hidden by default on every event (007 EARS-12, 019 EARS-19, [#3479](https://github.com/doctor-school/ds-platform/issues/3479)). Migration `0053` sets `events.hide_sign_up_count` to `default true` and back-fills `true` on every existing event, so every public read (doctor feed and month read, 018 nearest-events block, Academy listing, 020 event page) serves `signUpCount: null` / `signUps: null` until an operator turns «Скрыть число записавшихся» off for that event. `CreateEventRequest.hideSignUpCount` now defaults to `true` when omitted; `UpdateEvent` is unchanged. `@ds/admin`: the event create form starts «Скрыть число записавшихся» ticked; the edit form keeps showing the event's own state.

- [#3543](https://github.com/doctor-school/ds-platform/pull/3543) [`fb38777`](https://github.com/doctor-school/ds-platform/commit/fb387779501473a8c19f1aaf19272b4b4bc3962e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Organisation registry (032, [#3492](https://github.com/doctor-school/ds-platform/issues/3492)): migration 0054 renames the partner registry to `organisations` / `project_organisations` with every id, slug, state and link kept, adds the organisation-role reference book (Инвестор, Клиническая площадка, Образовательный лицензиат) and gives every absorbed partner the investor role. The admin API moves to `/v1/admin/organisations` and gains a description, two public display rules and a role set; `/v1/admin/organisation-roles` lists, adds and renames roles. In the admin, «Партнёры» become «Организации» — a list with roles, status and update date, and a full-page form with a description, the roles as checkboxes and the two display rules — and the new «Роли организаций» section lists the roles with their holder counts, adds and renames them.

- [#3592](https://github.com/doctor-school/ds-platform/pull/3592) [`7ac7bd1`](https://github.com/doctor-school/ds-platform/commit/7ac7bd1567b47af7d321d87b94a68eb171e2598b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Organisation public display rules and count (032, [#3494](https://github.com/doctor-school/ds-platform/issues/3494)): every public read that projects an organisation — a project's partners, a partner's projects and the primary partner embedded in project summaries — now honours the two display rules. An organisation whose name may not be shown is left out entirely (its own partner page answers 404 like an unknown one, and a project it leads shows no primary partner); one whose logo may not be shown keeps its place with no logo. The new `GET /v1/public/organisations/count` returns `{ count }` of the published organisations of any role, hidden ones included, computed on every request.

- [#4025](https://github.com/doctor-school/ds-platform/pull/4025) [`7ce803d`](https://github.com/doctor-school/ds-platform/commit/7ce803d52e9f4dd7df9f71d19d0e912030205174) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Public project reads of the Academy (030 EARS-8, EARS-9, EARS-13, [#3505](https://github.com/doctor-school/ds-platform/issues/3505)). The api adds `GET /v1/public/projects` (catalog cards: running and soon first, then completed, each in the operator's order; the outputs line from the distinct kinds of the results; the investor projected by 032 EARS-5; no kind), `GET /v1/public/projects/scale` (`{ projects, partners, broadcasts, firstBroadcastYear }`, partners being the 032 EARS-12 count), `GET /v1/public/projects/{idOrSlug}` (hero fields, the curator's display name only, counts, since-year, organisations, `investorPlaceOpen`) and `…/results` (results in order); a draft, retired, non-public or unknown project answers `404` alike. New `@ds/schemas` contract `public-project.ts`; `PublicProjectSummary` gains the required `stage`. `scale` and `order` are reserved project slugs.

- [#3583](https://github.com/doctor-school/ds-platform/pull/3583) [`d67683f`](https://github.com/doctor-school/ds-platform/commit/d67683f69b9df535d13e9735e2931c1647d18e7f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 materials feed ([#3512](https://github.com/doctor-school/ds-platform/issues/3512)): the `materials` and `feed_entries` tables (migration `0056_materials_feed`, 010 audit triggers, `first_published_at` and the slug pinned once published), the material authoring contract (`CreateMaterialRequestSchema`, `UpdateMaterialRequestSchema`, `AdminMaterialListQuerySchema`, `MaterialAdminDetailSchema`, `MaterialAdminListSchema`, `materialPublishMissing`) and the «Материалы» admin API — `GET/POST /v1/admin/materials`, `GET/PATCH /v1/admin/materials/{id}`, `POST /v1/admin/materials/{id}/publish` and `/unpublish` — where a publish, an edit of a published material and an unpublish write or remove the material's feed entry in the same transaction. The material cover is the 012 media slot `materials.cover_ref`: multipart `cover` part on create / edit (normalized WebP under a server-generated key), `mediaAction: "clear"` on edit, the released object handed to `media_cleanup_jobs` (`media_entity_kind` gains `material`, migration `0057_media_entity_kind_material`), and the slot registered with the 012 media-slot registry so neither media sweep deletes a live cover.

- [#3601](https://github.com/doctor-school/ds-platform/pull/3601) [`b8e3b43`](https://github.com/doctor-school/ds-platform/commit/b8e3b4300efab5408ebccc70f9b6affdfe6e2eca) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 materials feed ([#3513](https://github.com/doctor-school/ds-platform/issues/3513)): the two anonymous reads — `GET /v1/public/feed?cursor=&limit=` (cards of the common `FeedCardSchema` union, newest first with ties by id, microsecond-exact keyset cursor, `limit` 1–24 default 12, `nextCursor` `null` at the end, read from `feed_entries` joined only to the column's expert and the partner organisation) and `GET /v1/public/materials/{slug}` (`PublicMaterialSchema`; the same `404` for draft, unknown and non-public). A column is shown only while its expert is published, its card source line built at the read by the new `expertShortName` («Фамилия И. О.»); `partner` follows the 032 organisation display predicate and never hides a material.

- [#3620](https://github.com/doctor-school/ds-platform/pull/3620) [`b35d573`](https://github.com/doctor-school/ds-platform/commit/b35d573a0e9e15c315cf9f8e0c641c5917f9a29f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3565](https://github.com/doctor-school/ds-platform/issues/3565): the five legacy routes that minted a storefront session with no link to a shared (Zitadel) session are retired — `POST /v1/auth/login`, `/v1/auth/login/otp`, `/v1/auth/password/reset/complete`, `/v1/auth/verify` and `/v1/storefront/doctor/verify` now answer 404, and the unlinked `SessionService.establish` path is gone. Every credential check runs on the sign-in host, and a storefront session is minted only by the storefront callback (003 EARS-8 amended, EARS-69), so every session takes part in the one sign-out. The SDK drops the retired operations.

- [#3754](https://github.com/doctor-school/ds-platform/pull/3754) [`94d9097`](https://github.com/doctor-school/ds-platform/commit/94d90975cad24a53acfa6d5ecec218cd1f39193b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 049 EARS-1, EARS-2: two new staff roles, `superadmin` and `broadcast_director`. Both are in the role vocabulary, the staff precedence of the `users.role` mirror (`superadmin` first, `broadcast_director` after the congress roles) and the TOTP policy, and every admin-session endpoint admits them. Live revalidation (ADR-0001 A4) asks the IdP about `superadmin` on a row naming it and about `broadcast_director` for a director-only session, answering `403 SUPERADMIN_REQUIRED` / `403 BROADCAST_DIRECTOR_REQUIRED` once the grant is withdrawn. The IdP seed creates both project roles.

- [#3763](https://github.com/doctor-school/ds-platform/pull/3763) [`c0c5ca6`](https://github.com/doctor-school/ds-platform/commit/c0c5ca67601210283e4ca28d6619e881196ddcd5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3740](https://github.com/doctor-school/ds-platform/issues/3740) (049 EARS-3…EARS-5): «Доступы» belongs to the superadministrator. The three staff-access endpoints require `superadmin` (live revalidation, step-up unchanged); a platform administrator no longer sees the section and `/access` shows the refusal page. The grant form offers «Режиссёр трансляций» (`broadcast_director`, no event); `superadmin` is listed («Суперадминистратор») but refused `400` on grant and revoke. Each list row carries `revocable`, and «Отозвать» is drawn only on revocable rows; revoking `platform_admin` from a holder of `superadmin` is refused `409 STAFF_REVOKE_SUPERADMIN_HOLDER` with nothing changed.

- [#3761](https://github.com/doctor-school/ds-platform/pull/3761) [`5a5db40`](https://github.com/doctor-school/ds-platform/commit/5a5db40a6b84705dfb21bd21aa4648c468d7264f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 049 EARS-6: the superadmin operator command (`pnpm --filter @ds/api superadmin -- grant|remove --email <e> --by-admin <sub>`) — the only path that gives and removes `superadmin`, audited as `auth.role.granted` / `auth.role.revoked` through the staff-access writers.

- [#3792](https://github.com/doctor-school/ds-platform/pull/3792) [`5c8d368`](https://github.com/doctor-school/ds-platform/commit/5c8d368d6c0e36f24814ee81647be749ea164351) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3743](https://github.com/doctor-school/ds-platform/issues/3743) (049 EARS-7, EARS-8): the broadcast director («Режиссёр трансляций») reaches the admin events. The event list and card, create and edit, the stream config, the 007 lifecycle commands, the event's experts / projects / directions links and the dictionary reads those screens make admit `broadcast_director`; every other admin endpoint refuses it with `403`. In the admin a director without `platform_admin` sees «Мероприятия» alone, opens the event list, create form and card, and never sees the roster / intake / submissions links, the recordings tab, the «Архивный эфир» option or the legacy commands; any other route shows the refusal page.

- [#3821](https://github.com/doctor-school/ds-platform/pull/3821) [`1d044ef`](https://github.com/doctor-school/ds-platform/commit/1d044eff367955f42e720b8daede06456f7edafe) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The 025 attention-points ledger core (EARS-1, 4, 22, 27, 31, [#3807](https://github.com/doctor-school/ds-platform/issues/3807)): tables `points_accounts`, `points_posting_keys`, `points_rule_versions` and the monthly-partitioned, append-only `points_postings` (migration 0058); `PointsLedgerService` in `apps/api/src/points/` — the one account-resolution API and the one fact write entry point (per-account serialisation, database-enforced dedupe by event id or dedupe key, no overdraw of available Pul, `points-account-closed` for a frozen account) — and the fact/outcome contracts in `@ds/schemas`.

- [#3825](https://github.com/doctor-school/ds-platform/pull/3825) [`b4ef887`](https://github.com/doctor-school/ds-platform/commit/b4ef8870accda653433603550d8d4c1a3ccc91d8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The 025 rule book and accrual intake (EARS-3, 12, 25, [#3808](https://github.com/doctor-school/ds-platform/issues/3808)): versioned rule parameters with the PRD defaults seeded as version 1 (migration 0059, immutable versions), `RuleBookService.activeVersion`, `PointsFactIntake.accept` turning an accrual fact into one posting per non-zero denomination and publishing `PointsCredited` after commit, the ledger core's refusal of any Bre/Con debit that is not a reversal, and `POST /v1/admin/points/rules/:ruleId/versions` for publishing a new rule version.

- [#3885](https://github.com/doctor-school/ds-platform/pull/3885) [`83a6ac3`](https://github.com/doctor-school/ds-platform/commit/83a6ac363ff91b430a20dcff73b7032f74c22e80) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The attention-points spend slice (025 EARS-13, 14, 17, 18, 19, 21, 26, 35, 41, EARS-2 read side, [#3810](https://github.com/doctor-school/ds-platform/issues/3810)): migration 0061 adds the price list (`points_prices`, any item kind, mode open/advance/threshold, Pul price) and the `points_reserves` / `points_obligations` hold projections. The engine gains reserve / settle / release effects with per-obligation netting, the `concurrentOpen` reserve limit, real `item.*` predicates and a write-free `quote`. New endpoints: admin `PUT /v1/admin/points/prices/:itemRef` (refuses lesson / module / НМО-accredited items; advance refused like threshold until [#3811](https://github.com/doctor-school/ds-platform/issues/3811)) and doctor `GET /v1/me/points/gating/:itemRef` (a decision for every valid request: `open` / `reserve` / `short` / `blocked`). The 005 registration reports `registration.created` in its transaction (a refusal fails the sign-up closed with a 4xx naming the problem); the no-show sweep releases holds; attendance settles them. The public 044 congress intake stays out of the spend path: a priced event is refused with its generic refusal (044 EARS-41).

- [#3908](https://github.com/doctor-school/ds-platform/pull/3908) [`93def2c`](https://github.com/doctor-school/ds-platform/commit/93def2ccacfc1543efac5bfa68d4f173110f2754) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The attention-points event advance (025 EARS-15, 16, 20 and the advance parts of EARS-13 and 18, [#3811](https://github.com/doctor-school/ds-platform/issues/3811)). A sign-up on an advance-mode priced event with too little Pul now reserves the available Pul and covers exactly the shortfall from the system advance account (`reserve:advance`), opening a per-registration obligation — while the person's open obligations stay within `setting.advance.cap`; beyond the cap the item refuses `points-threshold-short` like a threshold one. Every later Pul credit first nets the beneficiary's open obligations in the same ledger fact (`obligation-settle:<obligationId>`, oldest first) and publishes `AdvanceSettled` after COMMIT. A release reverses the hold's advance and its own obligation's netting and annuls the obligation; other obligations keep their remaining amounts. `GET /v1/me/points/gating/:itemRef` answers `reserve-with-advance` (`reservedFromBalance` + `coveredByAdvance`), and `GET /v1/me/points` reads `advance` from the obligation projection. No migration, no contract change (doc comments only in `@ds/schemas` / `@ds/db`).

- [#3836](https://github.com/doctor-school/ds-platform/pull/3836) [`46d306f`](https://github.com/doctor-school/ds-platform/commit/46d306fe67fe63de6527ce6aed9eae7f6545c491) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The 025 consumer read (EARS-2, EARS-30, [#3813](https://github.com/doctor-school/ds-platform/issues/3813)): `GET /v1/me/points` returns the caller's `PointsAccount` — Pul available and reserved, Bre, Con and the open advance — folded over the ledger's postings at read time, with Pul as integers in unit `Pul`; a request naming another person is refused with 403.

- [#3895](https://github.com/doctor-school/ds-platform/pull/3895) [`84f9123`](https://github.com/doctor-school/ds-platform/commit/84f9123b525232a3e028e0acaf2979adeb078c79) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 025 EARS-43 ([#3840](https://github.com/doctor-school/ds-platform/issues/3840)): the audited starter-bonus run `POST /v1/admin/points/starter-bonus { registeredBefore, reason }` (`platform_admin` only). Every doctor registered before the instant whose identity is not deactivated and whose points account is not closed gets `person.starter-bonus-eligible` recorded once through `record` (event id `starter-bonus:<personId>`, `runId` attribute), so the seeded `accrual.starter-bonus` credits +20 Pul unless the doctor already has the registration grant (shared key `welcome`). Opening and closing `audit_ledger` records name the admin, reason, instant and counts; a re-run answers `duplicate`. New problem `points-starter-bonus-no-rule` (422) when no active rule triggers on the fact.

- [#3886](https://github.com/doctor-school/ds-platform/pull/3886) [`4e438b3`](https://github.com/doctor-school/ds-platform/commit/4e438b35bd1ab456f7e0a33dc16a139521ee2ce0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The attention-points admin read API (025 EARS-45, [#3841](https://github.com/doctor-school/ds-platform/issues/3841)), `platform_admin` only, `Cache-Control: no-store`: `GET /v1/admin/points/fact-types` answers the fact-type catalog with its attribute schemas and predicates; `GET /v1/admin/points/rules` every rule and setting id with its active version and its version history; `GET /v1/admin/points/facts?personId=&cursor=&limit=` one person's fact journal with the evaluation traces as stored, newest first, cursor-paginated (`limit` 1–100, default 50); a malformed journal query is refused with problem `points-facts-query-invalid` (400). `@ds/schemas` adds `PointsFactTypeCatalogSchema`, `PointsRuleBookSchema` and the fact-journal page/query schemas.

- [#3874](https://github.com/doctor-school/ds-platform/pull/3874) [`55054a8`](https://github.com/doctor-school/ds-platform/commit/55054a8ee23840025ee7bc75cd0bf5da0139df63) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor's attention-points posting history (025 EARS-46, [#3842](https://github.com/doctor-school/ds-platform/issues/3842)): `GET /v1/me/points/postings?cursor=&limit=` answers `PostingHistory` — every posting on the caller's own account, newest first by (`occurred_at`, `id`), with a signed amount (credit +, debit −), the fact type as `action`, the content ref, rule id and version and `reversesPostingId` on a reversal; no attribution field and no other person's identifier. Cursor-paginated (`limit` 1–100, default 50, `POINTS_POSTING_HISTORY_LIMIT`); an out-of-range query is refused with problem `points-history-query-invalid` (400). `@ds/schemas` adds `PointsPostingHistorySchema` and its item/query schemas.

- [#4063](https://github.com/doctor-school/ds-platform/pull/4063) [`9843583`](https://github.com/doctor-school/ds-platform/commit/98435837f4af21a6a4bd8432e85fef8e2284fc00) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3993](https://github.com/doctor-school/ds-platform/issues/3993): 048 slice 2 source list — `feed_sources` with the slice-2 `feed_entries` columns and CHECKs (migration `0062_feed_sources`); the source contract normalizing `https://t.me/<имя>`, `t.me/<имя>`, `@<имя>`, `<имя>` to the lowercase username; `GET/POST /v1/admin/feed-sources`, `PATCH /v1/admin/feed-sources/{id}` (with the `href` rewrite) and `POST …/{id}/disable|enable` (with the entry marks in one transaction); the public feed excludes hidden and switched-off entries. Admin: «Материалы» → «Источники» — the source list with «Добавить источник», «Изменить адрес», «Выключить» (with a confirmation) / «Включить», the address refused at its field.

- [#4080](https://github.com/doctor-school/ds-platform/pull/4080) [`e04a39b`](https://github.com/doctor-school/ds-platform/commit/e04a39bcc5a6c3b0570cceec7cbbd465060fe995) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3994](https://github.com/doctor-school/ds-platform/issues/3994): 048 Telegram connector — the `post` feed entry kind and the `feed_entry_messages` dedup table (migration `0063_telegram_connector`); `TELEGRAM_BOT_TOKEN` (optional — unset, the connector is off and nothing is called); the Bot API client of ADR-0011 channel [#10](https://github.com/doctor-school/ds-platform/issues/10); a long poll of `getUpdates` ([#4165](https://github.com/doctor-school/ds-platform/issues/4165) — the RF hosting network cannot receive a webhook) that runs in one API instance at a time under a Postgres advisory lock, deletes any webhook the bot had, retries a lost call with a backoff capped at 60 s, and advances its offset (`telegram_update_cursor`, migration `0066_telegram_update_cursor`) only past a processed or dropped update, turning channel posts, albums and edits into one feed entry each.

  The preview of a photo or video post is copied into object storage (retried every 10 minutes with backoff for at least 24 h; migration `0064_telegram_preview_cleanup` adds the `feed_entry` media cleanup kind); the source check of EARS-31 runs hourly and at once on add / address edit / switch-on, binding the channel id, and reports «Telegram не может доставить новые посты» when the poller has answered no `getUpdates` within the hour.

- [#4092](https://github.com/doctor-school/ds-platform/pull/4092) [`706f6bb`](https://github.com/doctor-school/ds-platform/commit/706f6bbf63c56aac40760d832bc396ef16f8bb64) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3995](https://github.com/doctor-school/ds-platform/issues/3995): 048 one-off Telegram channel history import — `pnpm --filter @ds/api telegram:import-history -- --source t.me/<address> --export <folder>/result.json` validates a Telegram Desktop «Export chat history» JSON of the source's bound channel as a whole (refusing, with nothing written and exit 1, an unparsable file, a non-channel export, another channel or a source with no bound Telegram id), then writes one `post` entry per exported text post under the mapping the update poller uses, its preview from the exported photo or video thumbnail; a message already held is skipped, so a re-run or a post the poller fetched is never duplicated. Prints the counts read, written, skipped as existing, skipped as media with no text, dropped by reason and previews failed.

- [#4291](https://github.com/doctor-school/ds-platform/pull/4291) [`4441b25`](https://github.com/doctor-school/ds-platform/commit/4441b2569b80d19da315aa64291187dab2a210fb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4005](https://github.com/doctor-school/ds-platform/issues/4005): 048 EARS-46 — the one-off VK wall history import. `node dist/materials/vk/vk-history-import.main.js --source vk.com/<address>` (in the api image; `pnpm --filter @ds/api vk:import-history` on a workstation) pages `wall.get` by 100 over the whole wall of a bound VK source and writes each post through the connector's EARS-41 mapping and EARS-43 dedup, so a re-run, a Callback-delivered post and a hidden entry are never touched; an unbound source is refused with nothing written; the run stops before the month's VK calls would pass 8 000 and prints read / written / skipped / dropped / calls used.

- [#4292](https://github.com/doctor-school/ds-platform/pull/4292) [`b786f15`](https://github.com/doctor-school/ds-platform/commit/b786f1510cb9b47fb8c03593d0ce49b60da953b4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-48…EARS-50: the public feed serves VK wall posts as `post` cards (`source.platform: "vk"`) and VK Видео videos as the new `video` card (`FeedVideoCardSchema`), with the referenced VK preview, the `vk.com` permalink and removed / hidden / switched-off entries absent; `FeedCard` draws the VK post and the VK Видео variants — chips «VK» / «VK▶», «VK ↗» / «VK Видео ↗», play mark and duration, the image sent with no referrer and the no-image layout when a preview fails to load.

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

- [#4403](https://github.com/doctor-school/ds-platform/pull/4403) [`3b0acd4`](https://github.com/doctor-school/ds-platform/commit/3b0acd43f9571ddb478b3b0e21e77459f74a7f7d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Release-pipeline spec A1 ([#4399](https://github.com/doctor-school/ds-platform/issues/4399)): the read schema `agent_ro` — the `NOLOGIN` role `agent_ro`, the non-login view owner `agent_ro_owner`, views over users, events, stream config, recordings, event role grants, registrations, attendance and presence beats with technical columns only, and the column manifest `@ds/db/agent-ro`. An api e2e checks the manifest, the views' dependency graph and the role's effective privileges.

- [#4745](https://github.com/doctor-school/ds-platform/pull/4745) [`e22eb08`](https://github.com/doctor-school/ds-platform/commit/e22eb08a01553c7d6f8e4e775fdffcd0e33df78a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.1 / §2.20 ([#4490](https://github.com/doctor-school/ds-platform/issues/4490)): the old-platform people import, reading and planning. New operator command `old-platform:people [--raw-prefix <p>]` reads the raw person rows of the old platform, cleanses them, groups them into persons together with the live accounts and prints a counts-only report: accounts to create, existing accounts, persons skipped with a reason, contacts, settlements, specialties and consent sources. New value rule `name-order` turns a swapped surname and given name round on the name frequencies of the input. The people matcher counts the people on a phone, not their source records: rows tied by the same old id or e-mail are one holder, so a person present in three old bases no longer makes their own phone shared; a pair with a live account keeps the count by record.

- [#4759](https://github.com/doctor-school/ds-platform/pull/4759) [`35bd72d`](https://github.com/doctor-school/ds-platform/commit/35bd72d8f37bb929a390f8fc5d6fd1dbb04cb352) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The old-platform people import writes ([#4490](https://github.com/doctor-school/ds-platform/issues/4490)). Without `--dry-run`, `old-platform:people [--raw-prefix <p>] [--limit <n>] [--concurrency <1..16>]` creates the accounts and fills only the empty fields of the existing ones: name parts, birth date, gender, settlement, social links, additional e-mails and phones, specialties, the old-platform person row and the crosswalk. It never writes `users.phone`, a verification flag, a role of a live account or a consent row. An interrupted run is finished by the next one; the same input a second time writes nothing; pairs of accounts that may be one person go to `merge_candidates`. `--dry-run` reports the same change counts. A deactivated or retired account gets nothing and is counted. The command boots its own small module, without the API's scheduled jobs and mail worker. The passwordless account path moves from `AuthService` to a service of its own, `PasswordlessAccounts`; its last step `completePasswordlessAccount` (the role grant and the `Registered` row) is callable on its own. The unreleased 043 command `old-platform:import` is removed.

- [#5263](https://github.com/doctor-school/ds-platform/pull/5263) [`9601c08`](https://github.com/doctor-school/ds-platform/commit/9601c08e4268659ad9c5ec57d9a296e32e917e00) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#4491](https://github.com/doctor-school/ds-platform/issues/4491): the table `participation_outcomes` — what came of a registration, one row for each — and `old-platform:registrations`, an operator command of the old-platform migration. It writes the old registrations into `registrations` and the old platform's attendance and minutes into `participation_outcomes` with the basis «migrated». Several old registrations of one person for one event become one, dated by the earliest, with the outcome of all. No points, learning facts or letters come from it. It runs after `old-platform:people` and `old-platform:events`, takes `--dry-run` and `--raw-prefix`, prints one JSON report and writes nothing on a second run. No screen reads the new table yet.

- [#5315](https://github.com/doctor-school/ds-platform/pull/5315) [`219ba28`](https://github.com/doctor-school/ds-platform/commit/219ba28c9ca4b30117c962ba18980ed6888ad60a) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#4498](https://github.com/doctor-school/ds-platform/issues/4498): `old-platform:publish`, an operator command of the old-platform migration. It publishes the experts and the organisations the import made as drafts, by the same rule as the admin's «Опубликовать», so the pages of the old events name their speakers and partners. Drafts an editor has to decide on stay and are counted by reason. It runs after `old-platform:programmes`, takes `--dry-run`, prints one JSON report of counts and writes nothing on a second run.

- [#5135](https://github.com/doctor-school/ds-platform/pull/5135) [`f056564`](https://github.com/doctor-school/ds-platform/commit/f0565641447e7d51af8818b167d616e874420df6) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 020 EARS-30 / 004 EARS-12 ([#4560](https://github.com/doctor-school/ds-platform/issues/4560)): the page of a cancelled event states every time in one zone. The sentence of the notice and the start of the replacement event now follow the rule of the rest of the page: online and hybrid events in the viewer's zone with its label, offline events in МСК. The replacement follows its own format, which the public read now carries as `cancellation.replacement.format`.

- [#4654](https://github.com/doctor-school/ds-platform/pull/4654) [`7cffe67`](https://github.com/doctor-school/ds-platform/commit/7cffe672562f7a43772a6eef3573f6439a2203d4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4561](https://github.com/doctor-school/ds-platform/issues/4561): `agent_ro` carries a read view for every table of `public`, each with every column the A1 boundary allows; a table without a view is named in the new `AGENT_RO_EXCLUDED_TABLES` with its reason, and the api e2e fails a table with neither. New column class `vocabulary`: a `text` column a validated CHECK constraint restricts to a literal list (applications kind/status/outcome/notices, congress kinds and statuses, points and learning vocabularies), proven from the catalogue. The views are a derived layer: `packages/db/src/agent-ro/views.sql` is their one source, and every migrate (`packages/db/scripts/migrate.mjs` behind `drizzle:migrate` / `drizzle:migrate:ci`, and the prod migration rehearsal) drops them before the pending migrations and re-creates them after, so no migration has to work around a view; migration 0090 drops the views 0082 created on a database migrated from empty.

- [#4614](https://github.com/doctor-school/ds-platform/pull/4614) [`423ea8e`](https://github.com/doctor-school/ds-platform/commit/423ea8ed3459fa6c8f1e2f47ba5b7f6850a2f4e2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.15 ([#4603](https://github.com/doctor-school/ds-platform/issues/4603)): the region and settlement reference book. New tables `regions` (`fias_id` unique, `title`) and `settlements` (`fias_id` unique, `title`, `kind`, `region_id`, `retired_at`; a generated `search_title` with a pg_trgm GIN index), migration 0087. `pnpm gar:load <dir>` loads them from an extracted GAR archive (two levels: region and settlement), idempotent by `fias_id`, and prints a run report of rows inserted / updated / retired — a settlement GAR no longer holds as active is stamped retired, never deleted, and only within the regions the archive holds. `GET /v1/public/settlements/search?q=…&limit=…` (public) returns settlements by word prefix and by similar spelling, each with its region; retired settlements are not offered.

- [#4657](https://github.com/doctor-school/ds-platform/pull/4657) [`8a74555`](https://github.com/doctor-school/ds-platform/commit/8a74555f1c90708d4a6b735063e034175af946f4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.20 ([#4604](https://github.com/doctor-school/ds-platform/issues/4604)): the old-platform migration's cleansing step — value rules (whitespace, quotes and dashes, Latin/Cyrillic look-alikes, service junk, case, ё, e-mail, phone to E.164, full-name parsing, source dates), each returning its trace, and the reference level: every register feed's distinct values get a normalised key and a `value_crosswalk` row — settlements matched to GAR, specialties to the Minzdrav book (auto-applied only on one exact / normalised-key match; similar spellings and namesakes queued), positions given their normalised value, medical organisations and associations grouped and queued until their books land. New operator command `old-platform:cleanse [--raw-prefix <p>] [--dry-run]` prints a counts-only reconciliation report; a re-run over the same raw writes nothing, and a reviewer's confirmed or rejected row is never overwritten.

- [#4695](https://github.com/doctor-school/ds-platform/pull/4695) [`ea777c7`](https://github.com/doctor-school/ds-platform/commit/ea777c70b084fefb652903bc5eea5a89b77336bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4604](https://github.com/doctor-school/ds-platform/issues/4604) ADR-0016 design §2.20: the merge-candidate register `merge_candidates` (expand migration 0091, an `agent_ro` view). The people level records every disputed pair there — it stays two accounts — and a reviewer or support confirms (merge through `merge_log`) or rejects it; a rejected pair is never queued or merged again. The people rules are tightened: a placeholder phone or full name takes part in no matching rule (the stored value is kept), swapped surname and given name count as an equal name, a bare full name is no pair, and two different birth dates mean two people (rows of one old id excepted).

- [#4717](https://github.com/doctor-school/ds-platform/pull/4717) [`a53f633`](https://github.com/doctor-school/ds-platform/commit/a53f63369b47a7d75702e4efd03241b0d00d1eeb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4604](https://github.com/doctor-school/ds-platform/issues/4604) ADR-0016 design §2.1: `old_platform_people` holds the account, its consent source and the old registration date only. Contract migration 0092 drops `webuser_id`, `bubble_user_id`, `source_modified_at`, `first_imported_at` and `last_imported_at` with their unique constraints; the old ids, the source date and the run times live in `migration_crosswalk`, where 0089 carried every value. The `agent_ro.old_platform_people` view reads the three kept columns.

- [#4668](https://github.com/doctor-school/ds-platform/pull/4668) [`6457a82`](https://github.com/doctor-school/ds-platform/commit/6457a82a6bdaeddd0775988a43e6ba6cfd7e76c1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.20 ([#4604](https://github.com/doctor-school/ds-platform/issues/4604)): the people level of the old-platform cleansing step — a pure, deterministic person matcher (exact keys: the same old id or e-mail; probable rules with named thresholds: phone + surname, full name + birth date, full name + settlement + specialty), the never-auto rules (a shared phone, a bare full name, two rows that both have an IdP subject, a pair into a live account on anything but a contact verified on it at the IdP, a row reaching a live account only through another row, a pair whose merge was undone, a group that would join a queued relation), per-field survivorship (confirmed > newer > more complete > source priority), and the merge itself: the merged person row is retired and one `merge_log` row written in one transaction; a merge with dependent rows (foreign keys to `users.id` plus a schema-pinned list of person columns without one), a retired or missing side refuses with no write; a re-run never redoes an undone merge and counts an already active one as unchanged; an undo restores the exact pre-merge state; `resolvePerson` follows active merges from the crosswalk to the live row. Queued pairs are returned, not persisted; the report carries counts only.

- [#4788](https://github.com/doctor-school/ds-platform/pull/4788) [`18010a5`](https://github.com/doctor-school/ds-platform/commit/18010a5c55d7463f7bc71918f6bc4438d1cc7967) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.16 ([#4605](https://github.com/doctor-school/ds-platform/issues/4605)): the medical organisation reference book. New table `med_organisations` (`frmo_id` unique, `title`, `short_title`, `ogrn`, `inn`, `settlement_id`, `address`, `type`, `parent_id`, `retired_at`; generated search columns with pg_trgm GIN indexes) and `organisations.med_organisation_id`, migration 0096. `pnpm frmo:load <csv>` loads it from FRMO's CSV, idempotent by `frmo_id`, and prints a run report; an organisation closed in FRMO or gone from it is stamped retired, never deleted, and a partial or defective file changes nothing. `GET /v1/public/med-organisations/search?q=…&limit=…&settlementId=…&regionId=…` (public) returns organisations by word prefix of the short or full name and by similar spelling of the short one, each with its settlement and region; retired ones are not offered.

- [#5032](https://github.com/doctor-school/ds-platform/pull/5032) [`88ef265`](https://github.com/doctor-school/ds-platform/commit/88ef26538a9091604744bd4f7006a7ffe92616bc) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4606](https://github.com/doctor-school/ds-platform/issues/4606) (ADR-0016 design §2.21): the table `files` holds one row per stored photo, logo and cover, and `users`, `experts`, `organisations`, `projects` and `event_recordings` link to it. Migration 0110 makes the rows and links for the existing keys. An upload writes the file row with its size and SHA-256, the link and the old key; every read signs the URL from the link. A file two entities share is deleted only after its last link. No API response changes.

- [#4808](https://github.com/doctor-school/ds-platform/pull/4808) [`13dde8d`](https://github.com/doctor-school/ds-platform/commit/13dde8da57c6c17ed19412cc770215efd7cd028b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.1, §2.20 ([#4607](https://github.com/doctor-school/ds-platform/issues/4607)): `old-platform:people` writes a doctor's workplaces to `doctor_workplaces` — one row per old workplace and position, with the string as written and the link to the FRMO organisation. The list is written once, to an account that has no workplace yet. The link then follows the crosswalk and is refused when the organisation lies in another region than the doctor's settlement or is retired; a row the doctor chose is never touched. `old-platform:cleanse` keeps the abbreviations of medical universities and their former academies that fit several cities («ФГБОУ ВО СГМУ», «ФГБОУ ВО КГМА») queued.

- [#4799](https://github.com/doctor-school/ds-platform/pull/4799) [`7cffddb`](https://github.com/doctor-school/ds-platform/commit/7cffddbe87d17daab69cdf50fa776e5c9f41ee5d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.1 ([#4607](https://github.com/doctor-school/ds-platform/issues/4607)): the table `doctor_workplaces` — a doctor's workplaces, each linked to a medical organisation of the FRMO book or kept as the old platform's string, with the position, the main flag and the period (expand migration 0097, an `agent_ro` view, the workplace and the position masked in the audit ledger). `old-platform:cleanse` now matches the old workplace strings to the open FRMO organisations by short or full name, the legal form included: one organisation of that name is applied; several, none, or a string too generic to mean one stay queued with the source string.

- [#4838](https://github.com/doctor-school/ds-platform/pull/4838) [`b2a35f5`](https://github.com/doctor-school/ds-platform/commit/b2a35f5e6a47acca98e092c45efb2df00be8048d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.4, §2.20 ([#4608](https://github.com/doctor-school/ds-platform/issues/4608)): `old-platform:people` writes a doctor's old association marks to `memberships` — one row per mark with the association-member role, the string as written and the link to the association where the crosswalk applies one. The list is written once, to an account that has no association membership yet. The link then follows the crosswalk and is cleared when the organisation is retired; a membership the doctor or an organisation entered, a revoked one and a staff one are never touched. A mark whose organisation another active membership of the doctor holds, an earlier mark of the same list included, is kept with its string alone and is counted.

- [#4834](https://github.com/doctor-school/ds-platform/pull/4834) [`7de53a3`](https://github.com/doctor-school/ds-platform/commit/7de53a3ced7fe7957d6ea7b368b2691796c937e9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.3, §2.4 ([#4608](https://github.com/doctor-school/ds-platform/issues/4608)): the table `memberships` — a person's staff role in an organisation or membership of a professional association, with the period, the revocation and the source (expand migration 0098, an `agent_ro` view, the organisation and the source string masked in the audit ledger); the database allows one active staff membership per person. The migration adds the organisation role «Профессиональная ассоциация», which the organisation form of the admin then offers. `pnpm associations:load` adds the starting list of 43 associations as draft organisations; an organisation that exists gets only the kind, with its version raised. `old-platform:cleanse` matches the old association strings to them by title or alias, and drops the clinics entered as associations.

- [#4956](https://github.com/doctor-school/ds-platform/pull/4956) [`1414aa6`](https://github.com/doctor-school/ds-platform/commit/1414aa60bc31765a8ef3900653b65e8a3b2e4efb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-17 ([#4609](https://github.com/doctor-school/ds-platform/issues/4609)): an event's partners are organisations picked from «Организации», not typed text. Migration 0103 adds `event_organisations` (role, partnership level, note, one active primary per event), the `partnership_levels` reference book and `project_organisations.partnership_level_id`, and carries every name of `events.partner_ref` into a link: a published organisation with the same title is reused, otherwise one is created. New `/v1/admin/event-partners` endpoints and `GET /v1/admin/partnership-levels`; the event page in the admin gains the «Партнёры» tab in place of the free-text field, and copying an event carries its active partner links. The public event read fills `partners` from the links — one entry per organisation, the primary first — so a page that read «A, B» now reads «A · B».

- [#4842](https://github.com/doctor-school/ds-platform/pull/4842) [`36e5b8b`](https://github.com/doctor-school/ds-platform/commit/36e5b8b489c896d3f6f873467bccfeb81b740720) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.10, §2.20 ([#4611](https://github.com/doctor-school/ds-platform/issues/4611)): `old-platform:speakers` carries the old platform's speakers into `experts` as drafts with their regalia and source dates, and sets the account link the old staff confirmed, with the audit source «migration». An expert already in DS for the same person is reused; possible doubles go to `merge_candidates`; link conflicts are listed by reason and DS ids. A link an editor set, changed or cleared is never touched, and a second run writes nothing.

- [#5198](https://github.com/doctor-school/ds-platform/pull/5198) [`4adbf24`](https://github.com/doctor-school/ds-platform/commit/4adbf243c92bd87d84136969d88c3bd36eb42d92) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#4612](https://github.com/doctor-school/ds-platform/issues/4612): `old-platform:events`, an operator command of the old-platform migration. It writes the old events into `events` with their projects, partners, associations, specialties and recordings. An event with the archive flag and a recording that plays goes to the archive of past events on the doctor storefront; every other one arrives hidden. It runs after `old-platform:cleanse` and `old-platform:projects`, takes `--dry-run` and `--raw-prefix`, prints one JSON report and writes nothing on a second run. The cleansing now reads the association names of the events too.

- [#5187](https://github.com/doctor-school/ds-platform/pull/5187) [`0489827`](https://github.com/doctor-school/ds-platform/commit/0489827a50592095930e95c4e38a7032facc6075) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#4612](https://github.com/doctor-school/ds-platform/issues/4612): `old-platform:projects`, an operator command of the old-platform migration. It writes the old partners into `organisations`, the old projects into `projects` and the partners of projects into `project_organisations`, with the investor role and the partnership level. Organisations and projects arrive as drafts; an organisation that is in DS already under the same title is reused. It takes `--dry-run` and `--raw-prefix`, prints one JSON report and writes nothing on a second run. Run `old-platform:files` after it to set the logos and covers.

- [#5219](https://github.com/doctor-school/ds-platform/pull/5219) [`24fe8aa`](https://github.com/doctor-school/ds-platform/commit/24fe8aa6885999c5522508e8aedbe3780a250f5c) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#4612](https://github.com/doctor-school/ds-platform/issues/4612): `old-platform:programmes`, an operator command of the old-platform migration. It writes the people of the old events and projects, the old programmes with their moderators and speakers, the programme files, the photo reports and the posters of the recordings. A person of an old programme without a speaker card gets a draft expert linked to their account. It runs after `old-platform:speakers`, `old-platform:events` and `old-platform:files`, takes `--dry-run` and `--raw-prefix`, prints one JSON report and writes nothing on a second run. A later run of `old-platform:events` keeps a measured length while the stored recording stays, and gives a new video its own length.

- [#4966](https://github.com/doctor-school/ds-platform/pull/4966) [`778a432`](https://github.com/doctor-school/ds-platform/commit/778a43299cb69b56c427464b214680d82716bd3f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.22 ([#4613](https://github.com/doctor-school/ds-platform/issues/4613)): the outgoing-message log. Migration 0104 adds `message_log`, partitioned by month on `sent_at`. The API writes one row per finished e-mail to an account (provider, provider message id, or the failure class) and one `queued` row per SMS code asked of the identity provider; no address, subject, body or code is stored, and the log never fails, delays or repeats a message. A people merge no longer counts `message_log` rows as a blocking reference. `agent_ro.message_log` exposes the row without its template and provider message id.

- [#4998](https://github.com/doctor-school/ds-platform/pull/4998) [`52028aa`](https://github.com/doctor-school/ds-platform/commit/52028aa05d0a6045340ff413182cc5790ef55605) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4613](https://github.com/doctor-school/ds-platform/issues/4613): two operator commands of the old-platform migration. `old-platform:messages` writes the old mail history (`sendmail`, `maillog`, `sendler_log`) into `message_log`; `old-platform:requests` writes the old support requests (`feedback_form_ds`, `support_questions`) into the application queue as the kind `support`. Both send nothing, take `--dry-run` and `--raw-prefix`, print one JSON report of counts and write nothing on a second run. In production run the second one only when the release to roll back to already contains [#4972](https://github.com/doctor-school/ds-platform/issues/4972).

- [#4972](https://github.com/doctor-school/ds-platform/pull/4972) [`1ecd8d7`](https://github.com/doctor-school/ds-platform/commit/1ecd8d742da488cb36a8ee9ae6375ec2b961bc81) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-31, EARS-32 ([#4613](https://github.com/doctor-school/ds-platform/issues/4613)): the application queue gains the kind `support` («Обращение в поддержку») for the support requests of the old platform. It has no intake, no notices and no consent, and the daily purge neither expires nor erases it; the erasure on request and the account erasure still apply. Migration 0108 widens the kind check, makes `consent_purpose` and `consent_version_tag` nullable and adds `applications_consent_check`, which keeps them mandatory for every other kind. In the admin detail contract `consent` is `null` for this kind, and the page shows no «Согласие» section then. No row is written yet: the import is a separate change.

- [#4846](https://github.com/doctor-school/ds-platform/pull/4846) [`1ff94a7`](https://github.com/doctor-school/ds-platform/commit/1ff94a7430c70d110b76facd854d0e1e0bf414fa) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-32, 007 EARS-24 ([#4719](https://github.com/doctor-school/ds-platform/issues/4719)): the event's «Эксперты» tab warns under the name of a linked expert who is not published that the site does not show this expert; the link to the expert's card stands in the warning only for roles that may open the card. Active links no longer carry the «Активна» badge, on the event and on the expert; a retired link keeps «Отозвана». The expert selector of the event's tab shows before linking that an expert is not published. Pressing «Опубликовать» on an event counts such experts and the inline confirm warns how many of them will not be visible on the site; it never blocks, and a failed count says so. `GET /v1/admin/event-experts` items carry `expertStatus`. The hint of «Подпись спикера» says that the page shows the regalia under the name, or the position when there are none.

- [#4758](https://github.com/doctor-school/ds-platform/pull/4758) [`a87b36f`](https://github.com/doctor-school/ds-platform/commit/a87b36f47dede4e9c7ebb2509d4a8a11a2e0c695) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-1, EARS-5, EARS-10, EARS-11, EARS-13 ([#4755](https://github.com/doctor-school/ds-platform/issues/4755)): a course can lead to no document. The document kind gains `none` («Без документа» in the admin course form; the default stays `certificate`; migration 0094 only adds the enum value). For such a course the course card, the course header, the rules summary, the path and its outline name no certificate, НМО or document; the path read answers `document: null`. Courses of the two existing kinds read and render as before.

- [#4814](https://github.com/doctor-school/ds-platform/pull/4814) [`6ee14be`](https://github.com/doctor-school/ds-platform/commit/6ee14be5fbb3dc90fed3535326d04b87b51b8487) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-5 ([#4798](https://github.com/doctor-school/ds-platform/issues/4798)): an expert publishes with a family name, a given name and at least one of the professional role and the credentials; the affiliation, bio and photo are optional, and the same rule covers a save of a published expert. `409 PUBLISH_REQUIREMENTS_NOT_MET` names only what is missing; the either-or gap is one entry at `professionalRole`. The public event speaker line (`credentials`) carries the professional role when the credentials are empty and the link's caption does not already say it. The admin marks the gap at its field, opens the form from the refused publish, and explains the position, the regalia and the workplace with an example each. `<ExpertCard>` renders no line for an empty role.

- [#4833](https://github.com/doctor-school/ds-platform/pull/4833) [`35c640c`](https://github.com/doctor-school/ds-platform/commit/35c640c64547c9963608fa361514a5e15c1c1f35) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-26…EARS-30 ([#4816](https://github.com/doctor-school/ds-platform/issues/4816)): `POST /v1/public/applications/clinical-case`, the one-step form of the expert landing. One submission creates the Doctor.School account, or finds the one the email has, files a `clinical_case` application in the queue and answers with a sign-in hand-off. The admin «Заявки» gains the kind «Клинический случай». Expand migration 0099 widens two checks; the consent document `consent-author-application` has a new edition of 2026-12-15 that names the clinical case and the contacts typed in the form.

- [#4851](https://github.com/doctor-school/ds-platform/pull/4851) [`eaf07a6`](https://github.com/doctor-school/ds-platform/commit/eaf07a6fbb742a2bcf3a446da59a1ccab8d96942) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 050 EARS-19 ([#4821](https://github.com/doctor-school/ds-platform/issues/4821)): `createPublicListContract` is the one contract of a public list — its read (`q`, facets, `limit`), its answer (`{ data, total, listTotal, facets }`) and its URL state. `GET /v1/public/experts` answers on it: search by name, the facet `project`, 24 experts by default and up to 1000; the cursor is gone. A bad value in a list link, the events pages' links included, is dropped alone instead of voiding the whole link.

  050 EARS-1…18, EARS-21 ([#4821](https://github.com/doctor-school/ds-platform/issues/4821)): `@ds/listing` is the one list module of both sites: the bar with search and facets, the removable chips, the count line, «Показать ещё» and the list states, with the URL as the only state. The fields stand in `@ds/design-system/facet-fields`; the events filter is composed of the same fields and looks as before.

- [#5332](https://github.com/doctor-school/ds-platform/pull/5332) [`3c6335f`](https://github.com/doctor-school/ds-platform/commit/3c6335f0830d8ca0762028005697f765dd07fe06) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - The events pages of both sites run on the shared list module (050 EARS-10, EARS-23). The Academy page `/webinars` gets «Поиск по названию», which narrows the feed, the month, the month counts and «Идёт сейчас»; one wrong value in a link no longer changes the rest of it. The doctor reads ignore `city` until a read offers one, and a search no longer takes a kind out of the «Вид события» filter. On a desktop a result shorter than the filter panel stays in view beside it. The month grids stand under their toolbars at the distance of the canvas. `GET /v1/public/events`, `/month-counts` and `/live` take `q` and ignore a facet value that names no public record; the events reads answer `total` and the option names `value` / `label` beside the shipped fields, and refuse a search over 160 characters. `@ds/listing` gains `ListPanel`, `ListPanelSheet`, `HorizonMore` and `ListNavigationScope`. `@ds/design-system` no longer exports `EventsFilter` and its helpers: compose the fields of `./facet-fields` through `@ds/listing`.

- [#4850](https://github.com/doctor-school/ds-platform/pull/4850) [`6338e88`](https://github.com/doctor-school/ds-platform/commit/6338e888b194db94559ce3d4495cee8c88f28c28) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-11 ([#4847](https://github.com/doctor-school/ds-platform/issues/4847)): the team notice of a new application of any kind is one message in the team's Mattermost channel «DS Лиды» — the kind, the Moscow submission time and the admin link, no personal data — instead of an email to every `platform_admin` account, which is retired. The api posts through the optional `ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL`: one attempt, 5 seconds, the outcome on the row (`sent`, `failed`, or `skipped` while the variable is unset). The intake's answer and the «Заявка получена» letter do not change.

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

- [#2345](https://github.com/doctor-school/ds-platform/pull/2345) [`fdd6a73`](https://github.com/doctor-school/ds-platform/commit/fdd6a73db692d0d806dc502cb1179b0ee105ebf5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The congress intake now sends the participant the confirmation email its
  `accepted` answer has been promising ([#2304](https://github.com/doctor-school/ds-platform/issues/2304) / [#2305](https://github.com/doctor-school/ds-platform/issues/2305) / [#2306](https://github.com/doctor-school/ds-platform/issues/2306), feature 044 slice
  4). The mail names the event, its start in Moscow wall-clock time and the venue,
  and carries one branch: an address the platform did not know is told an account
  was created for it and that no password is needed, while an address that already
  had an account is told the registration was added to the account it already has.
  That branch lives in the inbox of the person the fact is about — the HTTP
  response stays the single `accepted` state on both paths, so the congress site
  still cannot tell the two apart.

  The send runs AFTER the transaction has committed and is never awaited by the
  response: a slow, unreachable or hostile relay can neither delay an accepted
  registration nor turn it into a refusal. Its outcome is not a log line. Each
  registration row now carries `confirmation_mail_status` (`sent` | `failed`) and
  `confirmation_mail_at`, added by migration `0038_registration_confirmation_mail`
  as nullable columns — `NULL` means no dispatch was ever attempted, which is what
  the platform-origin registrations read. The dispatcher re-reads that column
  before sending, so a participant who submits the form twice receives exactly one
  email, and a row left `failed` (or `NULL` by an interrupted attempt) sends again
  on the next submission. That is the entire recovery mechanism: no outbox, no
  scheduled sweep, nothing to operate.

  Deployments gain one REQUIRED key, `CONGRESS_SIGNUP_EVENT_VENUE`, the venue the
  mail names. `events` has no venue column and 044 adds no admin-editable
  settings, so the venue is a per-deployment constant of this congress exactly as
  the registration window is. It is validated with the other congress keys: unset
  or blank refuses every submission through the same generic refusal, before any
  side effect, rather than mailing a confirmation with a blank place in it.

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

- [#2342](https://github.com/doctor-school/ds-platform/pull/2342) [`871974f`](https://github.com/doctor-school/ds-platform/commit/871974f49b1fe9ead17b6b6cd76b248cb55689db) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The congress intake now accepts an address the platform already knows ([#2299](https://github.com/doctor-school/ds-platform/issues/2299) /
  [#2300](https://github.com/doctor-school/ds-platform/issues/2300) / [#2301](https://github.com/doctor-school/ds-platform/issues/2301), feature 044 slice 3). Where slice 2 refused such a submission
  generically, `POST /v1/congress/sign-up` attaches the registration to the
  account that address already has and leaves every field of that account's own
  profile byte-identical: the submitted surname, first name, patronymic,
  workplace, city, region and contact phone are stored on the registration row
  only. A congress form is not a profile editor, and an unauthenticated endpoint
  must never be able to rewrite an existing doctor's account.

  Both branches now run the SAME callback inside the same audited transaction, so
  the written state and the response are identical by construction rather than by
  two code paths agreeing. The registration insert is `ON CONFLICT (user_id,
event_id) DO NOTHING` and the consent row is written only when the published
  version differs from the one last recorded for that account and purpose — a
  repeat submission therefore answers exactly as the first one did and writes
  nothing new, while a submission made after the consent text was republished
  records exactly one fresh acceptance row at the new version.

  Every path answers with the one `accepted` state and HTTP 200. That single
  state is all the congress site needs to render its confirmation, and it is the
  reason the site cannot tell whether the address was already on the platform.

  The remaining difference between the two branches was latency — the new-account
  branch really does create a user in the IdP. `@TimingEqualized` now takes an
  optional route-specific floor, and the intake carries one: a conservative
  default of one second, overridable through the new `CONGRESS_SIGNUP_TIMING_FLOOR_MS`
  key and read per request, so raising it after a production measurement needs no
  redeploy. The platform-wide 40 ms auth-door floor is below either branch and
  equalised neither; the bare `@TimingEqualized()` used by the auth doors is
  unchanged. A floor that is not whole milliseconds refuses the intake through the
  same generic refusal as the other configuration keys, before any side effect,
  rather than silently reverting to the default.

  The confirmation email the success state promises still lands with slice 4
  ([#2304](https://github.com/doctor-school/ds-platform/issues/2304)–[#2306](https://github.com/doctor-school/ds-platform/issues/2306)).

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

- [#3882](https://github.com/doctor-school/ds-platform/pull/3882) [`2b6942d`](https://github.com/doctor-school/ds-platform/commit/2b6942d8a8ad3bb5482f51d22ca05dfbb82955da) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 025 EARS-9: when an event ends (007 `CloseRoom`), the room reports `attendance.confirmed` for every doctor with presence through `PointsEngine.record`, inside the end's transaction — presence share over the scheduled duration, below-threshold shares included; the seeded `accrual.participation` credits +2 Bre +1 Con at ≥ 30 %, `PointsCredited` after COMMIT only. EARS-10 engagement producers are deferred to [#3879](https://github.com/doctor-school/ds-platform/issues/3879).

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

- [#4849](https://github.com/doctor-school/ds-platform/pull/4849) [`99b5e60`](https://github.com/doctor-school/ds-platform/commit/99b5e603d9cbb007d81e7315d5fb8ace57be2bd4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-6/7/11/25/34/53 ([#4819](https://github.com/doctor-school/ds-platform/issues/4819)): a one-time code that Zitadel, the account mirror or the challenge store kept from going out now leaves exactly one `evt=auth.code_send_failed` error line with the flow, the step and the failure class. The line holds no identifier, user id, code or response body (EARS-30); an unknown account, an unconfirmed phone and an unverified email stay silent, a mailer failure keeps its own line (EARS-32), and every HTTP answer is unchanged (EARS-16).

- [#5050](https://github.com/doctor-school/ds-platform/pull/5050) [`8bfa131`](https://github.com/doctor-school/ds-platform/commit/8bfa131a73ea3a53d25019deb2bfd698e19c8dac) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-12 ([#5049](https://github.com/doctor-school/ds-platform/issues/5049)): a completed password reset ends every session of the person, the admin tier included — each admin session with one `auth.session.terminated` row (`reason: force`, `tier: admin`), and every admin sign-in started before it, pending or still at its password check. Every step of ending the admin access is attempted, also when the superadmin revokes a staff role (047 EARS-7). The first accepted code of an unverified account (EARS-41) goes through the same step. A storefront sign-out still leaves the admin session alone (011 EARS-2).

- [#4569](https://github.com/doctor-school/ds-platform/pull/4569) [`caad6eb`](https://github.com/doctor-school/ds-platform/commit/caad6eb5bb5972c6c2aea7c074c46c16f47d99ca) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-64 ([#4566](https://github.com/doctor-school/ds-platform/issues/4566)): the sign-in host's 7-day idle now only stops a `__Host-ds_login` record answering — an idle record no longer finalises an authorize silently or lets a code redeem, so the browser meets the form — and no longer terminates its Zitadel session. The storefront sessions linked to it, and the Zitadel back-channel logout that would revoke them, therefore no longer end 7 days after sign-in; they run to their 30-day end (ADR-0001 §6). The idle row and its cookie stay until that end, so a credential step in the same browser still replaces it (one shared session per browser), and sign-out (EARS-10) and subject revocation (EARS-65) still terminate its Zitadel session. The hourly purge removes only rows past their 30-day end. A foreign fingerprint, the 30-day end, a replacing credential step and subject revocation still terminate as before.

- [#4638](https://github.com/doctor-school/ds-platform/pull/4638) [`ed29868`](https://github.com/doctor-school/ds-platform/commit/ed29868f24e4b68dd0e5acf136c8f8ac3f45688f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 004 EARS-21 ([#4636](https://github.com/doctor-school/ds-platform/issues/4636)): an event cancelled after it was published now leaves «Будущие» and its counts on both storefronts at its start. The six-hour air-window grace stays for events that can be live; the month views still keep the cancelled event on its day.

- [#4530](https://github.com/doctor-school/ds-platform/pull/4530) [`d816416`](https://github.com/doctor-school/ds-platform/commit/d8164169be9d777fe8360709d08422d8d6359e47) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-18 ([#4428](https://github.com/doctor-school/ds-platform/issues/4428)): the admin lifecycle bar of a draft or published `platform` event offers «Отменить мероприятие» beside the forward action. It opens the EARS-16 inline confirm with «Статус сменится: … → Отменено.», the no-return line, a required «Причина отмены» select (Перенос / Решение партнёра / Спикер / Иное) and an optional «Текст для зрителей» with its «N из 1000 символов» counter; the confirm stays disabled until a category is picked, and it sends one `CancelEvent` with the category and the trimmed text. A cancelled event's page shows the lifecycle graph ending on «Отменено» after the state it left, no edit and no stream form, and a read-only «Отмена мероприятия» card (category, text or «Не указан», replacement or «Не назначена»). The cancel action is offered only to the platform administrator, who alone may run it.

  `@ds/api`: an edit of a terminal event is refused with a 409 message that names the event's actual state (`cancelled`), not «hidden».

- [#4746](https://github.com/doctor-school/ds-platform/pull/4746) [`3499813`](https://github.com/doctor-school/ds-platform/commit/3499813253d7a9e02020cae5094a88073e46bbd0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-13 ([#4734](https://github.com/doctor-school/ds-platform/issues/4734)): an event saved with a kind while that kind is being retired is no longer missing from the confirmed preview. An event create, an archival create, a copy and an edit that changes the kind now claim the kind, so the overlapping confirmation answers 412 `LIFECYCLE_IMPACT_STALE`, or the event write that waited behind the retire is refused. 012 EARS-5 ([#4737](https://github.com/doctor-school/ds-platform/issues/4737)): publishing an expert now locks the expert before its events, so it no longer deadlocks with an edit of the expert's link to the same event, which could end that edit with a 500.

- [#4736](https://github.com/doctor-school/ds-platform/pull/4736) [`96c1f07`](https://github.com/doctor-school/ds-platform/commit/96c1f07814277a9fa666d803471895a34c6756e8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-13 ([#4664](https://github.com/doctor-school/ds-platform/issues/4664)): a link written while a project or direction is being retired no longer lands unseen. Event, organisation, expert, specialty and adjacency link writes, and an event copy, now claim the parent row, so the overlapping confirmation answers 412 `LIFECYCLE_IMPACT_STALE` or the write meets the retired parent. The direction lifecycle preview now also covers event-direction links: retiring a published direction lists its active links to public events, and a link added after the preview makes the confirmation stale. Retiring a draft direction or restoring a retired one lists no affected row, because nothing public changes.

- [#5294](https://github.com/doctor-school/ds-platform/pull/5294) [`c0b6da8`](https://github.com/doctor-school/ds-platform/commit/c0b6da853401d23d93117224ef81b339a95f3e15) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 014 EARS-9 ([#5265](https://github.com/doctor-school/ds-platform/issues/5265)): the tab «Записи» of «Мои события» and its count hold the `in_archive` legacy events of the doctor beside the `ended` ones, newest first, on both storefronts; `MyEventState` gains `in_archive`. A retired registration and a registration of a retired event are in neither tab and in neither count.

- [#5270](https://github.com/doctor-school/ds-platform/pull/5270) [`374a0c8`](https://github.com/doctor-school/ds-platform/commit/374a0c8d2e3f22ce85006da39f996901003502ef) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 023 EARS-11 ([#5257](https://github.com/doctor-school/ds-platform/issues/5257)): the rules summary of a course with exactly one lesson speaks of its steps — «Следующий шаг открывается, когда пройден предыдущий. Курс засчитывается, когда пройдены все шаги.» — and names their order only while the rules open them one after another. Migration 0125 makes the live course «Ортобиология» one module with one lesson, «Опасная игра», and the same 20 steps; every doctor keeps the steps done, the current step and the points, and the end of the lesson is credited once.

- [#5230](https://github.com/doctor-school/ds-platform/pull/5230) [`5edb1b3`](https://github.com/doctor-school/ds-platform/commit/5edb1b37eed552944a93e87120d6ba88c7a45322) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 024 ([#4094](https://github.com/doctor-school/ds-platform/issues/4094), [#4479](https://github.com/doctor-school/ds-platform/issues/4479), [#4478](https://github.com/doctor-school/ds-platform/issues/4478), [#4314](https://github.com/doctor-school/ds-platform/issues/4314), [#4477](https://github.com/doctor-school/ds-platform/issues/4477), [#4954](https://github.com/doctor-school/ds-platform/issues/4954)): the course path is laid out by CSS, so a phone gets the phone path from the first paint and never scrolls sideways. The line under «Путь курса» follows the resolved rules as the course header does; the header says all lessons are open at once also WHILE the order alone frees them, and says nothing of the opening WHILE no one rule is true of every lesson. The document's node says what the course needs, the club's what it is. The rules editor offers no change of a setting on a scope that may not hold it. `counts` of an exit test in the path and step reads follows `test.exitRequired`.

- [#4958](https://github.com/doctor-school/ds-platform/pull/4958) [`a73620b`](https://github.com/doctor-school/ds-platform/commit/a73620bacba54ae59c5e1206578deb2f637544c2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-31 ([#4951](https://github.com/doctor-school/ds-platform/issues/4951)): a rule change saved while a lesson of the course is unpublished for an edit is judged with that lesson counted. It no longer completes the module or the course, sends no course completion and records no points for a doctor who has not passed the hidden lesson, whichever choice about earned completions the staff made; a doctor who had done the course keeps it under «Сохранить заработанные зачёты». The count of the change dialog is made on the same basis. A doctor who finishes the visible part of the course during the edit completes it, as before.

- [#4964](https://github.com/doctor-school/ds-platform/pull/4964) [`7fdbb55`](https://github.com/doctor-school/ds-platform/commit/7fdbb550f2e221f5b1d70ea8b2a6d9ac214d9bef) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-31 ([#4960](https://github.com/doctor-school/ds-platform/issues/4960)): what «Потребовать заново» takes from a doctor while a lesson of the course is unpublished, or before it is, is no longer given back, neither when that or another lesson is published again, nor by a later rule change the doctor does not meet, nor by a repeated fact that finishes nothing or a cleared attendance mark: the lesson, the module and the course stay not done until the doctor meets the new rules. The change is judged by the steps of the lesson as the doctors last saw them (new column `learning_lessons.seen_steps`, migration 0106), so the change dialog counts the doctors it takes the completion from whatever the edit adds, replaces or removes. A module or course the doctor has is judged without the unpublished lessons they finished it without; a doctor who meets the new rules keeps it, and a republish with no such change keeps every earned completion, as before.

- [#5355](https://github.com/doctor-school/ds-platform/pull/5355) [`15b946b`](https://github.com/doctor-school/ds-platform/commit/15b946b28ad14f31e86cf4e6b247f18dda3579c0) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 024 EARS-18 ([#5307](https://github.com/doctor-school/ds-platform/issues/5307)): a required entry test holds only the steps that stand after it in the lesson. Before, it held every other step, so a lesson whose entry test was not its first step could not be started: the first step waited for the entry test and the entry test for the step before it. Now the steps before the entry test open in their usual order, the entry test opens by the rule of its own place, and the steps after it wait for its submission. A lesson that begins with its entry test is unchanged. The header of a one-lesson course names the order of the steps at any place of the entry test, and the hint at a test's kind in the admin says which steps wait.

- [#4892](https://github.com/doctor-school/ds-platform/pull/4892) [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 031 EARS-1…EARS-8, EARS-10, EARS-15 ([#4827](https://github.com/doctor-school/ds-platform/issues/4827)): the Academy has a page for every published expert at `/experts/{slug}`. It shows the person in the header, their broadcasts on both sites as running, upcoming and past ones with «Показать ещё», and their projects with the role in each. A section without content is absent; one that could not be read says so and offers «Повторить». The expert cards of the Academy home and the speaker names on the Academy event pages lead to it; an unknown, draft or retired expert answers the site's 404. doctor.school has no such page and its speaker names stay plain.

  New in the packages: `href` of `ExpertCard`, `ExpertHero`, `ExpertSection`, `ExpertSectionSkeleton` and `ExpertProjects` in `@ds/design-system/blocks`; `@ds/events-storefront/expert-broadcasts`, with `BlockFailed` and `RecoveredBlock` in `./block`; `ListFailed` of `@ds/listing` with an own `retry`; `singleTabStop` of `WebinarCard`.

- [#4474](https://github.com/doctor-school/ds-platform/pull/4474) [`4c4bf8e`](https://github.com/doctor-school/ds-platform/commit/4c4bf8e7ac7994477e87a13ba35b6f099a1ac21f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 [#4472](https://github.com/doctor-school/ds-platform/issues/4472): the Telegram Bot API client's idempotent reads (`getMe`, `getChat`, `getChatMember`, `getFile`, `deleteWebhook`) give each attempt 3 s and make up to 4 fresh attempts on a timeout or network error, each logged as its own call. From the RF hosting about one in four new connections to `api.telegram.org` stalls at the handshake, and a fresh socket usually gets through. The source check therefore binds the channel instead of failing with «Telegram недоступен» on one stalled connection. When every attempt fails, it still reports «Telegram недоступен».

- [#5140](https://github.com/doctor-school/ds-platform/pull/5140) [`616cad3`](https://github.com/doctor-school/ds-platform/commit/616cad39e16fa6aee9df20277b7ff421323994c4) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 052 EARS-9 ([#5128](https://github.com/doctor-school/ds-platform/issues/5128)): in an event that hides its number of participants the live results of a poll no longer tell by their timing how many people voted. `poll-results` goes to the room every 5 seconds while a poll is open, whether votes came or not, and once more after a closing; a vote by itself sends nothing. An event that shows the number keeps the sending after votes, at most once a second. Polls stay switched off in production.

- [#3381](https://github.com/doctor-school/ds-platform/pull/3381) [`7c196df`](https://github.com/doctor-school/ds-platform/commit/7c196df34bf9d8b4299f1d6c8778f7e02eaae065) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1468](https://github.com/doctor-school/ds-platform/issues/1468): one runtime-env contract (`@ds/schemas/runtime-env`) lists the variables production's `api.env` must set. A production api boot (`NODE_ENV=production`) now refuses at env load, naming every missing contract variable (`DATABASE_URL`, `AUDIT_IDENTIFIER_PEPPER`, `LIFECYCLE_IMPACT_TOKEN_SECRET`; blank or `<placeholder>` counts as missing), instead of crash-looping later in DI construction; the prod release checks the same contract on the box before any state change.

- [#2727](https://github.com/doctor-school/ds-platform/pull/2727) [`5922a37`](https://github.com/doctor-school/ds-platform/commit/5922a373daa5fd617f2b3076cf7ea9be97f4c32b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Events storefront wave 2 ([#2028](https://github.com/doctor-school/ds-platform/issues/2028)), the read contract of the month view and the facet panel on both hosts. The Academy reads take the 014 facets Проект, Эксперт, Тема as the repeatable slug lists `project`, `expert`, `topic` of the one listing codec (`ACADEMY_EVENT_FACETS_QUERY_CODEC`, `parseAcademyEventFacets`): `GET /v1/public/events?timeframe=…`, `?month=YYYY-MM` and `/month-counts?year=YYYY` narrow alike — values of one facet OR together, the facets AND together; a malformed slug is a 400, a slug nothing carries reads empty, and a facet on the bare legacy read is a 400. A horizon listing page carries the additive `facets { project, expert, topic }` options block (`{ slug, title, count }`, each counted under the other facets; zero-yield options stay listed at 0). The doctor storefront gains `GET /v1/storefront/doctor/events/month-counts?year=YYYY` with the month read's facets and posture, answering the Academy `MonthlyEventCount[12]`. The doctor month read `GET /v1/storefront/doctor/events/month` now covers the whole month — past days count their ended events — and carries `entries`, the month's events in the Academy `MonthBroadcastEntry` shape (the month grid's pills). The doctor feed `GET /v1/storefront/doctor/events` carries the additive `facets { city, kind }` options block in the same `{ slug, title, count }` item shape (counted under the other doctor facets over the tense's reach; a city option's `slug` is the city value). Every `MonthBroadcastEntry` (the Academy `?month=` read and the doctor month `entries`) gains `participationFormat`, so a month pill states its time in the viewer's zone like the feed card (offline in МСК). Both feed reads carry the api's «сегодня» as `today` (`YYYY-MM-DD`, МСК, the doctor month read's field): the doctor feed at the top level, the Academy horizon page inside `horizon` — the events page takes its one today from the read it renders with.

- [#2622](https://github.com/doctor-school/ds-platform/pull/2622) [`22c8d1e`](https://github.com/doctor-school/ds-platform/commit/22c8d1ef07a7ebf501389b75ae8b1309eb3e0de9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One event-time formatter (004 EARS-12 as amended): `formatEventTime` in `@ds/schemas` presents an online/hybrid event in the viewer's zone and an offline one in Moscow, with an explicit «МСК» / «GMT±N[:MM]» label and grouping keys of the shown time; `@ds/events-storefront` re-exports it and adds `useViewerZone()` (`./ui`); the design system adds the `min-w-zone-label` token. Every former Moscow-time copy (portal, admin, auth-flow, doctor feed, event page, mailer) now delegates to it pinned to Moscow — output unchanged.

- [#2627](https://github.com/doctor-school/ds-platform/pull/2627) [`7050d95`](https://github.com/doctor-school/ds-platform/commit/7050d95ab7601df9b1f28d319f4a7eacbc745616) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Code emails say «Введите код в уже открытой вкладке…» instead of «Введите его…», which read as the password in the re-registration letter.

- [#2620](https://github.com/doctor-school/ds-platform/pull/2620) [`31343af`](https://github.com/doctor-school/ds-platform/commit/31343af5899779d1bfd135ac3abfaf720eac8e48) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A successful sign-in by code (003 EARS-13) — `/v1/auth/login/otp`, `/v1/auth/verify` and the doctor-host `/v1/storefront/doctor/verify` — now forgives the per-user rate-limit window for that address exactly as a password login does; the per-IP / per-ASN windows stay intact and a wrong code forgives nothing.

- [#2629](https://github.com/doctor-school/ds-platform/pull/2629) [`a8c9928`](https://github.com/doctor-school/ds-platform/commit/a8c99284bc664bc08ca486da4908dc017c2180ef) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Events: a new event with a Cyrillic title keeps its words in the slug — the title is transliterated through the canonical taxonomy slugify (`kongress-po-ortobiologii-…` instead of `event-…`); existing slugs are unchanged.

- [#2647](https://github.com/doctor-school/ds-platform/pull/2647) [`39d88c9`](https://github.com/doctor-school/ds-platform/commit/39d88c9cdfebddbeb20f0e61c88fa8122dd2f773) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - An email address typed in a different letter case now finds the existing account (003 EARS-16, 044 EARS-7): the Zitadel account lookup behind Congress sign-up, sign-in by code and password reset matches the email case-insensitively, so a repeat Congress sign-up no longer fails with 503 and the code / reset letters reach the account's owner.

- [#2662](https://github.com/doctor-school/ds-platform/pull/2662) [`72b1a79`](https://github.com/doctor-school/ds-platform/commit/72b1a79269928b1cf68d41a154e15a513d27fe0b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Verify an account's email after a proven password reset and before automatic sign-in, so an unverified registrant can finish recovery and subsequently sign in by email code.

- [#2692](https://github.com/doctor-school/ds-platform/pull/2692) [`7e76d4c`](https://github.com/doctor-school/ds-platform/commit/7e76d4c54600e36a054d2664af4ff2d55db2c5a7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - EARS-13 ([#2684](https://github.com/doctor-school/ds-platform/issues/2684)): the per-IP auth rate-limit window splits by door. Verification doors (password login, code login, verify, password-reset-complete) give back their own per-IP unit on success, so 20 / 15 min per IP counts failed verifications; sending doors (code request, register, resend, password-reset request, sign-in hand-off) consume their own per-IP window of 60 / 15 min. Per-user and per-ASN are unchanged; `RATE_LIMIT_PER_IP_15MIN` moves both per-IP windows.

- [#2737](https://github.com/doctor-school/ds-platform/pull/2737) [`c5b00a4`](https://github.com/doctor-school/ds-platform/commit/c5b00a46231c2505c378df27fc0856f07260483b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 046 revision copy ([#2734](https://github.com/doctor-school/ds-platform/issues/2734)): the needs-revision letter no longer prints a second full stop after a committee comment that already ends with `.` `!` `?` or `…`, and the author's cabinet shows the revision deadline with its year («до 22 декабря 2026, 23:59 МСК»).

- [#2834](https://github.com/doctor-school/ds-platform/pull/2834) [`1266211`](https://github.com/doctor-school/ds-platform/commit/12662112e88dbbbf0b202207fa961796f39ff6aa) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Doctor events feed ([#2830](https://github.com/doctor-school/ds-platform/issues/2830)): the kind facet now offers only published event kinds. After an editor retires a kind, it disappears from the facet; events that carry it keep their kind label on the card (012 EARS-28, 019 EARS-17).

- [#3915](https://github.com/doctor-school/ds-platform/pull/3915) [`53e43e0`](https://github.com/doctor-school/ds-platform/commit/53e43e0d5ebdab6e93517e9b8cd149e487284a33) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2885](https://github.com/doctor-school/ds-platform/issues/2885): the doctor events reads (`GET /v1/storefront/doctor/events`, `…/month`, `…/month-counts`, `…/live`) target a signed-in doctor on the specialty their profile holds, even with no `__Host-ds_specialty` cookie, and the profile wins over a stale cookie of another specialty (019 EARS-3, 017 LD-2). A guest is unchanged: the cookie when present, the untargeted read when not.

- [#5362](https://github.com/doctor-school/ds-platform/pull/5362) [`567eec4`](https://github.com/doctor-school/ds-platform/commit/567eec4a48d74adbadee54adcac077b6eec43bc9) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - `targeting.defaultScopeEmpty` of the doctor events reads is now `true` for a visitor who has chosen no specialty (a guest, or a signed-in doctor with none), because their default feed reads every specialty (019 LD-9, [#2918](https://github.com/doctor-school/ds-platform/issues/2918)). The events page therefore reads «События по всем специальностям» and shows «Все специальности» selected, as the feed does. A visitor with a specialty is unaffected.

- [#2952](https://github.com/doctor-school/ds-platform/pull/2952) [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A signed-in visitor opening their own congress sign-in link is now redirected by the server straight to the account, with no login page shown. The api gains a read-only `POST /v1/auth/login/otp/handoff/own` check (session required; never redeems the link or sends a code).

- [#3625](https://github.com/doctor-school/ds-platform/pull/3625) [`0de09b0`](https://github.com/doctor-school/ds-platform/commit/0de09b0e5028f60944ba34582302bbb28d9c3728) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Storefront session switch-over (003 EARS-8 amended, [#3175](https://github.com/doctor-school/ds-platform/issues/3175)): a storefront session the storefront callback did not mint from a sign-in-host record — no Zitadel session id, or no storefront client — is refused on every read (auth hook, refresh, logout): it resolves to no subject, is deleted with a `SessionRevoked` (`force`), and is never refreshed. The Redis store parses records against their stored shape instead of casting, and `SessionService` no longer refreshes through the BFF client. The switch-over note and its post-release verification are in `operations/auth-operations.md`.

- [#3502](https://github.com/doctor-school/ds-platform/pull/3502) [`ff5db15`](https://github.com/doctor-school/ds-platform/commit/ff5db156d853a5ab755d8f022638e0df7d946374) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A request refused by a per-IP auth rate-limit window now answers 429 with `Retry-After` in whole seconds until that window resets (003 EARS-13). A refusal by the per-user window stays header-less (003 EARS-16), and so does a refusal by the per-ASN window: a whole network shares it, so its reset reflects other clients' traffic.

- [#3417](https://github.com/doctor-school/ds-platform/pull/3417) [`b9aa9ea`](https://github.com/doctor-school/ds-platform/commit/b9aa9eaf3a02e7ae2c879351bc775de2f82b2fa2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3412](https://github.com/doctor-school/ds-platform/issues/3412): a failed api boot (a module's `onModuleInit`, `createApiApplication` or `listen` rejecting — e.g. data-prod Postgres unreachable after a provider reboot) now logs the error, reports it to GlitchTip (`Sentry.captureException`), flushes for at most 2 s and exits with code 1, so Docker's `restart: unless-stopped` retries the boot. Before, with `SENTRY_DSN` set the Sentry SDK's `warn`-mode unhandled-rejection handler kept the process alive with no HTTP listener.

- [#3430](https://github.com/doctor-school/ds-platform/pull/3430) [`2b93353`](https://github.com/doctor-school/ds-platform/commit/2b933531dd53c1470880aa78daec1258eaab3d34) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3421](https://github.com/doctor-school/ds-platform/issues/3421): the Postgres pool now bounds opening a connection (TCP connect + startup handshake) with `connectionTimeoutMillis`, default 5000 ms (api: `DATABASE_CONNECT_TIMEOUT_MS`). A boot against an unresponsive data box rejects within that bound, so the boot-failure exit path exits 1 and the restart policy retries, instead of the process hanging forever. pg-pool applies the same bound to waiting for a free pooled client: with every pool client busy, a request that waits longer than the bound now fails (5xx) instead of queueing.

- [#3916](https://github.com/doctor-school/ds-platform/pull/3916) [`9402011`](https://github.com/doctor-school/ds-platform/commit/9402011d777659ccafab1e4556ee75ea1acdf907) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3424](https://github.com/doctor-school/ds-platform/issues/3424): a registration that takes an offline seat (an offline event, or a hybrid event while offline seats remain) now counts `events.seats_left` down by one in the registration's own transaction, under a row lock, so the event page turns «Мест нет» / «Участвовать онлайн» by itself when the last seat is taken and concurrent registrations for the last seat yield exactly one success (the rest get the existing 409 `sold-out`). `seats_left = null` (no limit), online events and repeated registrations take no seat (020 EARS-9 / LD-5).

- [#3537](https://github.com/doctor-school/ds-platform/pull/3537) [`451919a`](https://github.com/doctor-school/ds-platform/commit/451919ab4c991853b71874e44ccbcf910f730c58) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A correct email code entered right after sign-up is no longer refused (003 EARS-41, [#3525](https://github.com/doctor-school/ds-platform/issues/3525)). The email-code paths (code submission, resend, login-code and reset requests) resolve their subject from the `users` mirror, written synchronously at registration, and read it from Zitadel by id (`GET /v2/users/{id}`); the eventually consistent Zitadel user search answers only a mirror miss. Every miss and fault stays the one generic failure (EARS-16).

- [#3552](https://github.com/doctor-school/ds-platform/pull/3552) [`3f66714`](https://github.com/doctor-school/ds-platform/commit/3f66714944aee6aed96c76fcf5037a0d1f2b312b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3539](https://github.com/doctor-school/ds-platform/issues/3539): wrong passwords no longer lock an account. IdP provisioning turns the Zitadel password lockout off (`maxPasswordAttempts = 0`) on every environment and reads it back fail-closed, because a lock signed the person out of every device and anyone who knew their address could trigger it. Guessing stays bounded by the per-user / per-IP / per-ASN rate limits and captcha, whose windows now live in Redis so a restart, deploy or second replica cannot reset them; a password login the limiter refuses is audited as `auth.login.failure` reason `throttled` (003 EARS-15, ADR-0001 §7).

- [#3861](https://github.com/doctor-school/ds-platform/pull/3861) [`6ceb6fb`](https://github.com/doctor-school/ds-platform/commit/6ceb6fb7e383924ff21a9fc31637e55bef7c50bb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The auth audit ledger hashes the normalized sign-in identifier (trim + NFKC + lower-case), so variant spellings of one login record one `identifier_hash` ([#3555](https://github.com/doctor-school/ds-platform/issues/3555)).

- [#3577](https://github.com/doctor-school/ds-platform/pull/3577) [`f095e1c`](https://github.com/doctor-school/ds-platform/commit/f095e1c4577ad04b6267ef281919107cdf50a4b6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3572](https://github.com/doctor-school/ds-platform/issues/3572): both media sweeps (the cleanup worker and the upload reconciler) now keep an object any registered media slot still references, including `organisations.logo_ref`; the reference predicate iterates one `MediaSlotRegistry` that modules outside taxonomy extend from their own `onModuleInit`.

- [#3587](https://github.com/doctor-school/ds-platform/pull/3587) [`3d480a4`](https://github.com/doctor-school/ds-platform/commit/3d480a4c06905cf91f8904d45c7c12318ef7a3ac) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3585](https://github.com/doctor-school/ds-platform/issues/3585): the sign-in host form entry gets a NAT-sized ceiling. Opening `/login`, `/register` or `/reset` on the sign-in host now counts in its own `sign-in-host:entry` per-IP bucket of 1200 per 15 minutes — the storefront entry's sizing — instead of falling back to the password limiter's 20, so people behind one shared address (a hospital, a congress hall) are no longer refused when they open the sign-in form; a page view never spends the EARS-13 credential budget (003 EARS-69, ADR-0015 §4 req. 9).

- [#3790](https://github.com/doctor-school/ds-platform/pull/3790) [`a614b79`](https://github.com/doctor-school/ds-platform/commit/a614b7973c94a37d6ee6e54b065f4736243c5e5d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A silent (`prompt=none`) sign-in-host entry now counts only in the silent-check bucket, so a tripped entry limit ends it with `login_required` (a quiet guest render) instead of a throttled refusal; interactive entries keep their per-IP and per-ASN ceiling.

- [#3833](https://github.com/doctor-school/ds-platform/pull/3833) [`2e860af`](https://github.com/doctor-school/ds-platform/commit/2e860af065ff0064b2f482b8731a2b7f2786966c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3595](https://github.com/doctor-school/ds-platform/issues/3595): IdP provisioning no longer stores sign-in, phone-confirmation or password-reset SMS and email texts as `?`. Request bodies reach curl on stdin, because a Windows curl turned Cyrillic in its arguments into `?` before sending. A shell whose jq mangles non-ASCII is refused before any write. Every message-text write is read back, and a stored copy that differs from the source fails the run.

- [#3640](https://github.com/doctor-school/ds-platform/pull/3640) [`96ede31`](https://github.com/doctor-school/ds-platform/commit/96ede313887dfaf5f72190894169a90f7df2258e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A live эфир that started before Moscow midnight stays in «Будущие» while it runs (004 EARS-9, [#3639](https://github.com/doctor-school/ds-platform/issues/3639)): the one horizon codec marks a range that holds today as `running`, and the shared `event-horizon-where.ts` clause then also selects every `live` event that started before the range's start — on the Academy listing and the doctor feed (and the home nearest-events block built on it), their «Показать ещё» resolution and the doctor facet reach. A later window and the reach past a moving edge never hold it, so it is listed once and never counted again as lying beyond; `ended`/`archived` still drop.

- [#3666](https://github.com/doctor-school/ds-platform/pull/3666) [`e14c930`](https://github.com/doctor-school/ds-platform/commit/e14c930bcf16cf120b706a1757fedb9aa0c822bb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Silent check on the other storefront ([#3660](https://github.com/doctor-school/ds-platform/issues/3660), 003 EARS-63): a browser prerender or navigational prefetch of a checkable page (`Sec-Purpose: prefetch` / `prefetch;prerender`, e.g. Chrome's address bar, also when the legacy `Purpose: prefetch` is sent beside it) is now refused with `503`, so the browser discards it and the real navigation runs the check — a doctor signed in on the Academy who types the doctor storefront's address now arrives signed in instead of on an unchecked guest page. The storefront proxy logs one line per check decision and the sign-in-host entry one line per entry decision (the record it met and how the entry ended), with no identifiers.

- [#4219](https://github.com/doctor-school/ds-platform/pull/4219) [`74d6ec5`](https://github.com/doctor-school/ds-platform/commit/74d6ec5224443c19300332125d1bae1e7ef3bfa6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4162](https://github.com/doctor-school/ds-platform/issues/4162): the 048 one-off Telegram history import runs from the production api image — its entry moved from `scripts/` into `src/materials/telegram/telegram-import-history.main.ts`, so it compiles into `dist/` and runs as `docker compose run --rm --no-deps -v <export folder>:/export:ro api node dist/materials/telegram/telegram-import-history.main.js --source t.me/<address> --export /export/result.json`, with no tsx or repo source tree; `pnpm --filter @ds/api telegram:import-history` keeps working on a workstation. Malformed arguments now print the usage.

- [#4795](https://github.com/doctor-school/ds-platform/pull/4795) [`89b153f`](https://github.com/doctor-school/ds-platform/commit/89b153ff35bd454bea4c4eda6bdd64f1503e9d64) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-21, EARS-24, EARS-29, EARS-31, EARS-36 ([#4173](https://github.com/doctor-school/ds-platform/issues/4173), [#4168](https://github.com/doctor-school/ds-platform/issues/4168), [#4081](https://github.com/doctor-school/ds-platform/issues/4081), [#4082](https://github.com/doctor-school/ds-platform/issues/4082)): a read of the Telegram Bot API gets 8 attempts of 1.5 s instead of 4 of 3 s and a file download up to 3, so lost connections no longer mark a working source «Telegram недоступен». The update poller's lock connection has a client-side query timeout, a bounded close and TCP keep-alive; a lost one is logged (`telegram_poller_lock_lost`) and the lock taken again. Editing the address of a Telegram source without entries clears its bound channel, so a corrected typo binds the right one; a source with entries keeps its channel. A redirecting Bot API answer is refused (`redirect_refused`).

- [#4214](https://github.com/doctor-school/ds-platform/pull/4214) [`025cd48`](https://github.com/doctor-school/ds-platform/commit/025cd48465f8d8315f5f1bbf462b79541d9fda64) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4211](https://github.com/doctor-school/ds-platform/issues/4211): object-storage calls are bounded — the S3 adapter now has a 5 s connect and a 20 s socket-idle timeout with at most 2 attempts, so a stalled store fails an upload with a readable error within ~50 s instead of hanging it. `exists()` / `getBytes()` answer «absent» only for a not-found reply; any other store failure rejects, so a stall can no longer clear an upload locator or acknowledge a cover deletion.

- [#4397](https://github.com/doctor-school/ds-platform/pull/4397) [`e0fe3cd`](https://github.com/doctor-school/ds-platform/commit/e0fe3cdceb131fd89714a61a6a462ee50737a57c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 004 EARS-15 ([#4372](https://github.com/doctor-school/ds-platform/issues/4372)): the public month read (`GET /v1/public/events?month=`) orders events that start at the same instant by id, so the month calendar shows them in one order on every read.

- [#4441](https://github.com/doctor-school/ds-platform/pull/4441) [`ada0a38`](https://github.com/doctor-school/ds-platform/commit/ada0a38e4b8664b022336d73881947a8e4e708f6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4439](https://github.com/doctor-school/ds-platform/issues/4439): the auth reconcile sweep reads the `doctor_guest` holders once per pass and grants only the active users who lack the role. Before, it sent one IdP `CreateAuthorization` per user on every pass. A failed holder read fails the pass before any write. Nothing changes for users: a user whose register or webhook grant was missed is still granted on the next pass.

- [#4760](https://github.com/doctor-school/ds-platform/pull/4760) [`dded5eb`](https://github.com/doctor-school/ds-platform/commit/dded5eb247c22172ec9e50935fab5a7183e2e7ce) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4447](https://github.com/doctor-school/ds-platform/issues/4447): the auth reconcile sweep no longer deactivates people in a directory of more than 100,000 users. The Zitadel user list stopped at 100,000 without an error, and everyone past that point looked deleted. The list now follows the reported number of users, survives accounts created or deleted while it is read, and fails the sweep before any write when it is not whole; the list of role grants has the same completeness check.

- [#4739](https://github.com/doctor-school/ds-platform/pull/4739) [`c2cd3f2`](https://github.com/doctor-school/ds-platform/commit/c2cd3f27d7545780baafcc0d6dc86550b1916559) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - People model for the old-platform migration (ADR-0016 design §2.1, [#4490](https://github.com/doctor-school/ds-platform/issues/4490)): `users` gains the nullable profile columns `surname`, `first_name`, `patronymic`, `gender`, `settlement_id` (→ `settlements`), `settlement_source_text` and `social_links`; the new table `user_contacts` holds a person's additional e-mails and phones, never a sign-in identifier; `doctor_specialty_role` gains `additional`. The new personal-data columns and `users.birth_date` are masked in the audit ledger.

- [#4552](https://github.com/doctor-school/ds-platform/pull/4552) [`d806053`](https://github.com/doctor-school/ds-platform/commit/d80605336c46c946e043d3fe2cd94cf5123a16bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4549](https://github.com/doctor-school/ds-platform/issues/4549): the admin cancel confirm and the «Отменено» step of the lifecycle graph now say what a cancellation actually does — a cancelled published event stays in «Будущие» and «Мои события» marked «Отменено» until its start, its page stays open with the notice, registrants get a letter, and a cancelled draft appears nowhere (007 EARS-18 spec text corrected the same way). The read-only cancellation panel labels the public text «Текст для зрителей» without «(необязательно)». The plain-text part of the cancellation letter sets the organisers' message apart from the closing sentence with a blank line.

- [#5135](https://github.com/doctor-school/ds-platform/pull/5135) [`f056564`](https://github.com/doctor-school/ds-platform/commit/f0565641447e7d51af8818b167d616e874420df6) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 004 EARS-7 ([#4557](https://github.com/doctor-school/ds-platform/issues/4557)): a published event that started before midnight (МСК) and is still inside its six-hour air window stays in «Будущие» after midnight on both storefronts, so the upcoming count equals what «Показать ещё» returns. A cancelled event still leaves at its start (004 EARS-21).

- [#5065](https://github.com/doctor-school/ds-platform/pull/5065) [`96a6a80`](https://github.com/doctor-school/ds-platform/commit/96a6a8015e53cf9b75c012ae6c99b58d2526122a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4606](https://github.com/doctor-school/ds-platform/issues/4606) (ADR-0016 design §2.21): migration 0113 drops `experts.photo_ref`, `organisations.logo_ref` and `projects.cover_ref` with the triggers that kept them equal to the `files` links. It refuses to run while a key has no matching link. `files.size_bytes` and `files.checksum` stay nullable: both are empty only on a row made from an old key whose object was never read. The hourly pass that filled them is removed. No API response changes.

- [#5092](https://github.com/doctor-school/ds-platform/pull/5092) [`acdded1`](https://github.com/doctor-school/ds-platform/commit/acdded17ebb0a274a11c1503636c424916ab9b8a) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#4606](https://github.com/doctor-school/ds-platform/issues/4606) (ADR-0016 design §2.21): migration 0114 adds the kinds `event_photo` and `attachment` to `file_kind`. The operator command `old-platform:files` leaves no downloaded file out for want of a kind: a photo of an event's photo report becomes an `event_photo`, a file no known column holds an `attachment`, and `withoutKind` is gone from its report. A HEIC picture is stored as it is, as `image/heic`, and is never linked as the picture of a person, expert, organisation or project. No API response changes.

- [#5042](https://github.com/doctor-school/ds-platform/pull/5042) [`613f451`](https://github.com/doctor-school/ds-platform/commit/613f4515531a4f74d2be7d6285f64a4971eacc61) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4606](https://github.com/doctor-school/ds-platform/issues/4606) (ADR-0016 design §2.21): the code no longer names `experts.photo_ref`, `organisations.logo_ref` and `projects.cover_ref`; a photo, logo or cover is read and written only through its `files` link. The columns stay until a later migration drops them; until then the triggers of migration 0111 keep key and link equal, whichever a write changes. Once an hour the API reads the objects of the `files` rows made from old keys and fills their size and SHA-256. No API response changes.

- [#5036](https://github.com/doctor-school/ds-platform/pull/5036) [`972a3e0`](https://github.com/doctor-school/ds-platform/commit/972a3e04ee158e5016350ff645a3406a7e862d46) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4606](https://github.com/doctor-school/ds-platform/issues/4606) (ADR-0016 design §2.21): the operator command `old-platform:files` puts the old platform's downloaded pictures and PDFs into object storage, once per distinct content, writes a `files` row for each and a crosswalk row for every address, and links the photos, logos and covers whose owner is in DS and has no picture. One failing media cleanup job no longer stops its batch, and the reclaim of abandoned uploads keeps its lease longer than its store calls.

- [#5106](https://github.com/doctor-school/ds-platform/pull/5106) [`07c580f`](https://github.com/doctor-school/ds-platform/commit/07c580ffb677467a9e9cc3954a13524f55ff0c81) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#4610](https://github.com/doctor-school/ds-platform/issues/4610) (ADR-0016 design §2.18): the database holds an event's programme (days, sections, talks, ordered moderators and speakers, each of them an expert), its programme files and the pictures of its photo report. The programme PDF of an event is a `files` row linked through `event_programme_files`; create, edit, copy and read use the link, and a replaced PDF is deleted by the retained cleanup job. The code no longer names `events.program_pdf_ref`; the column stays until a later migration drops it, and the triggers of this one keep it equal to the storage key of the event's first programme file. `@ds/schemas` gains the read contract `EventProgramme`. No API response changes.

- [#5020](https://github.com/doctor-school/ds-platform/pull/5020) [`c49d487`](https://github.com/doctor-school/ds-platform/commit/c49d48728ec317408297fa6342169fedd47ffe5c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4613](https://github.com/doctor-school/ds-platform/issues/4613): `old-platform:requests` no longer refuses the export of `support_questions` when a few senders had a wrong device clock. The zone of that export is the offset at least 95% of 20 or more dated rows give; every date is still read from `Creation Date` and `Modified Date`, and the report counts the other rows in `questionsWithOtherOffset`. The people and speakers imports stay strict.

- [#4756](https://github.com/doctor-school/ds-platform/pull/4756) [`9395b4a`](https://github.com/doctor-school/ds-platform/commit/9395b4aa09c90fd941f18288b7aa9254e8fd583d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4658](https://github.com/doctor-school/ds-platform/issues/4658): the auth reconcile sweep no longer deactivates a person who registers while it runs. It compared the list of Zitadel users taken at its start with the accounts present at its end, so anyone registered in between looked deleted: their learning progress, points and application notices were refused until the next sweep. Only an account that existed before the list was read can now be found absent from it.

- [#4811](https://github.com/doctor-school/ds-platform/pull/4811) [`7f75dfd`](https://github.com/doctor-school/ds-platform/commit/7f75dfd7e397056f5cce7098b9af021d1b76081b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - IdP provisioning locks the notification languages or fails the run (003 EARS-53): `provision.sh` retries the lock while Zitadel does not see the new default language yet, reads it back, and no longer goes on after a refused language change.

- [#4770](https://github.com/doctor-school/ds-platform/pull/4770) [`f063b52`](https://github.com/doctor-school/ds-platform/commit/f063b52448f64121185e645b26c37ca74fe8dea5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4757](https://github.com/doctor-school/ds-platform/issues/4757), [#3330](https://github.com/doctor-school/ds-platform/issues/3330): the auth reconcile sweep no longer undoes a phone or an e-mail confirmed while it runs. It wrote every account from the list of Zitadel users read at its start, so a confirmation made meanwhile was cleared until the next sweep. The list now only shows which accounts differ; each of those is read again at Zitadel right before its write, and a row changed in between is left to the next sweep. Accounts already in step are no longer written at all.

- [#4783](https://github.com/doctor-school/ds-platform/pull/4783) [`5989849`](https://github.com/doctor-school/ds-platform/commit/59898495b4092111a9f2b19f66b506fde7e154ce) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 018 EARS-7 ([#4778](https://github.com/doctor-school/ds-platform/issues/4778)): «Зачем это мне» on the specialty feed carries three items — a new specialty, an international placement, mentorship with an expert. The «Документ по итогам курса» item is gone, since a course may lead to no document ([#4755](https://github.com/doctor-school/ds-platform/issues/4755)). `FEED_VALUE_ITEM_COUNT` is 3, and the items fill the desktop row in three equal columns.

- [#4794](https://github.com/doctor-school/ds-platform/pull/4794) [`c1df02c`](https://github.com/doctor-school/ds-platform/commit/c1df02c1bdac836512e91f967ca741a3f4b24213) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.15, §2.20 ([#4789](https://github.com/doctor-school/ds-platform/issues/4789)): cities reach the settlement book and the accounts that name them. `pnpm gar:load` reads an active GAR level 2 object of type «г.» as a settlement (28 cities in the export of 2026-12-08). `old-platform:cleanse` links settlement namesakes to the only city among them (`only-city`, confidence 0.9); several cities, a contradicting region or type, and a name whose known city is outside the book stay queued. The settlement key also reads «С.-Петербург», «В.Новгород» and spaces around a hyphen, and takes a trailing parenthesis as the region. `old-platform:people` replaces a settlement link it made from the same source text when the crosswalk now gives another one (`settlementRelinked`) and clears it when the crosswalk no longer applies that text (`settlementUnlinked`); a link beside another text is never touched.

- [#4792](https://github.com/doctor-school/ds-platform/pull/4792) [`fa9238d`](https://github.com/doctor-school/ds-platform/commit/fa9238df95f2a1917f49a3f88645c44a765374e2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4790](https://github.com/doctor-school/ds-platform/issues/4790) (ADR-0016 design §2.15, §2.16): the public settlement and medical organisation searches have a limit. One address gets 3000 requests per 15 minutes over both reads, and at most 4 searches hold a database connection at once (always fewer than the pool, when it has more than one): 40 more wait without a connection, and beyond that the answer is `429` with `Retry-After`. A NUL character in the settlement query is `400`, not a database error.

- [#4840](https://github.com/doctor-school/ds-platform/pull/4840) [`6387fbe`](https://github.com/doctor-school/ds-platform/commit/6387fbe019808bb6eaa69f3785d5464895d3140c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Eight IdP provisioning steps (role creation, the Login V2 feature, the `IAM_LOGIN_CLIENT` grant, self-registration off, the password-change notice off, password complexity, the TOTP factor and the MFA lifetimes) take effect or fail the run: `provision.sh` no longer goes on after Zitadel refuses the change.

- [#4867](https://github.com/doctor-school/ds-platform/pull/4867) [`eff231a`](https://github.com/doctor-school/ds-platform/commit/eff231a8ce1bf14d37d04b2daa61c41104b9ab6e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4829](https://github.com/doctor-school/ds-platform/issues/4829): a failed database query or a refused Redis command no longer puts its arguments into the service log or the error tracker when the failure reaches the global exception filter, nor into the lines that the specialty routes, the admin application queue's refusal store and the congress reminder write themselves. The investor, author, clinical-case and congress sign-up intakes reduce whatever fails, so no value of the form reaches that record. The record names a pool timeout, a dropped connection and a Redis refusal by a code. Answers are unchanged.

- [#4870](https://github.com/doctor-school/ds-platform/pull/4870) [`2e1045f`](https://github.com/doctor-school/ds-platform/commit/2e1045f6238459cec8340bfa701ad1e7c0468fd9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.1, §2.20 ([#4853](https://github.com/doctor-school/ds-platform/issues/4853), [#4862](https://github.com/doctor-school/ds-platform/issues/4862)): the old-platform import reads the 2024 intake payload as one more source of its person — settlement by the FIAS code, birth date, gender, social links, phones and e-mails — where the payload belongs to one record by one order of keys; a settlement text with no link takes the link of the payload's code when both name the same place; specialty titles typed in `WebUser.specialties` in place of ids are read, and the Minzdrav book matches without the term printed in a name.

- [#4872](https://github.com/doctor-school/ds-platform/pull/4872) [`a1d3176`](https://github.com/doctor-school/ds-platform/commit/a1d317690ac0cae4d0867353ee30346628467147) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.20 ([#4858](https://github.com/doctor-school/ds-platform/issues/4858), [#4854](https://github.com/doctor-school/ds-platform/issues/4854)): the old-platform import puts name parts into the right fields before the matching — surname and patronymic exchanged by the January 2024 load take the order of the intake payload, and the surname / given-name rule no longer counts the exchanged records as evidence against itself; the old platform's placeholder «No_name», form labels, e-mail addresses, URLs and values with no letter are no name, so such a person gets no display name and matches nobody by it.

- [#4868](https://github.com/doctor-school/ds-platform/pull/4868) [`7f6208c`](https://github.com/doctor-school/ds-platform/commit/7f6208c7195f2a15a3e28576839ffe303be7f5f7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.1, §2.20 ([#4859](https://github.com/doctor-school/ds-platform/issues/4859), [#4852](https://github.com/doctor-school/ds-platform/issues/4852)): the old-platform import reads Bubble dates in the zone of the export, derived from the row ids, and refuses a file whose zone is not certain; the registration date takes the earlier date of the 2024 intake payload; a birth date is the day of the person's own midnight, and 1970-01-01 or an age under 16 at the registration is empty; records changed in one minute are ordered by completeness and source priority, where a patronymic does not decide between names. `old-platform:cleanse` runs with the statement limit of the two imports and reports the SQLSTATE of a database failure.

- [#4876](https://github.com/doctor-school/ds-platform/pull/4876) [`54f30ee`](https://github.com/doctor-school/ds-platform/commit/54f30eeeb6b9d679abd95e41b247634370ca84e8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 §2.20 ([#4860](https://github.com/doctor-school/ds-platform/issues/4860)), old-platform import: a workplace whose name several organisations of the FRMO book carry, or whose name is too generic for the whole country, is linked to the only open organisation of that name in the doctor's region; a company only for a doctor of its own town, and not when its name is general or very short. A workplace title with commas stays one workplace unless a part of it is an organisation of the book.

- [#4888](https://github.com/doctor-school/ds-platform/pull/4888) [`f015cac`](https://github.com/doctor-school/ds-platform/commit/f015cacd0012ca2a955b6c974ae6ce8211ea7caa) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-5/6/7/62/72 ([#4883](https://github.com/doctor-school/ds-platform/issues/4883)): an outside call of the sign-in path that gets no answer now ends within its limit: Zitadel 20 s (60 s for a user creation and the bulk reads of the account sync, 5 s for e-mail codes as before), the captcha provider 5 s (fails closed as before), a Redis command 3 s. The person gets the existing 503 «Сервис временно недоступен», not a wrong password or a wrong code (the admin sign-in keeps its uniform refusal after the password step, [#1221](https://github.com/doctor-school/ds-platform/issues/1221)), and one `evt=outside_call.deadline` line names the dependency, the step and the limit, with no id, address or argument. The older sessions of a person are ended also when the step after an accepted new password or verification code fails, and one session store that fails no longer keeps the others from being cleared (003 EARS-12/41). The check of a verification code and the password write of a reset keep no limit of ours, because cutting them off would leave their outcome unknown.

- [#4899](https://github.com/doctor-school/ds-platform/pull/4899) [`ad54f89`](https://github.com/doctor-school/ds-platform/commit/ad54f89f62b599beed7ffdf36f1976fab6cd2b86) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Old-platform people import ([#4894](https://github.com/doctor-school/ds-platform/issues/4894)): after its last person a writing run looks every account it made up again at the IdP by id. If the IdP made a user and never lists it, the run deletes that user at the IdP and makes it again. It points the account at the new id, opens the account again and completes it. If the repair fails, the run exits 1. `--check-accounts` runs the same check and repair over the accounts of earlier runs.

- [#4959](https://github.com/doctor-school/ds-platform/pull/4959) [`2f04c5f`](https://github.com/doctor-school/ds-platform/commit/2f04c5fe05f58546546904c6d31f2007409d6aaf) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.20 ([#4895](https://github.com/doctor-school/ds-platform/issues/4895)): the old-platform import no longer loses or doubles values of a person — a name with neither surname nor given name yields to any name that has one; a given name and a patronymic written one field too early go back to their fields, and a word with a patronymic's ending that the input shows to be a surname is exchanged with the given name; a queued settlement text takes the link of the intake payload's FIAS code when the crosswalk proposes that same settlement, and a payload code that is no FIAS id leaves the text to its crosswalk row; one phone written under `+7` and under `+8` or a bare `+` is one contact; one workplace written with and without a space in its title is one workplace.

- [#4905](https://github.com/doctor-school/ds-platform/pull/4905) [`fefa60f`](https://github.com/doctor-school/ds-platform/commit/fefa60f280c641fc11575d84a91b75e794b56147) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Old-platform people import ([#4904](https://github.com/doctor-school/ds-platform/issues/4904)): the account repair no longer brings back an account that was deleted at the IdP on purpose. It leaves the account closed and counts it in `accounts.removed`. If a repair fails after its own delete, the run prints the account's `users.id` and the command that mends it, and exits 1. The new `--restore-account <users.id>` restores that one account.

- [#5183](https://github.com/doctor-school/ds-platform/pull/5183) [`3c48092`](https://github.com/doctor-school/ds-platform/commit/3c48092b9728e1bc5e1ef18c27d1f76c1ee50a4f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The room chat now makes its first reconnection attempt after 100–200 ms. The API uses the updated Redis and feature flag clients and encodes images with the new `webp-2` profile.

  An upload retried with an idempotency key bound to the previous profile returns 409 `IDEMPOTENCY_KEY_REUSED`. Requests without a file keep their original fingerprint and can replay across the upgrade. Existing images remain unchanged.

- [#5310](https://github.com/doctor-school/ds-platform/pull/5310) [`abeeced`](https://github.com/doctor-school/ds-platform/commit/abeecedfc77491e16598410ff43aa8a4ef5d704a) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#5290](https://github.com/doctor-school/ds-platform/issues/5290): `presence:export` gives its whole JSON through a pipe, whatever its size, and exits with 0 only after that; a reader that closes early gives 1. Its stdout holds the JSON alone: the logs of the api and the number of doctors go to stderr.

- [#5358](https://github.com/doctor-school/ds-platform/pull/5358) [`a373eff`](https://github.com/doctor-school/ds-platform/commit/a373effa5cd4e008878ba5273b41ef8329d85611) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#5331](https://github.com/doctor-school/ds-platform/issues/5331): the import of the old partners joins the old partners of one company that stand under two titles into one organisation, by a closed list of four companies. The row whose own title stays gives the texts, the link note and the logo first, and the report counts the joined partners.

- [#5133](https://github.com/doctor-school/ds-platform/pull/5133) [`e00ef89`](https://github.com/doctor-school/ds-platform/commit/e00ef89530fff324bc38fa870d5244107974ea8f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Reject months and years outside the supported calendar range with HTTP 400 on the Academy events API.

- [#2606](https://github.com/doctor-school/ds-platform/pull/2606) [`ac3c945`](https://github.com/doctor-school/ds-platform/commit/ac3c9452087aa2a12c1fdd5f4932bb3ce3c454e8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A non-production stand can accept a secret bot-protection test token
  (`BOT_PROTECTION_TEST_TOKEN`) in place of the Yandex SmartCaptcha validation,
  with a distinct `test-token` result reason (not written to the audit ledger); the api refuses to boot with it unless
  `SENTRY_ENVIRONMENT` is `stage`, `development` or `test` ([#2605](https://github.com/doctor-school/ds-platform/issues/2605)). `@ds/e2e`
  exports `installCaptchaStub` (`@ds/e2e/captcha-stub`) to resolve the widget
  with that token in browser drives. Production behaviour is unchanged.

- [#2423](https://github.com/doctor-school/ds-platform/pull/2423) [`2f10e2b`](https://github.com/doctor-school/ds-platform/commit/2f10e2b0da93fa61f34a1dfbfa373d11a14871db) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The participant card's attendance history names a registrar who has no display
  name by their account email instead of the raw IdP subject id (044 EARS-36,
  [#2383](https://github.com/doctor-school/ds-platform/issues/2383)); only a change made by a principal with no account row at all still
  shows the raw id.

- [#5113](https://github.com/doctor-school/ds-platform/pull/5113) [`e6f3b3e`](https://github.com/doctor-school/ds-platform/commit/e6f3b3e858c8d110dd6d8189177ffd7b54e9eae0) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - The api stops on SIGTERM at once and without losing a request: it finishes the requests in flight while the database is still open, answers one that arrives while it is closing, and closes its Redis connections, which kept the stopped process alive until it was killed.

- [#2372](https://github.com/doctor-school/ds-platform/pull/2372) [`84cdeb6`](https://github.com/doctor-school/ds-platform/commit/84cdeb69860d69828fef7fcbb016dba008a6b3d0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044: the congress confirmation email is one copy for every participant — no account paragraph and no «Войти» action ([#2369](https://github.com/doctor-school/ds-platform/issues/2369)).

- [#2354](https://github.com/doctor-school/ds-platform/pull/2354) [`33d4899`](https://github.com/doctor-school/ds-platform/commit/33d4899eb80239139650707795fab82fc8be84e9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add `event-registrar` to the API coarse-role vocabulary (044 EARS-17, [#2310](https://github.com/doctor-school/ds-platform/issues/2310)): the congress registrar is authorized from the Zitadel project-roles claim like every other role and only mirrored into `users.role`, the dev-stand/staging IdP converge seeds the project role key by default, and the golden IdP contract can declare it. No endpoint names the role yet — the authorization matrix is unchanged.

- [#2561](https://github.com/doctor-school/ds-platform/pull/2561) [`61543e5`](https://github.com/doctor-school/ds-platform/commit/61543e5e9ee265515f5eb49ec136d5fa948422f0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The congress registration confirmation letter (site form and registrar desk)
  carries no link, no button and no URL again — HTML and text parts (046 EARS-15).
  The 046 submission letters keep their «Мои заявки на Конгресс» link.

  `/login?method=code` opens the sign-in card on «По коду» on both storefronts
  (003 EARS-43). `@ds/auth-flow/login/route` exports `LOGIN_METHOD_PARAM` and
  `resolveLoginMethod` (closed allow-list: only `code` preselects the email-code
  method; anything else keeps «Пароль»), and `LoginDoor` takes `defaultMethod`.
  The tab bar stays and the carried `returnTo` is handled exactly as before.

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

- [#2356](https://github.com/doctor-school/ds-platform/pull/2356) [`e26551d`](https://github.com/doctor-school/ds-platform/commit/e26551d777b683079f7dbed7f68e9ab8475a4508) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fence the `event-registrar` role to its allow-set (044 EARS-19, [#2312](https://github.com/doctor-school/ds-platform/issues/2312)): the role joins the `role → mfa_required` policy and the admin second-factor entry routes, so a registrar reaches the admin origin on the `platform_admin` TOTP flow and may hold a session — sign in, enrol/answer the factor, read back its own roles through the new `GET /v1/admin/auth/session`, sign out. Reach is unchanged everywhere else: every other real route, including every create, update and delete, omits the role and `AuthzGuard` refuses it. The generated matrix carries no denial-set column, so that half is proven by a sweep over the real registered route set.

- [#2349](https://github.com/doctor-school/ds-platform/pull/2349) [`1b507cb`](https://github.com/doctor-school/ds-platform/commit/1b507cb5ac987404976d705b3cadd0cfb8688076) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The congress registration window is now API configuration rather than two
  constants in the code ([#2348](https://github.com/doctor-school/ds-platform/issues/2348), feature 044 EARS-28). Two required env keys,
  `CONGRESS_SIGNUP_WINDOW_OPENS_AT` and `CONGRESS_SIGNUP_WINDOW_CLOSES_AT`, state
  the instant the public congress intake starts accepting submissions and the
  instant it stops. Each is an ISO-8601 date-time that states its own offset
  (`2026-10-01T00:00:00.000+03:00`, or a `Z` value); an offset-less string is
  refused rather than guessed, because the API runs in UTC while the congress is
  in Moscow and the silent three-hour shift would open registration a day the
  owner did not approve. The close must be strictly after the open.

  They are configuration for the reason the event id and the consent version
  already are: the instants differ per environment. A dev stand and each stage
  slot need a window that is open right now for the form to be reviewable at all,
  production carries the owner's real dates — and the closing date-time, which
  lands as a launch input, must not cost an API release. The pair is validated
  beside the other 044 keys and fails CLOSED: unset, unparseable or inverted
  refuses the submission through the one generic refusal every submitter gets,
  before any account, registration, consent row or email — not through a window
  refusal, since a deployment that has no opening instant cannot honestly announce
  one. The wire is unchanged: `not-yet-open` still carries the opening instant
  exactly as configured, and `closed` is still the same refusal.

  Deployment note: every environment running the intake must carry both keys
  before this version is deployed, or the intake refuses every submission.

- [#4876](https://github.com/doctor-school/ds-platform/pull/4876) [`54f30ee`](https://github.com/doctor-school/ds-platform/commit/54f30eeeb6b9d679abd95e41b247634370ca84e8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.20 ([#4861](https://github.com/doctor-school/ds-platform/issues/4861)): the old-platform import joins the several accounts of one person on one shared phone and one full name when a patronymic or birth date confirms it and nothing contradicts, and keeps them queued otherwise; the same phone and name with different patronymics or birth dates, and an additional e-mail that is another person's sign-in e-mail, are queued for a decision with reasons of their own; a Russian number has one spelling; a person traced to two accounts leaves neither behind; a phone known only as an additional one becomes the primary one. A family on one phone stays separate people.

- [#2399](https://github.com/doctor-school/ds-platform/pull/2399) [`5dd751f`](https://github.com/doctor-school/ds-platform/commit/5dd751fae545e980a4ddc50c79c1fd601b64fb8d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A registrar refused by the event binding (044 EARS-38 — no binding, a withdrawn
  or re-pointed one, another or an unknown event) now gets the stable
  `403 EVENT_BINDING_REQUIRED` problem code instead of a codeless 403. The admin
  desk side panel shows it as the «нет прав» refusal, never a retry; a desk answer that
  arrives after the side panel was closed no longer leaves a stale line on the next
  open. Across the admin, only a 401 signs the operator out: a 403 keeps the
  session and the screen shows its refusal (ADR-0001 A1).

- [#2568](https://github.com/doctor-school/ds-platform/pull/2568) [`b4e9e75`](https://github.com/doctor-school/ds-platform/commit/b4e9e757d4b9b448d01726f39097d901a35df5b5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Login codes sent by email and SMS now have the same format as the email-confirmation
  code: 6 characters, upper-case letters and digits (previously 8 digits). The IdP
  provisioning run converges the OTP email/SMS secret generators; the 5-minute
  lifetime is unchanged ([#2555](https://github.com/doctor-school/ds-platform/issues/2555), epic [#2552](https://github.com/doctor-school/ds-platform/issues/2552)).

- [#2125](https://github.com/doctor-school/ds-platform/pull/2125) [`31ba498`](https://github.com/doctor-school/ds-platform/commit/31ba49863d99564905db934f46d52a122cb738b0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add explicit Postbox SMTP selection with bounded, cancellable email attempts and opt-in fallback. Keep uncertain acceptance from triggering duplicate sends, and report provider acceptance separately from delivery.

- [#2190](https://github.com/doctor-school/ds-platform/pull/2190) [`42c3d48`](https://github.com/doctor-school/ds-platform/commit/42c3d483e808611ecbcdfc2bb11d8deec553c6e2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Send verified-account login codes through the existing shared email template without native action links.

- [#3422](https://github.com/doctor-school/ds-platform/pull/3422) [`d7414fc`](https://github.com/doctor-school/ds-platform/commit/d7414fc7d6b99bf10eeb52cbb2933900225dba3c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Registration no longer accepts a retired event (the not-found answer, as the public event page), and a pure offline event with no seats left refuses the registration with a `sold-out` conflict instead of recording it; a hybrid event with its offline seats exhausted still registers the doctor online. A registrar can no longer mark attendance on, or desk-register into, a retired event.

- [#2163](https://github.com/doctor-school/ds-platform/pull/2163) [`c94c3de`](https://github.com/doctor-school/ds-platform/commit/c94c3de46a378d9a2c0abb96be228d7708e54b10) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Select a separate native Postbox SMTP profile while retaining the existing mail.ru profile for deliberate rollback.

- [#2461](https://github.com/doctor-school/ds-platform/pull/2461) [`2886d85`](https://github.com/doctor-school/ds-platform/commit/2886d856bdb3e594c42940e936fd17aa762fde57) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff accounts are users ([#2456](https://github.com/doctor-school/ds-platform/issues/2456)): the account endpoints (`GET /v1/me/profile`, `GET`/`PUT /v1/me/display-name`) serve the visitor and platform-administrator roles (a registrar-only principal stays refused, 044 EARS-19), so a staff session opens its own profile and signs out from it instead of hitting the «Не удалось загрузить профиль» frame. The `users.role` mirror now follows the session's project-roles claim on every signed-in request (any staff role ⇒ that staff role, else `doctor_guest`), and the participant queries — the storefront sign-up count, the roster read model, the registrar's roster page (rows and total), the live room population, its expiry timer and the derived presence minutes — leave staff accounts out. Staff are onboarded with `doctor_guest` + `platform_admin` (runbook step 5; the golden admin and its stage mirror carry both).

- [#2176](https://github.com/doctor-school/ds-platform/pull/2176) [`0e8d27a`](https://github.com/doctor-school/ds-platform/commit/0e8d27aa624dc62a7abd9982c48a245aac1dab10) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Reuse the existing code-email layout for BFF transactional notices, keep only the duplicate-registration login action, and clarify code entry in the requesting tab with consistent Doctor.School sender naming.

- [#2932](https://github.com/doctor-school/ds-platform/pull/2932) [`8d2cc59`](https://github.com/doctor-school/ds-platform/commit/8d2cc595bf468222e349510955b8f0bb616b4200) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Equalize verification-code responses above the real IdP's account-state branches
  with a safe route-specific timing default and a bounded calibration setting.
- Updated dependencies [[`2182895`](https://github.com/doctor-school/ds-platform/commit/21828953c57df005af31ac9ebc41f8dfa45330fa), [`83ff066`](https://github.com/doctor-school/ds-platform/commit/83ff066c62000b5879586f393996766e79b0b85b), [`e0efb4a`](https://github.com/doctor-school/ds-platform/commit/e0efb4a5a2f684f68595dbc68eed8b9429982745), [`b7b2f39`](https://github.com/doctor-school/ds-platform/commit/b7b2f3979a63ec6f923b09811473916cba2728b9), [`3e5d784`](https://github.com/doctor-school/ds-platform/commit/3e5d7841bb990d843bea6bc868f6ac01d67557e5), [`2ad264f`](https://github.com/doctor-school/ds-platform/commit/2ad264f22822bfdb635080c7c207186165a42cb1), [`3e39ff9`](https://github.com/doctor-school/ds-platform/commit/3e39ff99fe82497cee17e47f47e24777d04982e3), [`7c69aa0`](https://github.com/doctor-school/ds-platform/commit/7c69aa082318b3513ec5b711ff16bda37b747137), [`edcf6f2`](https://github.com/doctor-school/ds-platform/commit/edcf6f2b661479fdf6678d423a0dd72af8f54d10), [`2c6b386`](https://github.com/doctor-school/ds-platform/commit/2c6b386ec31fe60f214ee05502cd6089acd292c9), [`24e940f`](https://github.com/doctor-school/ds-platform/commit/24e940f36a1ee46b00902dd3dfc011dc5395f701), [`3d9502c`](https://github.com/doctor-school/ds-platform/commit/3d9502c7511ecfc6be80f9bed831106eea990bd1), [`e782e24`](https://github.com/doctor-school/ds-platform/commit/e782e24b5ed9144c2c8139b35fccd42c04703339), [`cfb91e6`](https://github.com/doctor-school/ds-platform/commit/cfb91e68017cca109c9c119beae25af930ad9d91), [`a2c54eb`](https://github.com/doctor-school/ds-platform/commit/a2c54eba0a7581171811371aa90f5d9967962db4), [`c0b6da8`](https://github.com/doctor-school/ds-platform/commit/c0b6da853401d23d93117224ef81b339a95f3e15), [`492f37a`](https://github.com/doctor-school/ds-platform/commit/492f37ae4de5086a7b6366c9b6d40a6283b10d1a), [`bb3eab5`](https://github.com/doctor-school/ds-platform/commit/bb3eab599c5154a8730787fceb87ff3e6dd97d1e), [`de75e02`](https://github.com/doctor-school/ds-platform/commit/de75e025388e442097f044877be389626b969aba), [`4349d38`](https://github.com/doctor-school/ds-platform/commit/4349d38b8190ef7f5807fc2c90779570549a1886), [`374a0c8`](https://github.com/doctor-school/ds-platform/commit/374a0c8d2e3f22ce85006da39f996901003502ef), [`40352e8`](https://github.com/doctor-school/ds-platform/commit/40352e8b68517e820c010f3e986af0039470cb06), [`ba10ac8`](https://github.com/doctor-school/ds-platform/commit/ba10ac8938b11a0a2bee7cf01e912056b749bf45), [`cd07013`](https://github.com/doctor-school/ds-platform/commit/cd07013b07dddeeef9a5c0ab1cf13e897ff8fcd2), [`e671d42`](https://github.com/doctor-school/ds-platform/commit/e671d42a3993cf4903b5e430a274a9b3c63c0661), [`014853a`](https://github.com/doctor-school/ds-platform/commit/014853a9bbcd231d855fbd9a9c53ac99ba0be27f), [`5edb1b3`](https://github.com/doctor-school/ds-platform/commit/5edb1b37eed552944a93e87120d6ba88c7a45322), [`112cd7f`](https://github.com/doctor-school/ds-platform/commit/112cd7fb12b2b6f2e797eeacd7b3b605e24975b0), [`a73620b`](https://github.com/doctor-school/ds-platform/commit/a73620bacba54ae59c5e1206578deb2f637544c2), [`7fdbb55`](https://github.com/doctor-school/ds-platform/commit/7fdbb550f2e221f5b1d70ea8b2a6d9ac214d9bef), [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98), [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98), [`a7f0966`](https://github.com/doctor-school/ds-platform/commit/a7f0966240c116ef078743fc831a8574d5395359), [`e636202`](https://github.com/doctor-school/ds-platform/commit/e6362020b49e979916276d889cd42229f5b7add4), [`76adeca`](https://github.com/doctor-school/ds-platform/commit/76adeca3ac5a1ab227f78a284e78c74e66f64f2e), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`ee00683`](https://github.com/doctor-school/ds-platform/commit/ee00683cc0059016117cb2fcd502ba143e26babd), [`752ae8f`](https://github.com/doctor-school/ds-platform/commit/752ae8f6292c7b92962be27872389b63a3e96f14), [`943edad`](https://github.com/doctor-school/ds-platform/commit/943edad731054e50928db9669219403756239e22), [`0d6c948`](https://github.com/doctor-school/ds-platform/commit/0d6c9483e85cac3b3f9870a5e02344bbd9c0d67b), [`33ddabf`](https://github.com/doctor-school/ds-platform/commit/33ddabf720e46b11c007a75f83515417fd9939a8), [`bc3cb0b`](https://github.com/doctor-school/ds-platform/commit/bc3cb0b8135a5e03dc50e4831dea24b31ef73c52), [`c7fc123`](https://github.com/doctor-school/ds-platform/commit/c7fc1234591c20ea4a3bb9b9445957bfc1f3a1bd), [`15b946b`](https://github.com/doctor-school/ds-platform/commit/15b946b28ad14f31e86cf4e6b247f18dda3579c0), [`20a4deb`](https://github.com/doctor-school/ds-platform/commit/20a4deb0cc326f980abd0d1cbc68d3a5d1af9c20), [`4b547e2`](https://github.com/doctor-school/ds-platform/commit/4b547e23a92079bd4881378b480efdf91a70844f), [`62ef2e0`](https://github.com/doctor-school/ds-platform/commit/62ef2e0efaed1ca7b853a3fc99728a39cf570404), [`16577f6`](https://github.com/doctor-school/ds-platform/commit/16577f69d81c262b1375871ac13861d0bf350b57), [`0731e61`](https://github.com/doctor-school/ds-platform/commit/0731e61b027ae12c89aa9f0201a440b9fd41cb6f), [`5c15532`](https://github.com/doctor-school/ds-platform/commit/5c15532f4a520f3925465722d4852f9e30b28761), [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af), [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c), [`667fac3`](https://github.com/doctor-school/ds-platform/commit/667fac32b2f6746beb230cd65278f5d942444268), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd), [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c), [`76a7d69`](https://github.com/doctor-school/ds-platform/commit/76a7d694820ba6764341711aab83215395ec4770), [`0414416`](https://github.com/doctor-school/ds-platform/commit/04144165b50d7087a936735b16ec392db8260092), [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d), [`2afbe91`](https://github.com/doctor-school/ds-platform/commit/2afbe9163a349ed897b2ff7071de6801f8528ad3), [`4cbb0a6`](https://github.com/doctor-school/ds-platform/commit/4cbb0a6fe354186f588a3a24830fa1da41e592b1), [`a4ef875`](https://github.com/doctor-school/ds-platform/commit/a4ef875edfa5c30a77b4a4a65b47dbb1242212d4), [`09a5a9b`](https://github.com/doctor-school/ds-platform/commit/09a5a9b4e82677e928345451a76115da096e61ae), [`1007607`](https://github.com/doctor-school/ds-platform/commit/100760758ea20b96c818a680730ad278372839bb), [`26f95cc`](https://github.com/doctor-school/ds-platform/commit/26f95cc01a04d6238df0959e17077d4e744226a6), [`ffdbb02`](https://github.com/doctor-school/ds-platform/commit/ffdbb020e3969063c096361508089902f5e5bea1), [`af1d32a`](https://github.com/doctor-school/ds-platform/commit/af1d32a7653fb42c07a7952e092f83ccc293a401), [`48cfb4f`](https://github.com/doctor-school/ds-platform/commit/48cfb4f9a16ceafb757770b56a164883fa9b14b7), [`c092e97`](https://github.com/doctor-school/ds-platform/commit/c092e976573859a4f038cecba5e536d9c280805f), [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e), [`337781d`](https://github.com/doctor-school/ds-platform/commit/337781deec3fa39a22bf0c7e56fbc273b65e3378), [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611), [`94e86cd`](https://github.com/doctor-school/ds-platform/commit/94e86cd43a44d16a9941d5eb8ce084d2462873ca), [`ef1a51a`](https://github.com/doctor-school/ds-platform/commit/ef1a51a8dcccd58df558c4faa5306176ed50761b), [`ced3233`](https://github.com/doctor-school/ds-platform/commit/ced32333bb46d87eb82b5cb6b5a0f580072856af), [`cc7b085`](https://github.com/doctor-school/ds-platform/commit/cc7b085c00146833a6f7a638bdbe525fd961f56d), [`7c196df`](https://github.com/doctor-school/ds-platform/commit/7c196df34bf9d8b4299f1d6c8778f7e02eaae065), [`ffcbc8b`](https://github.com/doctor-school/ds-platform/commit/ffcbc8b953769a71c4cce16d6540730125f1cc31), [`b196077`](https://github.com/doctor-school/ds-platform/commit/b1960779456bd91bc0906788c356f822140fa855), [`b697504`](https://github.com/doctor-school/ds-platform/commit/b697504df84a2278ea4151847ea444f84fcff516), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`5922a37`](https://github.com/doctor-school/ds-platform/commit/5922a373daa5fd617f2b3076cf7ea9be97f4c32b), [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e), [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77), [`d343086`](https://github.com/doctor-school/ds-platform/commit/d34308684b0abd775bd38a6d79f8535a19d3ca53), [`8350915`](https://github.com/doctor-school/ds-platform/commit/835091584a7a9f2e44a3e5dbbc70bd27e7b17495), [`3cbb163`](https://github.com/doctor-school/ds-platform/commit/3cbb16363e5cda884853b49278a30d373507c408), [`6afe6e3`](https://github.com/doctor-school/ds-platform/commit/6afe6e336b15e8a0eaa9c502e72a17c9a1f09a99), [`44902f9`](https://github.com/doctor-school/ds-platform/commit/44902f9e0b23af2eb8e3227ed78392f3afaa891d), [`cea32b7`](https://github.com/doctor-school/ds-platform/commit/cea32b79bc496b99220c03bca8d072dfbde76a1b), [`22c8d1e`](https://github.com/doctor-school/ds-platform/commit/22c8d1ef07a7ebf501389b75ae8b1309eb3e0de9), [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085), [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085), [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb), [`8b3abd4`](https://github.com/doctor-school/ds-platform/commit/8b3abd4e224326a56958b0e8fb3a49f8465b1f3d), [`3f5fb3e`](https://github.com/doctor-school/ds-platform/commit/3f5fb3efc32cb9b49e61662a57e79157e52fc2eb), [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2), [`7a13a8a`](https://github.com/doctor-school/ds-platform/commit/7a13a8a82f723ee0f84f5709a7d3dcd91499530e), [`4016b60`](https://github.com/doctor-school/ds-platform/commit/4016b60050758927b682d76baae9cddbfd2d9330), [`a8eed16`](https://github.com/doctor-school/ds-platform/commit/a8eed16a5c10884386df93c1af1fd650296ef2d9), [`0b41632`](https://github.com/doctor-school/ds-platform/commit/0b41632eda3cdbbf574fe202624bbdf6b1e754e3), [`0d8d973`](https://github.com/doctor-school/ds-platform/commit/0d8d973b1e42c3ec60635d8856c1f65dc2085265), [`d2df276`](https://github.com/doctor-school/ds-platform/commit/d2df276fae7fa13cedbd6c3ba22a628908b7b1d0), [`0d4da1f`](https://github.com/doctor-school/ds-platform/commit/0d4da1f1f7cbdf106e09e1907dc2d07d5478591f), [`8c46e5a`](https://github.com/doctor-school/ds-platform/commit/8c46e5a7a9c912d43e9dbe69c46810cbbc2f5a1b), [`47e4b5a`](https://github.com/doctor-school/ds-platform/commit/47e4b5a2cb43f438e20aa609a28b877e66670cb6), [`477fb14`](https://github.com/doctor-school/ds-platform/commit/477fb1436b9796becaf35b3f390576afc2e15bc0), [`4fcb5c7`](https://github.com/doctor-school/ds-platform/commit/4fcb5c756b1b7fcb6cade20c32f1d4c96193ea2a), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`8735745`](https://github.com/doctor-school/ds-platform/commit/8735745144c3cee0815777dd4f72cce6d331e3e0), [`94e9c36`](https://github.com/doctor-school/ds-platform/commit/94e9c36ccdaa90005a9a9958279b6b521e5bbf8a), [`0614f2c`](https://github.com/doctor-school/ds-platform/commit/0614f2c6ac5c52fe7b7b107505c0fdcf2cd29d1b), [`6040122`](https://github.com/doctor-school/ds-platform/commit/6040122fdbe6d98643612e1a3ad851b0861257a0), [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6), [`0212f80`](https://github.com/doctor-school/ds-platform/commit/0212f80678da2fb087688192404cf0c5447f1521), [`d8ab3cf`](https://github.com/doctor-school/ds-platform/commit/d8ab3cfd6532eec4e41db63a5953a4d114c50d82), [`c8c05f2`](https://github.com/doctor-school/ds-platform/commit/c8c05f2845da1edaf3376eeda5a8c0fa103ad8b7), [`2b93353`](https://github.com/doctor-school/ds-platform/commit/2b933531dd53c1470880aa78daec1258eaab3d34), [`ee5f0d5`](https://github.com/doctor-school/ds-platform/commit/ee5f0d5cc4b86a1e6dc45722ff88cc03cf690dd5), [`fb38777`](https://github.com/doctor-school/ds-platform/commit/fb387779501473a8c19f1aaf19272b4b4bc3962e), [`7ac7bd1`](https://github.com/doctor-school/ds-platform/commit/7ac7bd1567b47af7d321d87b94a68eb171e2598b), [`0d505a0`](https://github.com/doctor-school/ds-platform/commit/0d505a0452c2579719f4d106978ec4504e6f553f), [`7ce803d`](https://github.com/doctor-school/ds-platform/commit/7ce803d52e9f4dd7df9f71d19d0e912030205174), [`95f8ef7`](https://github.com/doctor-school/ds-platform/commit/95f8ef7a0c9d1a2be9e0d2f530b6c2ad3452e27e), [`d67683f`](https://github.com/doctor-school/ds-platform/commit/d67683f69b9df535d13e9735e2931c1647d18e7f), [`b8e3b43`](https://github.com/doctor-school/ds-platform/commit/b8e3b4300efab5408ebccc70f9b6affdfe6e2eca), [`b35d573`](https://github.com/doctor-school/ds-platform/commit/b35d573a0e9e15c315cf9f8e0c641c5917f9a29f), [`f509761`](https://github.com/doctor-school/ds-platform/commit/f509761c720e501f312b880c2076254fe8265833), [`c0c5ca6`](https://github.com/doctor-school/ds-platform/commit/c0c5ca67601210283e4ca28d6619e881196ddcd5), [`1d044ef`](https://github.com/doctor-school/ds-platform/commit/1d044eff367955f42e720b8daede06456f7edafe), [`b4ef887`](https://github.com/doctor-school/ds-platform/commit/b4ef8870accda653433603550d8d4c1a3ccc91d8), [`83a6ac3`](https://github.com/doctor-school/ds-platform/commit/83a6ac363ff91b430a20dcff73b7032f74c22e80), [`93def2c`](https://github.com/doctor-school/ds-platform/commit/93def2ccacfc1543efac5bfa68d4f173110f2754), [`46d306f`](https://github.com/doctor-school/ds-platform/commit/46d306fe67fe63de6527ce6aed9eae7f6545c491), [`826cc75`](https://github.com/doctor-school/ds-platform/commit/826cc75e7b75a785dcd8f88652baf77ccd209bcb), [`84f9123`](https://github.com/doctor-school/ds-platform/commit/84f9123b525232a3e028e0acaf2979adeb078c79), [`4e438b3`](https://github.com/doctor-school/ds-platform/commit/4e438b35bd1ab456f7e0a33dc16a139521ee2ce0), [`55054a8`](https://github.com/doctor-school/ds-platform/commit/55054a8ee23840025ee7bc75cd0bf5da0139df63), [`9843583`](https://github.com/doctor-school/ds-platform/commit/98435837f4af21a6a4bd8432e85fef8e2284fc00), [`e04a39b`](https://github.com/doctor-school/ds-platform/commit/e04a39bcc5a6c3b0570cceec7cbbd465060fe995), [`b786f15`](https://github.com/doctor-school/ds-platform/commit/b786f1510cb9b47fb8c03593d0ce49b60da953b4), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`a130564`](https://github.com/doctor-school/ds-platform/commit/a1305649303530f120c97ab77f0589bce0b8ecad), [`4fcce7a`](https://github.com/doctor-school/ds-platform/commit/4fcce7aeae9a00b0ec02acd4e9d75b4857e9db8a), [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055), [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055), [`0387fbe`](https://github.com/doctor-school/ds-platform/commit/0387fbeb2e073e0eed2399531e046462ce0f6629), [`0165568`](https://github.com/doctor-school/ds-platform/commit/01655687edcec8436f0bfe39907d9f592da49c7a), [`d47dab4`](https://github.com/doctor-school/ds-platform/commit/d47dab4959aa16ccdb711e577707f24f933c7fe9), [`138feb0`](https://github.com/doctor-school/ds-platform/commit/138feb034b2c00a6a4730b22bdfc699194c32aaf), [`e029ee1`](https://github.com/doctor-school/ds-platform/commit/e029ee1295f9d27be72f4c4982d037b80e9f7e16), [`2e6022e`](https://github.com/doctor-school/ds-platform/commit/2e6022ed4c17e745f97914ef8ec2ee4dea2d2648), [`58e7c4d`](https://github.com/doctor-school/ds-platform/commit/58e7c4d47bcf02ef86fea11b593057baac1000ae), [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d), [`cc92f0e`](https://github.com/doctor-school/ds-platform/commit/cc92f0ea2b9f0f10672a00a232413a33a2f027cf), [`3b0acd4`](https://github.com/doctor-school/ds-platform/commit/3b0acd43f9571ddb478b3b0e21e77459f74a7f7d), [`c2cd3f2`](https://github.com/doctor-school/ds-platform/commit/c2cd3f27d7545780baafcc0d6dc86550b1916559), [`c926824`](https://github.com/doctor-school/ds-platform/commit/c926824c5c7de6847ba23b47d9ce2f0ec70852ef), [`9601c08`](https://github.com/doctor-school/ds-platform/commit/9601c08e4268659ad9c5ec57d9a296e32e917e00), [`7ecb3ee`](https://github.com/doctor-school/ds-platform/commit/7ecb3ee8017672a1b4a8cdcc6f264c88a5896e9f), [`f056564`](https://github.com/doctor-school/ds-platform/commit/f0565641447e7d51af8818b167d616e874420df6), [`7cffe67`](https://github.com/doctor-school/ds-platform/commit/7cffe672562f7a43772a6eef3573f6439a2203d4), [`a1666bf`](https://github.com/doctor-school/ds-platform/commit/a1666bfd557da08c1ecdb158f74a120a4b4a1364), [`423ea8e`](https://github.com/doctor-school/ds-platform/commit/423ea8ed3459fa6c8f1e2f47ba5b7f6850a2f4e2), [`ea777c7`](https://github.com/doctor-school/ds-platform/commit/ea777c70b084fefb652903bc5eea5a89b77336bd), [`71828f2`](https://github.com/doctor-school/ds-platform/commit/71828f201f4c381ffd8ab4f461d8bb532efd389d), [`a53f633`](https://github.com/doctor-school/ds-platform/commit/a53f63369b47a7d75702e4efd03241b0d00d1eeb), [`18010a5`](https://github.com/doctor-school/ds-platform/commit/18010a5c55d7463f7bc71918f6bc4438d1cc7967), [`96a6a80`](https://github.com/doctor-school/ds-platform/commit/96a6a8015e53cf9b75c012ae6c99b58d2526122a), [`acdded1`](https://github.com/doctor-school/ds-platform/commit/acdded17ebb0a274a11c1503636c424916ab9b8a), [`88ef265`](https://github.com/doctor-school/ds-platform/commit/88ef26538a9091604744bd4f7006a7ffe92616bc), [`613f451`](https://github.com/doctor-school/ds-platform/commit/613f4515531a4f74d2be7d6285f64a4971eacc61), [`7cffddb`](https://github.com/doctor-school/ds-platform/commit/7cffddbe87d17daab69cdf50fa776e5c9f41ee5d), [`7de53a3`](https://github.com/doctor-school/ds-platform/commit/7de53a3ced7fe7957d6ea7b368b2691796c937e9), [`489038a`](https://github.com/doctor-school/ds-platform/commit/489038adcfd20bbd956bbb966d68a2f93980014e), [`1414aa6`](https://github.com/doctor-school/ds-platform/commit/1414aa60bc31765a8ef3900653b65e8a3b2e4efb), [`a131d18`](https://github.com/doctor-school/ds-platform/commit/a131d18bd386f04e261cf7ae65f748578ce1ffe1), [`07c580f`](https://github.com/doctor-school/ds-platform/commit/07c580ffb677467a9e9cc3954a13524f55ff0c81), [`778a432`](https://github.com/doctor-school/ds-platform/commit/778a43299cb69b56c427464b214680d82716bd3f), [`1ecd8d7`](https://github.com/doctor-school/ds-platform/commit/1ecd8d742da488cb36a8ee9ae6375ec2b961bc81), [`807ef52`](https://github.com/doctor-school/ds-platform/commit/807ef5262ccca61160eb97770819f3491f5a098e), [`a87b36f`](https://github.com/doctor-school/ds-platform/commit/a87b36f47dede4e9c7ebb2509d4a8a11a2e0c695), [`b5a8ead`](https://github.com/doctor-school/ds-platform/commit/b5a8eadc11e92de4c6ee048527173f8d8fb51d73), [`5989849`](https://github.com/doctor-school/ds-platform/commit/59898495b4092111a9f2b19f66b506fde7e154ce), [`c1df02c`](https://github.com/doctor-school/ds-platform/commit/c1df02c1bdac836512e91f967ca741a3f4b24213), [`fa9238d`](https://github.com/doctor-school/ds-platform/commit/fa9238df95f2a1917f49a3f88645c44a765374e2), [`35c640c`](https://github.com/doctor-school/ds-platform/commit/35c640c64547c9963608fa361514a5e15c1c1f35), [`eaf07a6`](https://github.com/doctor-school/ds-platform/commit/eaf07a6fbb742a2bcf3a446da59a1ccab8d96942), [`3c6335f`](https://github.com/doctor-school/ds-platform/commit/3c6335f0830d8ca0762028005697f765dd07fe06), [`45f2108`](https://github.com/doctor-school/ds-platform/commit/45f21089d9e5362dabc0f8543ce3cfa7ad7b2621), [`ba703cf`](https://github.com/doctor-school/ds-platform/commit/ba703cfbd495ad3b732f43a68ca87fc796ad64f4), [`2d53b9c`](https://github.com/doctor-school/ds-platform/commit/2d53b9ce24edcfdd5232b687f9a378bab8678fde), [`d40c57e`](https://github.com/doctor-school/ds-platform/commit/d40c57e7f298438b9faf80dcf67115e8d83abc2d), [`3c48092`](https://github.com/doctor-school/ds-platform/commit/3c48092b9728e1bc5e1ef18c27d1f76c1ee50a4f), [`95a69d9`](https://github.com/doctor-school/ds-platform/commit/95a69d9992029d0b1fbae6e41888d733d11372c0), [`ca9a3e4`](https://github.com/doctor-school/ds-platform/commit/ca9a3e4a643428296f1e9dc5396f53e29881722f), [`b7e535c`](https://github.com/doctor-school/ds-platform/commit/b7e535c34ce4bbd750c5167f750c3e88dd7b381d), [`ed94b36`](https://github.com/doctor-school/ds-platform/commit/ed94b36260d4ef98d16a9d8f0f1e1bdbd33c8449), [`dbc5624`](https://github.com/doctor-school/ds-platform/commit/dbc5624ef3cacf00d7fb60119f5045248fe22299), [`87e7143`](https://github.com/doctor-school/ds-platform/commit/87e7143dd89b7d6d9942f7008f92c64899dd8431), [`33d4899`](https://github.com/doctor-school/ds-platform/commit/33d4899eb80239139650707795fab82fc8be84e9), [`1853c46`](https://github.com/doctor-school/ds-platform/commit/1853c46b619aa78d69e4da96c6d5e1a7a02d517d), [`b7e535c`](https://github.com/doctor-school/ds-platform/commit/b7e535c34ce4bbd750c5167f750c3e88dd7b381d), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`096f73f`](https://github.com/doctor-school/ds-platform/commit/096f73ff412db2ac636cd04cb624209e7613da93), [`b1e5396`](https://github.com/doctor-school/ds-platform/commit/b1e5396f7a3516895a1e1dcd10a7fd62090d9f61), [`a4c37d2`](https://github.com/doctor-school/ds-platform/commit/a4c37d24812727cbfad64cd969446b0ee234848a), [`e26551d`](https://github.com/doctor-school/ds-platform/commit/e26551d777b683079f7dbed7f68e9ab8475a4508), [`7bb7040`](https://github.com/doctor-school/ds-platform/commit/7bb7040046f9ee2f2f4f0b3c007918bc9d2cba84), [`3ae7607`](https://github.com/doctor-school/ds-platform/commit/3ae7607a52c1143dcd1fae78b854ce627cf94b6b), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`1d53550`](https://github.com/doctor-school/ds-platform/commit/1d535508dc5f0bcb0b82964b12ecc1f74d58b52a), [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd), [`390c917`](https://github.com/doctor-school/ds-platform/commit/390c9178288cc3737efbad87ba9ee1dbe5289d6b), [`640a608`](https://github.com/doctor-school/ds-platform/commit/640a60846ef16544d4bf4e61d4d22db6e6d53ba1), [`0f0ad57`](https://github.com/doctor-school/ds-platform/commit/0f0ad57d1e3223ab7124ff38b1363be43eb579d2), [`2680028`](https://github.com/doctor-school/ds-platform/commit/26800282aa5c1ec2e30bc099b836f8aab06b9c18), [`103c74d`](https://github.com/doctor-school/ds-platform/commit/103c74deb7f6e51c0467c520ebfd1813272000bb), [`5912916`](https://github.com/doctor-school/ds-platform/commit/5912916deaab5efea847a94fada3f0ea232634b1), [`972ccca`](https://github.com/doctor-school/ds-platform/commit/972ccca5d12e9bbe83f2be7c0c4ca90aa9401e9e), [`2886d85`](https://github.com/doctor-school/ds-platform/commit/2886d856bdb3e594c42940e936fd17aa762fde57), [`10b79df`](https://github.com/doctor-school/ds-platform/commit/10b79df97b15616247eb2999b49359c1d6889cda)]:
  - @ds/schemas@7.0.0
  - @ds/db@4.0.0
  - @ds/learning@0.1.0
  - @ds/legal-content@0.2.0

## 4.0.0

### Major Changes

- [#1891](https://github.com/doctor-school/ds-platform/pull/1891) [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-24 — the event speaker line-up has a single source. `event_experts`
  links to published experts are now the only thing any read resolves: the
  free-text `speakers` array is gone from the event write contract and from every
  read DTO, the dual-source projection in `speaker-projection.{service,repository}`
  lost its legacy arm and orders on `position ASC, linkId ASC`, and
  `storefront/doctor-events.repository.ts` (`findLeadSpeakers`) plus
  `events/around-event.resolver.ts` read links instead of the withdrawn table.
  The staged-migration machinery of the withdrawn design is removed with it —
  `events/event-speakers.reconcile.ts`, the migration-phase fence and its e2e
  spec, and the `tools/deploy` rollback floor. Migration
  `0036_speaker_cutover.sql` drops `event_speakers`, `event_experts.legacy_speaker_id`
  (with its FK and unique index) and the 0032 phase objects in one release.

  BREAKING: a client that still sends `speakers` on an event write has the key
  stripped (the line-up it meant to set is not set), the same key on the
  `.strict()` legacy-broadcast create body is a hard 400, and
  `LEGACY_SPEAKER_CONFLICT` is no longer a member of the published error-code
  union.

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

- [#1936](https://github.com/doctor-school/ds-platform/pull/1936) [`57ef112`](https://github.com/doctor-school/ds-platform/commit/57ef11212e6cab3c3dde3029775688ff9cc74ed4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-10 (layer 1): the same-origin return-target whitelist gains the doctor-storefront event page `/events/<slug>` as a third declared shape, and the doctor storefront gains `POST /v1/storefront/doctor/confirm` — the 003 verification hop plus the LD-8 landing (return to the point of interest, the nearest honest destination with a stated reason when it went stale, the events feed when there is no target at all).

- [#2033](https://github.com/doctor-school/ds-platform/pull/2033) [`d04e10a`](https://github.com/doctor-school/ds-platform/commit/d04e10a0c24dce99c573cc33862e8ef8bc64e823) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-6 ([#1542](https://github.com/doctor-school/ds-platform/issues/1542)) / EARS-7 ([#1543](https://github.com/doctor-school/ds-platform/issues/1543)): the doctor registration command now records consents on its own terms. `packages/schemas` declares the closed list of purposes the 021 surface renders (`DOCTOR_REGISTER_CONSENT_PURPOSES` + `isDoctorRegisterConsentPurpose`) and the command's `consent` items are refused at the I/O boundary when they name anything else — 003's `ConsentAcceptanceSchema` stays open, because it serves every surface. `doctor-register.service.ts` gains `MARKETING_COMMUNICATIONS_VERSION` and stamps the server's wording version on the marketing row exactly as it already did for the partner-data row, so a recorded consent can only ever claim wording this surface actually rendered; an undeclared purpose is dropped there too, as the domain half of the same rule.

  Net effect on the doctor: withholding the marketing opt-in costs nothing and leaves no row at all, granting it writes exactly one dated, versioned row, and a purpose no screen ever displayed can no longer reach the append-only `consent_records` table. No rendered change on either storefront.

- [#1903](https://github.com/doctor-school/ds-platform/pull/1903) [`659c615`](https://github.com/doctor-school/ds-platform/commit/659c615c9b7e487afaf479b4c9aa76122c10a3ef) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-29 — a `recordings:backfill` operator CLI that attaches and publishes the
  missing recordings of platform-born эфиры through the ordinary AttachRecording +
  PublishRecording commands, with a dry-run and a per-row report.

- [#1899](https://github.com/doctor-school/ds-platform/pull/1899) [`7039a26`](https://github.com/doctor-school/ds-platform/commit/7039a263e4c22cefbb6f1e794da3eaa3f95cfe3d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `POST /v1/admin/legacy-broadcasts` now requires a canonical `Idempotency-Key` (014 EARS-17.1): a retried create replays the original 201 instead of authoring a second эфир

- [#1927](https://github.com/doctor-school/ds-platform/pull/1927) [`71f382c`](https://github.com/doctor-school/ds-platform/commit/71f382ce9b17e97ad947da94773143c378f9179e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-22: the admin «Записи» tab lists recordings through the shared instant list — server-backed search, status and kind facets, removable chips, one «Сбросить всё» and a server pager. The recordings admin collection read gains the 012 list query (`page`/`pageSize`/`q`/`status`/`kind`/`includeRetired`, retired rows excluded by default) and returns an unfiltered `slots` projection beside the filtered page, so a filter can never empty the operator's two named slots. `AdminDataList` gains two optional props (`headingLevel`, `includeRetiredLabel`), both defaulted to today's behaviour.

- [#1807](https://github.com/doctor-school/ds-platform/pull/1807) [`5a8e03f`](https://github.com/doctor-school/ds-platform/commit/5a8e03f0746ffcc3b8fb7260d906785f4b7b9a0e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-1 — one shared event-page core: `EventPageView` (the 004 public projection widened in place with `format` and `seatsLeft`) is now read by both storefronts, the doctor host through the new `GET /v1/storefront/doctor/events/:idOrSlug` that delegates to the same service. Participation is a single server-resolved policy — `ParticipationCta` (`register` · `registered` · `enter-room` · `switch-to-online` · `sold-out` · `unavailable`) — served as a per-viewer sibling read on each host, so neither storefront branches on lifecycle, registration, format or seats of its own.

### Patch Changes

- [#1805](https://github.com/doctor-school/ds-platform/pull/1805) [`28b7850`](https://github.com/doctor-school/ds-platform/commit/28b785045c9ce2a7d96ce65242ac635ddf52d197) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 LD-2 — «показать ещё» is offered only when something lies beyond the
  horizon. `GET /v1/storefront/doctor/events` decided `nextTo` from the horizon
  WIDTH alone, so every read below the 365-day maximum named a next `to`, even
  when the doctor's whole future was empty — the control walked into an empty
  widening. `nextTo` is now answered from the data, under the same predicate the
  feed selects with: `null` when no feed-eligible event lies in
  `[to, from + MAX_HORIZON)`, otherwise the smallest whole-step boundary that
  COVERS the nearest such event. The response contract is unchanged.

- [#1942](https://github.com/doctor-school/ds-platform/pull/1942) [`f93d81c`](https://github.com/doctor-school/ds-platform/commit/f93d81c444ebf021f0562c18e8b76b3dc4354bd2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-6 — the «Идёт сейчас» block above the doctor events feed, server-resolved and self-clearing

  A running эфир no longer hides below the feed horizon: `GET /v1/storefront/doctor/events/live` answers the one targeted live event (earliest `startsAt` when several run at once) or `null`, and the doctor storefront renders the strip above the feed. Liveness and entry policy stay where they already live — 006's lifecycle state through `RoomService`, registration through `ParticipationService` — so a registered doctor's action opens the room and everyone else's opens the event page; the client never derives liveness from a start time. The strip itself is a shared block, `@ds/design-system/blocks` `LiveEventStrip`, built from the canvas, and it clears itself on a bounded 30-second refresh (`DOCTOR_EVENTS_LIVE_REFRESH_SECONDS`) rather than on a reload, while a failed poll keeps the last known strip.

- [#1831](https://github.com/doctor-school/ds-platform/pull/1831) [`17d7ba8`](https://github.com/doctor-school/ds-platform/commit/17d7ba861219bee75220ccb1a652e2b0ee233647) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - legacy `in_archive` эфир recording is playable on the public page; wrong-machine lifecycle refusals name the real command/target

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

- [#1898](https://github.com/doctor-school/ds-platform/pull/1898) [`a97edc2`](https://github.com/doctor-school/ds-platform/commit/a97edc21ed65c0e2f45523f3e5b0d361c783c7f8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-11 — `GET /v1/public/events` paged on a cursor encoded from the
  millisecond `Date` node-postgres returns, while `events.starts_at` is
  `timestamptz` and stores microseconds. The truncated cutoff was strictly EARLIER
  than the instant it came from, so the row that issued the cursor satisfied the
  keyset predicate again and the next page served it once more — a non-terminating
  page loop on a zero-auth route for any event whose `starts_at` carries
  sub-millisecond digits. The listing now reuses the shared
  `public-event-cursor` module ([#1294](https://github.com/doctor-school/ds-platform/issues/1294)): the cursor carries the instant exactly as
  Postgres renders it and the comparison casts that text straight back to
  `timestamptz`, in both the ascending («Предстоящие») and the descending
  («Прошедшие») direction. The cursor is opaque by contract and the response shape
  is unchanged; cursors issued by the previous build are refused with the same 400.

- [#1850](https://github.com/doctor-school/ds-platform/pull/1850) [`dad13c3`](https://github.com/doctor-school/ds-platform/commit/dad13c3628625ef2ac5b67bcb4cc144b299ebb71) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-2 slice 1 — the registration-free decision set. The public event read
  now carries `links: AroundEvent` (school / speaker pages / community), resolved
  per host by one shared resolver from a route table each storefront owns; a
  destination that does not exist has no key at all, so the page renders plain
  text rather than a dead link. The «Программа» section now always renders — the
  PDF download when one is attached, and otherwise an honest lifecycle-specific
  statement instead of an omitted block. «О чём событие», «Программа» and the hero
  kicker move out of the two host routes into shared `@ds/design-system` blocks.

- [#2043](https://github.com/doctor-school/ds-platform/pull/2043) [`3356918`](https://github.com/doctor-school/ds-platform/commit/335691832c6479ab2019da6b35864bfeb07cdffd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-20 ([#1607](https://github.com/doctor-school/ds-platform/issues/1607)): migration 0028 carries the reviewed per-id Expert name mapping. Its coverage guard now fails closed on a retained `experts` row outside the reviewed mapping instead of on any retained row at all, and backfills `family_name` / `given_name` / `patronymic` for the covered rows before the structured-name constraint is added. A mapping id absent from the table is not an error. No parser: 012 §LD-10 makes existing Expert names reviewed data, never parsed input.

- [#1947](https://github.com/doctor-school/ds-platform/pull/1947) [`1bd60a0`](https://github.com/doctor-school/ds-platform/commit/1bd60a0bbfbd64663ef490bd20450496d753ed94) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - taxonomy relation creates map a concurrent unique-constraint loser to 409 instead of 500 (012 EARS-17 sweep)

- [#1885](https://github.com/doctor-school/ds-platform/pull/1885) [`9e0fdff`](https://github.com/doctor-school/ds-platform/commit/9e0fdfff40b62e6a1fec30173f3eed8942d520a0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-12 — fix a non-terminating public page loop on the event-ordered
  relationship traversals. `GET /v1/public/projects/:key/events` and
  `GET /v1/public/directions/:key/events` encoded their keyset cursor from the
  millisecond-precision `Date` node-postgres returns, while `events.starts_at`
  keeps microseconds; the truncated cutoff re-matched the row that issued the
  cursor, so a caller paging with a bounded `limit` was served the same row
  forever. The cursor now carries the instant as Postgres renders it.

- [#1736](https://github.com/doctor-school/ds-platform/pull/1736) [`ec6b4f8`](https://github.com/doctor-school/ds-platform/commit/ec6b4f86d0f6b4b0c93ae55dc16d1fcb43c6b8c4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(1655): resolve the real client IP behind the reverse-proxy chain

  The Fastify adapter is now constructed with `trustProxy` set to the trusted proxy
  addresses (new `TRUSTED_PROXIES` env, defaulting to loopback + link-local + the
  private ranges). Every source-address control — the EARS-13 rate-limit windows,
  the login-challenge gate, the session/admin-session fingerprint and the
  bot-protection guard — reads `request.ip`, which previously resolved to the Caddy
  container for every visitor. The trusted set is a predicate over proxy addresses
  rather than a hop count, so the 1-hop (Caddy → api) and 2-hop (Caddy → doctor
  rewrite → api) chains both resolve the caller, and an `x-forwarded-for` presented
  by an untrusted peer is ignored.

  **Deploy impact — a one-time forced sign-out.** The session fingerprint folds the
  client `IP/24`; it is bound once when the session is established and never
  rebound, and prod sessions live in Redis with a 30 d TTL, so they survive the api
  restart. Existing sessions were fingerprinted against the proxy container's /24;
  after this deploy the term re-derives from the real client's /24, so **every
  signed-in user and every admin operator is signed out exactly once and signs in
  again**. No data is affected. Deploy in a quiet window. Ongoing, the binding also
  evicts a session when the client's own /24 changes (cellular roaming, CGNAT
  reassignment) — the ADR-0001 §6 intent, which the constant term had made a no-op.
  Owner ack (2026-09-02):
  https://github.com/doctor-school/ds-platform/pull/1736#issuecomment-5505979858

- Updated dependencies [[`98d9509`](https://github.com/doctor-school/ds-platform/commit/98d9509a65216edfd8d6c99a9074b82d011e4cd9), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`f93d81c`](https://github.com/doctor-school/ds-platform/commit/f93d81c444ebf021f0562c18e8b76b3dc4354bd2), [`e926d75`](https://github.com/doctor-school/ds-platform/commit/e926d75c9c71037687fc25de37e41539a3ba3d6d), [`654f3ba`](https://github.com/doctor-school/ds-platform/commit/654f3baaf2dd8772de1820e2199baa982d539102), [`8c54c06`](https://github.com/doctor-school/ds-platform/commit/8c54c06f7f4ce452eb2665d4680d1ce80fe87ad1), [`04fa58f`](https://github.com/doctor-school/ds-platform/commit/04fa58f9dcbbc0131e30bdb3cd0bb52413c05d9d), [`d565d04`](https://github.com/doctor-school/ds-platform/commit/d565d049c4597b7ab2e30d34ec673f110abcfaf7), [`d32a070`](https://github.com/doctor-school/ds-platform/commit/d32a07089ea8b9c36f8cb085cc610d238042a70e), [`e6f4eba`](https://github.com/doctor-school/ds-platform/commit/e6f4eba29b04faac067a62ad4ce9b7fcdb09cb32), [`57ef112`](https://github.com/doctor-school/ds-platform/commit/57ef11212e6cab3c3dde3029775688ff9cc74ed4), [`d04e10a`](https://github.com/doctor-school/ds-platform/commit/d04e10a0c24dce99c573cc33862e8ef8bc64e823), [`71f382c`](https://github.com/doctor-school/ds-platform/commit/71f382ce9b17e97ad947da94773143c378f9179e), [`0e0f1cf`](https://github.com/doctor-school/ds-platform/commit/0e0f1cf895748b9185ab44e5055044ba36a37a57), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`5a8e03f`](https://github.com/doctor-school/ds-platform/commit/5a8e03f0746ffcc3b8fb7260d906785f4b7b9a0e), [`cdd7b52`](https://github.com/doctor-school/ds-platform/commit/cdd7b52c9c64d27c976c08f4060b64f0c54830bd), [`dad13c3`](https://github.com/doctor-school/ds-platform/commit/dad13c3628625ef2ac5b67bcb4cc144b299ebb71), [`836cad8`](https://github.com/doctor-school/ds-platform/commit/836cad87fd5691ddfbcea3614cf1c3df4ca6b321), [`c734f7b`](https://github.com/doctor-school/ds-platform/commit/c734f7b8df04c6514550da38894ffd681f702f86), [`68ba282`](https://github.com/doctor-school/ds-platform/commit/68ba2821bfede1afd2d10cef8e62974450e2c889)]:
  - @ds/schemas@6.0.0
  - @ds/db@3.0.0

## 3.0.0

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

- [#1684](https://github.com/doctor-school/ds-platform/pull/1684) [`77d8a33`](https://github.com/doctor-school/ds-platform/commit/77d8a3369f6e5fb0cd4d8e6d2df692367d76c793) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Publicly readable post-live event page: `GET /v1/public/events/:idOrSlug` now carries the source-free recording projection (`state`, `primaryKind`, `secondaryKind`, `posterUrl`, `expectedBy`) and the portal event page renders the recording signal on an ended event — a `success` badge in the hero plus the kind/duration meta — while an archived event keeps its «в архиве» notice untouched (014 EARS-4). Adds a `success` variant to the design-system `Badge` primitive.

- [#1691](https://github.com/doctor-school/ds-platform/pull/1691) [`d9b1948`](https://github.com/doctor-school/ds-platform/commit/d9b1948d6ab4fbb11eec9021eee83041307d30b4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-9 — «Мои события» carries two tabs over the full registration history

  `GET /v1/me/events` now takes `?tab=upcoming|recordings` and answers with an
  envelope (`{ tab, data, counts }`) instead of a bare array: one tab of rows plus
  BOTH tabs' counts, so a surface can label the un-selected tab without a second
  read. «Предстоящие» keeps the shipped nearest-first order over the registered
  `published`/`live` events; «Записи» is the doctor's FULL `ended` history,
  newest-first, each row badged with its recording state — an ended event whose
  recording is not published yet still appears, badged «Запись готовится», so an
  эфир a doctor attended is never lost. `archived` events appear in neither tab; an
  unknown tab is a 400.

  The `/account/events` surface renders both tabs through the shared `EventList`
  block, with the tab as deep-linkable URL state (`?tab=recordings`).

- [#1679](https://github.com/doctor-school/ds-platform/pull/1679) [`69bbe50`](https://github.com/doctor-school/ds-platform/commit/69bbe50c16c5c7cd8a67a96603338a509369c345) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Publish completeness rules and the admin publish tab for projects, experts and partners (012 EARS-5).

### Patch Changes

- Updated dependencies [[`f8cb3f9`](https://github.com/doctor-school/ds-platform/commit/f8cb3f93c6c2512433a5840afcbdbbb0ef28a712), [`ea28861`](https://github.com/doctor-school/ds-platform/commit/ea2886168662925eb58ad522633e4a9f2bca40da)]:
  - @ds/db@2.0.0
  - @ds/schemas@5.0.0

## 2.0.0

### Major Changes

- [#1575](https://github.com/doctor-school/ds-platform/pull/1575) [`9ee8b78`](https://github.com/doctor-school/ds-platform/commit/9ee8b78b7b3c575a5cf8ae425517040baaaf8cae) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1483](https://github.com/doctor-school/ds-platform/issues/1483) (ADR-0016 §5): the taxonomy admin API renames its curated book and serves
  the two direction relations [#1484](https://github.com/doctor-school/ds-platform/issues/1484)'s targeting resolution will read.

  BREAKING — renamed routes: `/v1/admin/topics*` is now `/v1/admin/directions*`.
  The old paths are gone rather than aliased: the shipped surface is one operator
  admin whose only client ships from this repo, and a redirect would preserve the
  vocabulary the rename exists to retire.

  New admin surfaces, with the SAME authz as the existing taxonomy admin routes
  (`platform_admin`, recorded in the committed endpoint-authz matrix):

  - `/v1/admin/direction-specialties` — link a direction to one entry of the closed
    Минздрав nomenclature, list/read, and retire/restore. There is no PATCH: a link
    has no editable field, and «переставить» a link means retiring it and authoring
    the other one.
  - `/v1/admin/direction-adjacency` — author a DIRECTED edge between two directions
    with `kind` + `weight`, edit `kind`/`weight` while active (an edge's ENDS are
    immutable), and retire/restore. A retired edge refuses PATCH with 409.

  Writes take an `Idempotency-Key`; the lifecycle transitions take `If-Match` and
  answer a stale precondition with 412, exactly like the 012 relation routes.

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

### Minor Changes

- [#1598](https://github.com/doctor-school/ds-platform/pull/1598) [`3833f11`](https://github.com/doctor-school/ds-platform/commit/3833f1177f9fc93d47cdc75469582069a0eb9a4b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Curated event↔topic relationships (012 EARS-11). An event is filed under topics the catalogue already holds — the new «Темы» tab on the event detail links, retires and restores them through the §3.1 preview→confirm gate, with no inline topic creation and no delete. The admin surface is served by `/v1/admin/event-topics` (list filtered by either endpoint, create, transition-specific lifecycle-impact/retire/restore) and the public reads by `/v1/public/events/:idOrSlug/topics` and `/v1/public/topics/:idOrSlug/events`. The event's own `specialties[]` free-text axis is left untouched by every one of these paths.

- [#1636](https://github.com/doctor-school/ds-platform/pull/1636) [`3a13d7c`](https://github.com/doctor-school/ds-platform/commit/3a13d7cca9ec57062a8c102ef811471a7eb86651) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1610](https://github.com/doctor-school/ds-platform/issues/1610): author all five taxonomy relationships from either endpoint with one retained command, bounded server search, and the canonical in-dropdown Combobox.

- [#1625](https://github.com/doctor-school/ds-platform/pull/1625) [`89e24a2`](https://github.com/doctor-school/ds-platform/commit/89e24a2b49f59887977271210b7ea5b333e339ad) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the shared, controlled `EventList` and the Academy `/webinars` upcoming/past tabs. The public event feed now exposes an opaque cursor page with tab counts; ended events are newest-first and carry the canonical batch-resolved recording state. Academy keeps URL state for tabs, facets, cursor/page and week/month view while preserving its registered-event overlay.

- [#1654](https://github.com/doctor-school/ds-platform/pull/1654) [`61b46bc`](https://github.com/doctor-school/ds-platform/commit/61b46bcfb3ceb86fe3abafad026f05e4705b81c5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1646](https://github.com/doctor-school/ds-platform/issues/1646) (audit D2 of [#1639](https://github.com/doctor-school/ds-platform/issues/1639)): `POST /v1/public/specialty-choice` — the storefront's
  only unauthenticated write — now carries the EARS-13 rate limiter. Every
  accepted call mints an `idempotency_keys` row keyed by a header the CALLER
  chooses, and the TTL sweep soft-expires those rows rather than removing them, so
  an unbounded anonymous caller was unbounded row growth rather than merely wasted
  work.

  `@ds/api` minor, not patch: a client of this route gains a response it could not
  previously receive. Over the budget the route answers `429` as an RFC 7807
  problem naming neither the threshold nor the breached dimension (EARS-13/16),
  and a caller that handled only `200`/`422`/`428` now has a fourth case. Nothing
  is removed or renamed, and the accepted path is byte-identical.

  `@RateLimited` gains an optional scope tag, and this route passes one
  (`storefront:specialty-choice`). The tag partitions the limiter's
  source-address windows, so this endpoint owns its bucket and can never exhaust
  the ceiling `/v1/auth/register`, login and `password/reset` consume from the
  same address. Every existing auth call site keeps the argument-less form, whose
  keying is unchanged — the shared auth budget behaves exactly as before.

  The budget on this route is 20 requests / 15 minutes **per source address as the
  api resolves it**. No other dimension engages: the body carries no `identifier`
  / `email` / `phone`, so there is no per-user window, and the per-ASN ceiling is
  inert because no infrastructure layer sets `x-asn` in this deployment. And the
  api does not currently resolve the caller — `trustProxy` is unconfigured and
  nothing reads `x-forwarded-for` ([#1655](https://github.com/doctor-school/ds-platform/issues/1655)), while guest calls arrive through the
  doctor app's server-side `/v1/:path*` rewrite — so until [#1655](https://github.com/doctor-school/ds-platform/issues/1655) lands the
  effective production behaviour is a single shared bucket for this route: a
  global bound on anonymous `idempotency_keys` growth, not a per-caller control.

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

### Patch Changes

- Updated dependencies [[`3833f11`](https://github.com/doctor-school/ds-platform/commit/3833f1177f9fc93d47cdc75469582069a0eb9a4b), [`3a13d7c`](https://github.com/doctor-school/ds-platform/commit/3a13d7cca9ec57062a8c102ef811471a7eb86651), [`89e24a2`](https://github.com/doctor-school/ds-platform/commit/89e24a2b49f59887977271210b7ea5b333e339ad), [`e1b771f`](https://github.com/doctor-school/ds-platform/commit/e1b771fdeddc55990c67a5f903aba280d7d174b4), [`2d76e79`](https://github.com/doctor-school/ds-platform/commit/2d76e794ab7ef5d6ea937f2755d9819ef833042e), [`16dfd8b`](https://github.com/doctor-school/ds-platform/commit/16dfd8bb0388caff1a91032ee44d6c3ade0528ad), [`2883a90`](https://github.com/doctor-school/ds-platform/commit/2883a90d978fe1aa51edcb409ef9984fabdc585e), [`f9b61ce`](https://github.com/doctor-school/ds-platform/commit/f9b61ce678f906c31abcba507f3eff8e639e2c54), [`ba859b3`](https://github.com/doctor-school/ds-platform/commit/ba859b3d90fe7a9436dd677f92045ccbd79e8dbb), [`9ee8b78`](https://github.com/doctor-school/ds-platform/commit/9ee8b78b7b3c575a5cf8ae425517040baaaf8cae), [`b1533e3`](https://github.com/doctor-school/ds-platform/commit/b1533e318780e09c96689bb7de54283bf09c0e69), [`9ee8b78`](https://github.com/doctor-school/ds-platform/commit/9ee8b78b7b3c575a5cf8ae425517040baaaf8cae)]:
  - @ds/schemas@4.0.0
  - @ds/db@1.0.0

## 1.7.0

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

### Patch Changes

- Updated dependencies [[`efb730f`](https://github.com/doctor-school/ds-platform/commit/efb730f3fce255c9cbd9eee0de7cfd4ac4791d13), [`d2237c2`](https://github.com/doctor-school/ds-platform/commit/d2237c2f75e308574a7e6f1b01f8b3c1fa265a5c)]:
  - @ds/schemas@3.4.0

## 1.6.0

### Minor Changes

- [#1570](https://github.com/doctor-school/ds-platform/pull/1570) [`f1a6062`](https://github.com/doctor-school/ds-platform/commit/f1a606231c5c3c5ead47465023db479fb4d3b416) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-3 — the platform gains the closed Минздрав specialty reference book. A new `specialties_minzdrav` table is populated by a provenance-stamped seed from Приказ Минздрава России от 14.05.2026 № 435н (Раздел I, in force from 01.09.2026) plus the single «Другое» catch-all, and served by two public reads: `GET /v1/public/specialties` (the whole book with its own `total` — no count literal exists anywhere) and `GET /v1/public/specialties/frequent` (the ordered frequent subset the search-first catalog renders). `@ds/schemas` gains the `SpecialtyRef` / `SpecialtyBook` / `FrequentSpecialties` contracts, the `SPECIALTY_NOT_IN_BOOK` error code and the reusable `isSpecialtyBookMember` predicate; the book has no write path, and any specialty reference outside it is refused fail-closed with RFC 7807.

### Patch Changes

- Updated dependencies [[`f1a6062`](https://github.com/doctor-school/ds-platform/commit/f1a606231c5c3c5ead47465023db479fb4d3b416)]:
  - @ds/db@0.11.0
  - @ds/schemas@3.3.0

## 1.5.0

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

### Patch Changes

- [#1420](https://github.com/doctor-school/ds-platform/pull/1420) [`1d1be8f`](https://github.com/doctor-school/ds-platform/commit/1d1be8f5f4787214ce740eb46f4c6976112ab647) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Retained-row lifecycle: `record_status`/`deleted_at` on events, event speakers, stream config, registrations and users, all cascade FKs turned RESTRICT, and the event-edit/seed write paths now retire and restore rows instead of deleting them.
- Updated dependencies [[`f81468d`](https://github.com/doctor-school/ds-platform/commit/f81468d52165898f8c7b1f0de553917f4d0ed18b), [`1d1be8f`](https://github.com/doctor-school/ds-platform/commit/1d1be8f5f4787214ce740eb46f4c6976112ab647), [`2226016`](https://github.com/doctor-school/ds-platform/commit/222601672d17079eb06914a34dd894b6993dc4c3), [`d388a70`](https://github.com/doctor-school/ds-platform/commit/d388a70455b8c04eb9fe69fbb534da2765fe25a5)]:
  - @ds/db@0.10.0
  - @ds/schemas@3.2.0

## 1.4.0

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

### Patch Changes

- Updated dependencies [[`f17dca0`](https://github.com/doctor-school/ds-platform/commit/f17dca0366368a3b59dedb6e8c7aa604081eaca5), [`1789e78`](https://github.com/doctor-school/ds-platform/commit/1789e785c2e129a8876389215cf67e9a8d72bb63)]:
  - @ds/db@0.9.0
  - @ds/schemas@3.1.0

## 1.3.0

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

- [#1390](https://github.com/doctor-school/ds-platform/pull/1390) [`851bc55`](https://github.com/doctor-school/ds-platform/commit/851bc5502a0b9c5c99468533e1e6050ba64f281f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `POST /v1/admin/auth/login` no longer answers a PARTIAL identity-service fault
  with a 503. Every IdP call after the password check (the OIDC exchange, the
  EARS-3 factor read) is reached only by a valid credential pair on a
  `platform_admin`, so a distinct status there was returned for exactly one input
  class — a membership oracle the uniform refusal exists to deny. That span now
  returns the same uniform 401 «invalid credentials» as a wrong password, and the
  outage is recorded in the operator log rather than in the response.

  The FULL-outage carve-out is unchanged: when the password check itself is down —
  which every caller reaches, so the answer discriminates nobody — the route still
  returns the honest 503 «temporarily unavailable», and the admin login screen
  still renders its outage alert ([#1220](https://github.com/doctor-school/ds-platform/issues/1220)). The 503 posture of the second-factor
  routes ([#1211](https://github.com/doctor-school/ds-platform/issues/1211)) is untouched.

  No export, signature or payload shape changes; the admin app needs no update.

### Patch Changes

- Updated dependencies [[`74a1731`](https://github.com/doctor-school/ds-platform/commit/74a173134347ad1bafad8b54e3e16d62a4d8ec33), [`717921a`](https://github.com/doctor-school/ds-platform/commit/717921ab7da5745cff5f833bbbc049736b6a96d3)]:
  - @ds/schemas@3.0.0
  - @ds/db@0.8.0

## 1.2.0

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

### Patch Changes

- Updated dependencies [[`fde1591`](https://github.com/doctor-school/ds-platform/commit/fde1591457f63310d24ad5867b08695c7c263da2)]:
  - @ds/db@0.7.0
  - @ds/schemas@2.3.0

## 1.1.0

### Minor Changes

- [#1218](https://github.com/doctor-school/ds-platform/pull/1218) [`ab0d2d9`](https://github.com/doctor-school/ds-platform/commit/ab0d2d9f1f2f19d8abd468a4e0763a17d69c176d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 011 ([#1194](https://github.com/doctor-school/ds-platform/issues/1194)) — the LD-2 factor-removal route gains two refusals it was missing, and the module runbook gains the three facts an operator needs while using it.

  - **The removal target must be a mandatory-MFA principal.** `:id` is a raw IdP subject typed by the caller, so without a role floor `DELETE /v1/admin/users/:id/mfa` was a general "delete this account's TOTP factor" command over the whole IdP population — and the `auth.mfa.reset` row it writes would assert an ADMIN factor reset for an account that never held an admin factor, corrupting the one ledger EARS-9 exists to keep trustworthy. The target is now checked against the `role → mfa_required` policy (after the caller's own possession proof, so the read costs an IdP round-trip only for callers who already proved their factor) and a target outside it draws the EARS-7 uniform 401 — a distinct answer would make the endpoint a role oracle over the user population.
  - **An admin-session record predating the carried `identifier` is refused uniformly, not 500.** The field keys the ADR-0001 §7 per-user window; with it absent the route faulted inside the limiter and answered `500`, which both broke the EARS-7 uniformity and told a caller their session was unusual. It is now the same uniform refusal, and self-healing — the operator's next login writes a record that carries the identifier.
  - **`IdpClient.getProjectRoles(sub)`** is the read counterpart of `grantProjectRole`, implemented on the Zitadel adapter through the management-v1 user-grant search RPC (filtered to this deployment's project) and on the in-repo fake. It is org-scoped with `x-zitadel-orgid` exactly as the write sends `organizationId`, so a deployment with a configured `IDP_ORG_ID` cannot write the grant to one org and read roles from another; and it fails loudly (`IdpUnavailableError` → 503) rather than returning `[]`, so an outage can never present itself as a policy refusal on the recovery path. The wire shape is proven live against the v4.15 dev-stand and pinned by `zitadel.idp.spec.ts`.
  - **Runbook (`src/auth/README.md`).** A `503` returned _after_ the IdP accepted the DELETE means the convergence read faulted: the factor is gone and no `auth.mfa.reset` row was written — retry the (idempotent) call to close the ledger, rather than reading the 503 as "nothing happened". A suspected-compromise case additionally needs IdP-side session termination, because removal only forces re-enrollment at the target's _next_ login (revocation is tracked in [#1205](https://github.com/doctor-school/ds-platform/issues/1205)).

## 1.0.0

### Major Changes

- [#1201](https://github.com/doctor-school/ds-platform/pull/1201) [`2114512`](https://github.com/doctor-school/ds-platform/commit/2114512b17822587280804a012b875e1512d4343) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 011 EARS-1/2/3/10 — dedicated `__Host-ds_admin_session` tier, `role → mfa_required` policy, pending-auth.

  `@ds/schemas` (minor, additive): `AdminAuthStateSchema`, `AdminLoginRequestSchema`, `AdminLoginResponseSchema`, `AdminLogoutResponseSchema` and their inferred types.

  `@ds/api` (major, breaking runtime semantics): admin routes (`/v1/admin/**`) now authenticate **exclusively** via `__Host-ds_admin_session`. The doctor-portal `__Host-ds_session` — which authenticated the admin surface in the ADR-0004 design §3.2 wave-1 posture — is refused there as unauthenticated (`401`, plus an `auth.session.rejected` audit row), and state-changing admin endpoints additionally require the CSRF double-submit header. Primary auth at `POST /v1/admin/auth/login` issues no session: a `platform_admin` receives a short-lived pending-auth reference and the required next step. Portal session behaviour is unchanged.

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

### Patch Changes

- [#1209](https://github.com/doctor-school/ds-platform/pull/1209) [`852c709`](https://github.com/doctor-school/ds-platform/commit/852c70938040b4f2ab92a94f5df5eacf38c971b8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 011 EARS-3 ([#1208](https://github.com/doctor-school/ds-platform/issues/1208)) — the registered-TOTP-factor read now uses the management-v1 search RPC (`POST /management/v1/users/{id}/auth_factors/_search`). The plain `GET …/auth_factors` the adapter previously called is not routed by the deployed Zitadel and answers `404` for **every** user, and the adapter's `404 → false` carve-out turned that into "this admin has no second factor" — so an admin with a READY TOTP factor was re-routed into `mfa_pending_enrollment` on every login. With the search hop an absent factor is an empty `result[]`, so the carve-out is gone: every non-2xx (404 included) now raises `IdpUnavailableError` rather than resolving a permissive `false`.

- [#1209](https://github.com/doctor-school/ds-platform/pull/1209) [`852c709`](https://github.com/doctor-school/ds-platform/commit/852c70938040b4f2ab92a94f5df5eacf38c971b8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 011 EARS-3 ([#1208](https://github.com/doctor-school/ds-platform/issues/1208) review) — an IdP fault during admin primary auth is now an honest `503`, never a bare `500`. `AdminAuthController.login` maps `IdpUnavailableError` to `ServiceUnavailableException` with a generic "temporarily unavailable" body, matching the portal's [#202](https://github.com/doctor-school/ds-platform/issues/202) mapping. The unmapped throw was reachable only after a valid password on a `platform_admin`, so its 500 was a membership oracle against the otherwise uniform 401. The Zitadel session created by the password check is also terminated (fail-soft) on every throw path after it, so a persistent fault no longer leaks one live IdP session per login attempt.

- [#1212](https://github.com/doctor-school/ds-platform/pull/1212) [`2923789`](https://github.com/doctor-school/ds-platform/commit/29237898c51d6687ea7689b3aa295aa28fc4fb82) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 011 EARS-5/EARS-6 ([#1211](https://github.com/doctor-school/ds-platform/issues/1211)) — an IdP fault on the admin second-factor routes is now an honest `503`, never a bare `500`. `POST /v1/admin/auth/mfa/enroll/start`, `/mfa/enroll/verify` and `/mfa/verify` map `IdpUnavailableError` to `ServiceUnavailableException` with the same generic "temporarily unavailable" body `login` already answers with ([#202](https://github.com/doctor-school/ds-platform/issues/202), [#1208](https://github.com/doctor-school/ds-platform/issues/1208)). The TOTP seam fails loud by design, so an outage previously surfaced as a 500 — a third status beside the uniform 401 (EARS-7) and the 429, reachable only by a caller already holding a live pending authentication. An outage is still not a failed attempt: it writes no `auth.mfa.failure` row and spends no lockout unit, so a downed IdP cannot lock out an operator who keeps retrying.

- Updated dependencies [[`823f0d3`](https://github.com/doctor-school/ds-platform/commit/823f0d319994754e6eb24092508ff5c76189cb88), [`d6b365f`](https://github.com/doctor-school/ds-platform/commit/d6b365fbeb28732c2b561f78b420ea060e96970b), [`40f50a8`](https://github.com/doctor-school/ds-platform/commit/40f50a8d316a17b00642d78de8bc64439ab0464d), [`2114512`](https://github.com/doctor-school/ds-platform/commit/2114512b17822587280804a012b875e1512d4343)]:
  - @ds/schemas@2.2.0

## 0.23.0

### Minor Changes

- [#1179](https://github.com/doctor-school/ds-platform/pull/1179) [`ad8edb2`](https://github.com/doctor-school/ds-platform/commit/ad8edb2bd7e5a942c70f9c729f073032a2e97878) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Enable Yandex SmartCaptcha on the production authentication surfaces: the portal now renders the widget and the API validates its token on protected actions.

## 0.22.0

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

### Patch Changes

- Updated dependencies [[`88bc412`](https://github.com/doctor-school/ds-platform/commit/88bc412cb3620e83202979c9026e8505d3a696d1), [`7355ade`](https://github.com/doctor-school/ds-platform/commit/7355adea6c7d76b471deecdee774f339ce049750)]:
  - @ds/schemas@2.1.0
  - @ds/db@0.6.0

## 0.21.0

### Minor Changes

- [#1153](https://github.com/doctor-school/ds-platform/pull/1153) [`326df3c`](https://github.com/doctor-school/ds-platform/commit/326df3cce477af6792d9f282e594888784cab69a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(006): show viewer display names in the webinar-room live chat (EARS-17, [#1121](https://github.com/doctor-school/ds-platform/issues/1121))

  A chat message now carries the poster's own display name so every participant sees who is speaking, instead of the anonymized «Участник <tag>» label (owner decision 2026-07-23, Option A — a reversal of the earlier «visible only to you» stance for names collected under the JIT room-entry prompt).

  - **`@ds/schemas`** (major — chat-identity field-semantics change): `RoomChatMessageSchema` gains `authorName: z.string().min(1).nullish()`. The field is **nullish** (nullable + optional) so a poster with no name set carries `null` and legacy history minted before the field existed (the key absent) still parses — the portal coalesces both to the tag fallback. No migration/backfill; the `users.display_name` column already ships (EARS-14).
  - **`@ds/api`**: the `PostChatMessage` path resolves the poster's own `display_name` alongside their `authorTag` and stamps it into the fanned-out payload; `authorName: null` when unset — never a name fabricated from email/roster identity. The stable non-PII `authorTag` still rides every payload as the self-identity key.
  - **`@ds/portal`**: the chat row renders the author's real name for others, «Вы» for the reader's own message, and «Участник <tag>» when `authorName` is null/absent. The JIT «Имя и фамилия» prompt copy now discloses «Ваше имя будут видеть участники чата эфира», replacing the old «видно только вам» promise.

### Patch Changes

- Updated dependencies [[`326df3c`](https://github.com/doctor-school/ds-platform/commit/326df3cce477af6792d9f282e594888784cab69a)]:
  - @ds/schemas@2.0.0

## 0.20.0

### Minor Changes

- [#1150](https://github.com/doctor-school/ds-platform/pull/1150) [`119d2d1`](https://github.com/doctor-school/ds-platform/commit/119d2d1c19f8a2e46cd1ed70970dda7aba5acc70) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-34/35: enumeration-safe recovery for email-unverified accounts ([#1131](https://github.com/doctor-school/ds-platform/issues/1131)).

  - EARS-34: a login-by-email-code request for an existing but email-unverified account no longer silently dead-ends. Instead of arming the Zitadel `otp_email` login challenge (which Zitadel never sends to an unverified email), the BFF re-issues the verify-to-sign-in code and dispatches the branded, code-only verification email out-of-band (fire-and-forget off the response path). The synchronous response stays byte-identical in status, body, and timing across nonexistent / existing-unverified / existing-verified identifiers (no existence or verification oracle).
  - EARS-35: a successfully completed password reset now marks the account's email verified (proof-of-mailbox-ownership), mirrored onto the users row, closing the stuck-unverified state through the existing recovery path. Idempotent, and no state is mutated before a valid reset token.

## 0.19.2

### Patch Changes

- [#1113](https://github.com/doctor-school/ds-platform/pull/1113) [`c717a70`](https://github.com/doctor-school/ds-platform/commit/c717a70e3c587ffbec36239bc030d64dc724f765) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix: registration / password-reset verification code is now case-insensitive end-to-end. The `OtpField` slotted variant uppercases each keystroke, and the auth BFF trims + uppercases the code before the Zitadel verify / reset hop, so a doctor who types the UPPERCASE code lowercased (or whose keyboard/paste pads it) still verifies. No consumer-visible API change.

## 0.19.1

### Patch Changes

- [#1077](https://github.com/doctor-school/ds-platform/pull/1077) [`961a532`](https://github.com/doctor-school/ds-platform/commit/961a532995eb1568446f1973c478b24fe557fef5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - EARS-13 auth rate-limit ceilings become env-overridable per var (`RATE_LIMIT_PER_USER_15MIN` / `RATE_LIMIT_PER_IP_15MIN` / `RATE_LIMIT_PER_ASN_1H`) for an ops / load-test window ([#1076](https://github.com/doctor-school/ds-platform/issues/1076)). Inert additive knob: unset ⇒ the byte-identical EARS-13 defaults (per-user 10/15 min, per-IP 20/15 min, per-ASN 100/h); a malformed / ≤0 / non-integer value is ignored with a loud warn and the default kept — never an unlimited state, never a boot crash.

## 0.19.0

### Minor Changes

- [#1056](https://github.com/doctor-school/ds-platform/pull/1056) [`073b6f3`](https://github.com/doctor-school/ds-platform/commit/073b6f39a2c23d258cbbe991fc8c61d9d774bec4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Email-verify and password-reset codes now ride Zitadel's `returnCode` and are delivered by the BFF mailer as branded, Russian, code-only, fully link-free emails (003 EARS-29): the code leads the subject, the body shows it as one unbroken enlarged token with an explicit 1-hour expiry line, and the mail carries zero links. Zitadel keeps full code authority (generate/store/expire/verify) but sends nothing for these types; the transiting code is scrubbed from every egress — logs, traces, error reports, provider echoes, audit ledger (EARS-30). The Zitadel-side `verifyemail`/`passwordreset` message-text overrides and the `urlTemplate`/`sendLink` send hops are retired.

- [#1057](https://github.com/doctor-school/ds-platform/pull/1057) [`ee58331`](https://github.com/doctor-school/ds-platform/commit/ee5833198e6413c67df4ad5114ee76fb2966dada) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - BFF mailer transport gains the mail.ru→Resend failover chain (003 EARS-31, design §14.3): one channel switch per send on a rate-limit/availability rejection (mail.ru 451, Resend 429, any 4xx/5xx/connection failure), never a same-channel retry, delivered only on a provider 2xx; both channels failing is fail-closed with both provider codes while the enumeration-safe API response stays unchanged (never a 500). Every failover and relay failure emits a structured log, a `bff_mailer_relay_events_total{event,provider,code}` Prometheus counter, and a GlitchTip event (EARS-32). New Resend adapter is configured via `RESEND_API_KEY` (failover-only per the recorded 152-ФЗ posture, design §14.6); the Mailpit sink path ([#209](https://github.com/doctor-school/ds-platform/issues/209)) never fails over to a real provider.

- [#1055](https://github.com/doctor-school/ds-platform/pull/1055) [`0cbe990`](https://github.com/doctor-school/ds-platform/commit/0cbe9904884bcf6d6b2e4801e3f85726be549cc7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the public month-calendar read side for the webinar listing (004 EARS-15/EARS-16): `GET /v1/public/events?month=YYYY-MM` returns the month's publish-visible events (`published`/`live`/`ended`, the month's already-past events included) as the thin publish-safe `MonthBroadcastEntry` allow-list, and `GET /v1/public/events/month-counts?year=YYYY` returns exactly 12 per-month event counts for the picker. Both endpoints are public (no auth), cacheable, and group by МСК (fixed UTC+3) month boundaries. Adds the `MonthBroadcastEntry` / `MonthlyEventCount` projections plus the `mskMonthRange` / `mskYearRange` SSOT helpers to `@ds/schemas`.

- [#1074](https://github.com/doctor-school/ds-platform/pull/1074) [`bdf9ffd`](https://github.com/doctor-school/ds-platform/commit/bdf9ffd1977c12e71b10d5d2b1c5b678edfbcce4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - BFF gains a recipient-scoped, env-gated synthetic-send suppression seam for the [#873](https://github.com/doctor-school/ds-platform/issues/873) load-test (003 EARS-33, design §14.8). With `LOADTEST_SUPPRESS_SYNTHETIC` ON, a transactional email or SMS addressed to a reserved synthetic recipient (email domain suffix `LOADTEST_SYNTHETIC_DOMAIN`, default `@loadtest.invalid`; SMS number prefix `LOADTEST_SYNTHETIC_MSISDN_PREFIX`, default `+999`) is dropped at the single mailer/SMS send point BEFORE the relay/provider hop — after the identical request-shape pipeline the load test must exercise (enumeration-safe wrapper, `register-notice-throttle`, artifact composition / EARS-14 budget) — and counted on `mailer_synthetic_suppressed_total{channel}` with a loud structured log line, so zero real send leaves the box. Three-state matrix, fail-closed on the toggle: OFF (default → the seam is fully inert) sends every recipient normally; ON + tagged → suppressed; ON + untagged → normal. It never touches the global `EMAIL_DELIVERY_MODE` / `SMS_DELIVERY_MODE`. Backend-only (no UI). [#1068](https://github.com/doctor-school/ds-platform/issues/1068) blocks [#873](https://github.com/doctor-school/ds-platform/issues/873) phase 2.

### Patch Changes

- [#1039](https://github.com/doctor-school/ds-platform/pull/1039) [`9685fd6`](https://github.com/doctor-school/ds-platform/commit/9685fd6dc20f56e0a18be10e2a67418aeadf8fb6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(auth): the session-self surface (session/refresh/logout) admits a `platform_admin`-only principal, not just `doctor_guest` — an operator provisioned admin-only is no longer locked out of (and orphaning sessions on) the admin app ([#1038](https://github.com/doctor-school/ds-platform/issues/1038)).

- Updated dependencies [[`0cbe990`](https://github.com/doctor-school/ds-platform/commit/0cbe9904884bcf6d6b2e4801e3f85726be549cc7)]:
  - @ds/schemas@1.4.0

## 0.18.4

### Patch Changes

- [#921](https://github.com/doctor-school/ds-platform/pull/921) [`b9d81e6`](https://github.com/doctor-school/ds-platform/commit/b9d81e60ee711e37f5940743db54c75eb09174e9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fix the verification email's CTA dead-end ([#904](https://github.com/doctor-school/ds-platform/issues/904)): the button now points at `/verify#email=<address>` — the identifier rides the URL fragment (never sent to the server, so the [#869](https://github.com/doctor-school/ds-platform/issues/869) mail-scanner-prefetch invariant holds), so a cold email-button open seeds the account and the code submits. The portal `/verify` screen now seeds the email from the fragment (query `?email=` kept as a same-tab/backward-compat fallback) and a validation-blocked submit (e.g. no identifier) surfaces a visible localized error instead of a silent no-op.

## 0.18.3

### Patch Changes

- [#894](https://github.com/doctor-school/ds-platform/pull/894) [`0247f98`](https://github.com/doctor-school/ds-platform/commit/0247f98e5d2aeda24e4d8a724007d3d36be06015) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Password-reset email is code-only ([#880](https://github.com/doctor-school/ds-platform/issues/880)): the EARS-11 reset send now carries the `sendLink` oneof with a bare portal `/reset` urlTemplate, so the email's button never lands on Zitadel's hosted set-password page and no URL in the mail consumes anything on GET; the `passwordreset` message text is branded (ru+en) at provisioning with the [#869](https://github.com/doctor-school/ds-platform/issues/869) code-only contract (code as one unbroken enlarged token, subject leading with the code, explicit 1-hour expiry, ignore-if-not-requested line).

## 0.18.2

### Patch Changes

- [#891](https://github.com/doctor-school/ds-platform/pull/891) [`1dd740a`](https://github.com/doctor-school/ds-platform/commit/1dd740a9d399262c2fb31100000fcc6a6cb59376) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Identity emails no longer greet users with the internal «<local-part> guest» placeholder ([#878](https://github.com/doctor-school/ds-platform/issues/878)): user creation now sends an explicit Zitadel `displayName` = the registration email, and every user-facing IdP email greets with a neutral «Здравствуйте!» — the email-OTP login mail is fully branded code-only (subject leads with the code), and the dormant verify-phone / password-change / init templates get the same neutral greeting. Password-reset rework is tracked separately ([#880](https://github.com/doctor-school/ds-platform/issues/880)).

- [#879](https://github.com/doctor-school/ds-platform/pull/879) [`e9f835e`](https://github.com/doctor-school/ds-platform/commit/e9f835eecb3343acc7c9a67f40e98a3931de9b0b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix: the registration verification email is code-only ([#869](https://github.com/doctor-school/ds-platform/issues/869)). Both email-verification sends (initial EARS-3 + EARS-25 resend) deliver a branded Russian mail whose subject leads with the code and whose body shows it as one unbroken, enlarged token with an explicit 1-hour expiry — no code-consuming link (mail-scanner AV prefetch GETs every URL in a delivered message, burning GET-consumed deep-links). Zitadel's default CTA into its hosted login-v2 UI is replaced by a bare portal `/verify` navigation URL (`SendEmailVerificationCode.urlTemplate`, no query/params — nothing consumed on GET); the user types the code on the portal `/verify` screen where the existing auto-login replay signs them in. The `/v1/auth/verify` contract, SMS hops, and enumeration-safety (EARS-16/24/25) are unchanged.

## 0.18.1

### Patch Changes

- [#852](https://github.com/doctor-school/ds-platform/pull/852) [`6f535b0`](https://github.com/doctor-school/ds-platform/commit/6f535b0bd1f9c9bbfaedca8c29f33f4bfc46b79b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix: program-PDF download from the public event page ([#842](https://github.com/doctor-school/ds-platform/issues/842)) — `ObjectStorage.urlFor` now issues a short-lived SigV4 presigned GET (15 min TTL) instead of a plain unsigned object URL, which the private prod bucket denied with `AccessDenied`. The in-memory fake mirrors the signed-GET contract (unsigned URL shape → 403), so dev/test verification can no longer pass a URL shape prod refuses.

## 0.18.0

### Minor Changes

- [#818](https://github.com/doctor-school/ds-platform/pull/818) [`0a49a96`](https://github.com/doctor-school/ds-platform/commit/0a49a9678325f66e56b5ea4c35c28d8a2d5a9344) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat: [#770](https://github.com/doctor-school/ds-platform/issues/770) account profile v1 — `GET /v1/me/profile` (EARS-27: session-scoped self-read of `{email, emailVerified, phone, phoneVerified, displayName}`, nullable-and-present wire shape) + the real `/account` profile surface (EARS-28: canvas «Разделы» render — avatar initials + inline display-name edit, email row with verified badge, read-only phone with explicit empty state, password-reset handoff, «Мои события» link, sign-out; raw session claims removed from the DOM)

### Patch Changes

- Updated dependencies [[`0a49a96`](https://github.com/doctor-school/ds-platform/commit/0a49a9678325f66e56b5ea4c35c28d8a2d5a9344)]:
  - @ds/schemas@1.3.0

## 0.17.0

### Minor Changes

- [#797](https://github.com/doctor-school/ds-platform/pull/797) [`33f2156`](https://github.com/doctor-school/ds-platform/commit/33f2156dfb2da61cfd5e7657d7a158eaa25122eb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Display-name SSOT + self-scoped `SetDisplayName` endpoint (006 EARS-14/16, [#705](https://github.com/doctor-school/ds-platform/issues/705)): the `users` mirror gains a nullable `display_name` column (no backfill), the SSOT for a doctor's «Имя и фамилия» collected just-in-time at first webinar-room entry — never at registration. A new `me` module serves two `authenticated` / `doctor_guest` / `fast-path` routes: `PUT /v1/me/display-name` (`SetDisplayName` — writes the trimmed, non-empty-after-trim, ≤100-char name via the `packages/schemas` `SetDisplayNameRequest` SSOT to the caller's OWN row) and `GET /v1/me/display-name` (the caller's own `{ displayName: string | null }`). Self-only by construction — no endpoint takes a target user id, so no caller reaches another doctor's name — and the display name never enters chat payloads (chat identity stays the non-PII author tag). New schema exports: `SetDisplayNameRequestSchema`, `MyDisplayNameSchema`, `DisplayNameSchema`.

### Patch Changes

- Updated dependencies [[`33f2156`](https://github.com/doctor-school/ds-platform/commit/33f2156dfb2da61cfd5e7657d7a158eaa25122eb)]:
  - @ds/schemas@1.2.0
  - @ds/db@0.5.0

## 0.16.0

### Minor Changes

- [#775](https://github.com/doctor-school/ds-platform/pull/775) [`54c0175`](https://github.com/doctor-school/ds-platform/commit/54c01754735186fd86c6bbbbf2649c343d84c8eb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Reconcile depth (EARS-19, [#753](https://github.com/doctor-school/ds-platform/issues/753)): the mirror-sync sweep now closes the full reconciliation depth deferred by 003. It resolves mirror-vs-Zitadel divergence **Zitadel-wins** on the identity fields (`email`/`phone`/`email_verified`/`phone_verified`) while preserving the mirror-owned `role`/`id`/`created_at`, and emits an `auth.reconcile.divergence` audit event naming only the changed field names (never the values). Users removed or deactivated in Zitadel have their mirror row **soft-deleted** (new nullable `users.deactivated_at`; rows are never hard-deleted so the audit trail survives) and are not re-granted `doctor_guest`; a user that reappears active is reactivated. `deactivated_at` is a projection flag, not an authz gate. The real `listUsers()` adapter now paginates in full and throws on failure so a partial/failed enumeration can never wipe the mirror.

### Patch Changes

- Updated dependencies [[`54c0175`](https://github.com/doctor-school/ds-platform/commit/54c01754735186fd86c6bbbbf2649c343d84c8eb)]:
  - @ds/db@0.4.0

## 0.15.1

### Patch Changes

- [#723](https://github.com/doctor-school/ds-platform/pull/723) [`589f68f`](https://github.com/doctor-school/ds-platform/commit/589f68f6cac69db3dfa2b7a93e9493edc2578efc) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-2 ([#627](https://github.com/doctor-school/ds-platform/issues/627)): garbage-collect superseded program-PDF objects on reference swap. A successful PDF replacement now deletes the superseded object key from object storage after the swap is durably committed (best-effort — a storage failure warn-logs the orphan key and never fails the edit). The `ObjectStorage` port gains `delete(key)` (S3 adapter + in-memory fake).

- [#724](https://github.com/doctor-school/ds-platform/pull/724) [`cbda29f`](https://github.com/doctor-school/ds-platform/commit/cbda29f6a06bf0dcf25fd2ac30864a252b5f2a33) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fix [#709](https://github.com/doctor-school/ds-platform/issues/709): an IdP-authenticated session whose `zitadel_sub` had no `users` mirror row (webhook miss/lag, or a mirror row lost while the IdP session stayed alive) bounced every mirror-backed authenticated surface into a silent `/login` → `/account` redirect carousel via the generic 401. The session auth hook now lazily self-heals the mirror on an authenticated read (EARS-26): a targeted `IdpClient.getUser(sub)` fetch + the same idempotent `UserMirrorService.upsert` and `doctor_guest` re-grant the Zitadel webhook and reconciliation sweep perform, before the handler runs. EARS-16 generic-401 semantics for genuinely unauthenticated callers are unchanged.

## 0.15.0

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

### Patch Changes

- Updated dependencies [[`29ae731`](https://github.com/doctor-school/ds-platform/commit/29ae731096a929745d64800e97d059bded702605)]:
  - @ds/schemas@1.1.0
  - @ds/db@0.3.0

## 0.14.0

### Minor Changes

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

- [#636](https://github.com/doctor-school/ds-platform/pull/636) [`68c6f83`](https://github.com/doctor-school/ds-platform/commit/68c6f838648df6b5ecc0bf24d94cb1737cfba8a1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 005 EARS-3 — one-registration invariant + idempotent RegisterForEvent

  Enforces the one-registration invariant (realizes US-1, US-5): one doctor + one
  event = **at most one** registration, regardless of how many times or through
  which path (one-tap, guest-through-auth, «мои события» re-entry) the doctor
  registers. A repeat is an **idempotent no-op** returning the existing
  registration — no duplicate row, no second `DoctorRegisteredForEvent`, no second
  `audit_ledger` entry (design §2/§5; ADR-0003 §5/§6).

  - `@ds/db` — `UNIQUE (user_id, event_id)` on `registrations`, migration
    `0008_registrations_unique.sql`. The migration **dedups any pre-existing
    duplicate rows first** (keeping the earliest `registered_at`, tie-broken on the
    lower `id`) before adding the constraint, so it applies cleanly on a database
    where EARS-1's pre-constraint insert could have accumulated duplicates
    (latent-only in pre-pilot). The invariant is enforced in the database, not by
    client discipline.
  - `@ds/api` — `RegisterForEvent` is now an idempotent `INSERT … ON CONFLICT
(user_id, event_id) DO NOTHING` + read-back keyed on the constraint, correct
    under the insert-race (one inserts, the other reads back — never a duplicate nor
    a lost registration). On the **first insert only** it appends exactly one
    terminal `audit_ledger` row (`webinar.registration.created`, the durable
    `DoctorRegisteredForEvent`; opaque subject + ids only, no PD), in the same
    transaction as the insert; an idempotent repeat appends none — the
    exactly-one-then-none invariant. Both first insert and repeat return
    `{ registered: true, registeredAt }`.

  The terminal audit row is landed here (not EARS-8) because its
  exactly-one-on-first-insert / none-on-repeat guarantee is a direct consequence of
  the `ON CONFLICT` insert/conflict discrimination that is EARS-3's core — design §5,
  the Invariants, and the EARS-3 AC all assign it to the register command's first
  insert. EARS-8 ([#572](https://github.com/doctor-school/ds-platform/issues/572)) now owns the `EventRoster` read model plus the no-PII
  cross-check on top of the record. Built and E2E-driven against seeded fixture
  events until feature 007 delivers authoring/transitions (tracked seam, parent
  [#564](https://github.com/doctor-school/ds-platform/issues/564)).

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

- [#611](https://github.com/doctor-school/ds-platform/pull/611) [`bdbfbc9`](https://github.com/doctor-school/ds-platform/commit/bdbfbc983a8e5e7ab59ed12b075be07cad2ffe7e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 007 EARS-4 — publish transition (draft → published)

  Lands the first **named** lifecycle command of the Webinars event admin (feature
  007, EARS-4 + EARS-8): `PublishEvent`.

  - `@ds/api` — `POST /v1/admin/events/:id/publish` (`platform_admin` / fast-path,
    EARS-8). It runs through the EARS-7 closed-set guard — publish is **refused
    with a 409 unless the event is in `draft`** (any non-draft origin leaves the
    state untouched) — and, on success, applies the `draft → published` move **and
    appends exactly one** terminal `audit_ledger` row **atomically** in a single
    transaction (`event_type = event.published`, keyed to the acting admin; the
    aggregate id + `from`/`to` in `metadata`, no PD — ADR-0003 §6). Publishing is
    the single visibility signal: the same `EventLifecycleState` write makes the
    event publicly reachable on the 004 event page + upcoming listing and opens 005
    registration gating — one state, no second boolean flag (EARS-9). There is no
    idempotent re-publish (a second publish from `published` is the guard's 409).

  The admin publish **action** (stock Refine, offered only from `draft` via
  `EventAdminDetail.validTransitions`) and the browser E2E journey are the tracked
  integration slice ([#595](https://github.com/doctor-school/ds-platform/issues/595), blocked by EARS-1…7); this handler ships the backend
  command + its Vitest e2e. The remaining named transitions (open / close /
  archive) are sibling handlers (EARS-5/6).

- [#620](https://github.com/doctor-school/ds-platform/pull/620) [`cabf346`](https://github.com/doctor-school/ds-platform/commit/cabf34668acf91bf7a7fcf0d354cfa425f0e208e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 007 EARS-5 — open/close room (published → live → ended)

  Lands the director's two air-day lifecycle commands of the Webinars event admin
  (feature 007, EARS-5 + EARS-8): `OpenRoom` and `CloseRoom`.

  - `@ds/api` — `POST /v1/admin/events/:id/open` (`OpenRoom`, `published → live`)
    and `POST /v1/admin/events/:id/close` (`CloseRoom`, `live → ended`), both
    `platform_admin` / fast-path (EARS-8). Each runs through the EARS-7 closed-set
    guard on the shared `namedTransition` path — open is **refused with a 409
    unless the event is in `published`**, close **unless it is in `live`** (any
    other origin leaves the state untouched and writes no audit row) — and, on
    success, applies the move **and appends exactly one** terminal `audit_ledger`
    row **atomically** (`event_type = event.went_live` / `event.ended`, keyed to
    the acting admin; the aggregate id + `from`/`to` in `metadata`, no PD —
    ADR-0003 §6). Opening the room starts 006 admission of registered doctors +
    presence capture; closing it stops admission + heartbeat/chat acceptance and
    **bounds the presence window** (006 EARS-7). The `live` window is exactly these
    two transitions — the single `EventLifecycleState` 006 gates on, no second flag
    (EARS-9). 006's own admission/heartbeat/chat refusal logic consumes this state
    and is out of scope, as are publish (EARS-4) and archive (EARS-6).

  The admin open/close **actions** (stock Refine, each offered only from its valid
  state via `EventAdminDetail.validTransitions`) and the browser E2E journey are
  the tracked integration slice ([#595](https://github.com/doctor-school/ds-platform/issues/595)); this handler ships the backend commands +
  their Vitest e2e. `publish()` was refactored onto the same shared
  `namedTransition` helper (no behavior change).

- [#625](https://github.com/doctor-school/ds-platform/pull/625) [`9c3c882`](https://github.com/doctor-school/ds-platform/commit/9c3c8827cb1668e871ff4788bb8fd70484b7928e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 007 EARS-6 — manual archive transition (ended → archived)

  Lands the operator's manual post-broadcast archive command of the Webinars event
  admin (feature 007, EARS-6 + EARS-8): `ArchiveEvent`.

  - `@ds/api` — `POST /v1/admin/events/:id/archive` (`ArchiveEvent`,
    `ended → archived`), `platform_admin` / fast-path (EARS-8). It runs through the
    EARS-7 closed-set guard on the shared `namedTransition` path — archive is
    **refused with a 409 unless the event is in `ended`** (any other origin leaves
    the state untouched and writes no audit row) — and, on success, applies the
    move **and appends exactly one** terminal `audit_ledger` row **atomically**
    (`event_type = event.archived`, keyed to the acting admin; the aggregate id +
    `from`/`to` in `metadata`, no PD — ADR-0003 §6). After archive the event
    **leaves all public surfaces** off the single `EventLifecycleState` (EARS-9):
    004's upcoming listing drops it by state and its public event page degrades to
    the archived-notice body (a **200**, never a dead 404 — the notice rendering is
    the consumer slice 004 EARS-5). `archived` is **terminal** — no reopen (EARS-7).

  Archive is manual by design — **LD-2**: wave 1 carries **no scheduler and no
  time-based automation** that could fire the transition (a source-scan test
  asserts no timer primitive exists in the events module); a time-based
  auto-archive policy is a named wave-2 candidate. The admin archive **action**
  (stock Refine, offered only from `ended` via `EventAdminDetail.validTransitions`)
  and the browser E2E journey are the tracked integration slice ([#595](https://github.com/doctor-school/ds-platform/issues/595)); this
  handler ships the backend command + its Vitest e2e.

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

### Patch Changes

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

- [#687](https://github.com/doctor-school/ds-platform/pull/687) [`d57ac0c`](https://github.com/doctor-school/ds-platform/commit/d57ac0c7b609f1ace068c67af2181c54ee1181e2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(room): 006 EARS-7 — room-close stops heartbeat + chat capture

  When the event leaves `live` (the director closes the room, feature 007), the
  system stops accepting heartbeats and chat posts for that event and the room
  degrades to the truthful ended state (feature 006, EARS-7; realizes US-3, US-4).
  This handler adds no new code path — the refusal is the SAME server-side admission
  gate as EARS-1 (`authenticated ∧ registered ∧ live`): once the event leaves `live`
  the `live` condition fails and every room operation is refused server-side. EARS-7
  pins that close semantics as one coherent, verified story.

  - `@ds/api` — the `RoomConfig` grant read, the gated heartbeat, and the gated chat
    post are each refused with a `409` carrying the truthful `ended` state once the
    room closes. A beat/post accepted while the room was open is refused the instant
    it closes, and NO beat or post lands after close (`presence_beats` does not grow).
    Per-doctor presence minutes (EARS-5) are therefore computed over the beats
    captured **while the room was open** — a beat refused after close never exists,
    so it cannot inflate the sponsor minutes. Pinned by the Vitest e2e
    (`apps/api/test/room/room-close.e2e-spec.ts`).
  - `@ds/portal` — the room surface degrades TRUTHFULLY: after close the gate no
    longer issues the grant, so the `not-live` branch routes the doctor to the 004
    ended lifecycle state («Эфир завершён») with no watchable player, no writable
    chat, and no room composition — never a soft wall over a dead room. Verified
    end-to-end on the live stand (`apps/portal/e2e/room-close.spec.ts`).

  The 006↔007 lifecycle seam is unchanged (the live → ended transition is driven by
  seeded events until 007's director controls land, tracked on parent [#576](https://github.com/doctor-school/ds-platform/issues/576));
  Stage-B canvas fidelity is batched at [#584](https://github.com/doctor-school/ds-platform/issues/584).

- Updated dependencies [[`70f5e3e`](https://github.com/doctor-school/ds-platform/commit/70f5e3e80c90a1738096c2909165a682dd6ee9c7), [`ce4b05d`](https://github.com/doctor-school/ds-platform/commit/ce4b05dd06d5d0c2ed39e04b87f7cca2d396185b), [`1547fa4`](https://github.com/doctor-school/ds-platform/commit/1547fa4afa1ffcf84290e28a9b2eef368743763c), [`68c6f83`](https://github.com/doctor-school/ds-platform/commit/68c6f838648df6b5ecc0bf24d94cb1737cfba8a1), [`31b97f2`](https://github.com/doctor-school/ds-platform/commit/31b97f246adfad18d56c336a6559234b1a26c26a), [`e3ce9eb`](https://github.com/doctor-school/ds-platform/commit/e3ce9eb7780d283d52e32321e1fc145ec1720981), [`59bbc2e`](https://github.com/doctor-school/ds-platform/commit/59bbc2ed5ff990402c97f755b230a03696c84ff3), [`f20f1da`](https://github.com/doctor-school/ds-platform/commit/f20f1da596fce75b03c6696b968e52f95566934c), [`b46b15a`](https://github.com/doctor-school/ds-platform/commit/b46b15ad2e7b37d0129db0461240979544438c10), [`2993933`](https://github.com/doctor-school/ds-platform/commit/29939330ee4c3e904842e699e512fe632d8deb9f), [`1b80b39`](https://github.com/doctor-school/ds-platform/commit/1b80b39a7e69c490425d96fd0eedab1bb63d24e7), [`c99ba53`](https://github.com/doctor-school/ds-platform/commit/c99ba534eb7b7e3b1816b43baa7b645edec98550), [`074d2e7`](https://github.com/doctor-school/ds-platform/commit/074d2e78c828fe86687c31038ed61e7285e681d9), [`bac9f1e`](https://github.com/doctor-school/ds-platform/commit/bac9f1eaceca4fb20da17b4e1bdba5fe8effdd66), [`05f0964`](https://github.com/doctor-school/ds-platform/commit/05f0964d92f288ba58e05364e82ae01076afb9e2), [`da579b0`](https://github.com/doctor-school/ds-platform/commit/da579b0450b90ea48e40c37f5c7051b3e32e6f75), [`c959008`](https://github.com/doctor-school/ds-platform/commit/c9590083f62c08b274311dbfe101ba914425d873), [`9d5fc7c`](https://github.com/doctor-school/ds-platform/commit/9d5fc7c14cc44a0e4db071329e8581ddc3d5a211)]:
  - @ds/schemas@1.0.0
  - @ds/db@0.2.0

## 0.13.0

### Minor Changes

- [#482](https://github.com/doctor-school/ds-platform/pull/482) [`b3c3587`](https://github.com/doctor-school/ds-platform/commit/b3c35873923a50a295421c34846032bb11696a31) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add GlitchTip (self-hosted Sentry-compatible) error monitoring to the api. `@sentry/node` is initialised only when `SENTRY_DSN` is set (prod only; a no-op on the dev-stand / CI), and a global exception filter reports 5xx / unexpected errors while leaving client-facing responses unchanged. PII is stripped from every event (request, user, and server context removed; breadcrumbs disabled) per ADR-0011. Self-hosted GlitchTip is the 152-ФЗ-compliant, RF-zone replacement for Sentry SaaS (ADR-0004 §15 / ADR-0005 §10) — DSO-125.

### Patch Changes

- Updated dependencies [[`88514b6`](https://github.com/doctor-school/ds-platform/commit/88514b60c93d47805dcc71539e84f89f8b2edda8)]:
  - @ds/schemas@0.9.0

## 0.12.0

### Minor Changes

- [#321](https://github.com/doctor-school/ds-platform/pull/321) [`0c679fa`](https://github.com/doctor-school/ds-platform/commit/0c679faae7a1639341a575638316064c7592cb56) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Resend registration verification code ([#319](https://github.com/doctor-school/ds-platform/issues/319), EARS-25): `POST /v1/auth/verify/resend`.

  - **New endpoint** — `POST /v1/auth/verify/resend` takes `{ identifier }` (the email) and re-issues the Zitadel `otp_email` registration verification code **enumeration-safely**: a code is re-issued only for an existing, **unverified** registrant; an unknown identifier or an already-verified one is a silent no-op with an identical ack (`resend_requested`), status, and timing (EARS-16). It is `@Public @RateLimited @TimingEqualized @BotProtected("verify-resend")` like the other abuse-prone unauthenticated surfaces, and appends an `otp.sent` ledger row (EARS-18) only when a code is actually issued — so the ledger is not itself an existence oracle. Lets a registrant whose first code did not arrive re-request it from the existence-agnostic `/verify` screen (EARS-24) without re-typing the password.
  - **New `@ds/schemas` exports** — `VerifyResendRequestSchema` / `VerifyResendRequest` and `VerifyResendResponseSchema` / `VerifyResendResponse` (loose `{ identifier }` contract, like `PasswordResetRequestSchema`).
  - **New IdP port method** — `IdpClient.resendEmailVerification(identifier)` resolves the identifier → Zitadel `sub` internally (mirroring `requestPasswordReset` / `requestEmailOtp`) and re-issues the code only for an existing, unverified registrant, returning a server-side boolean that drives the ledger decision (never reflected into the response). The pre-existing `requestEmailVerification(sub)` is not reused directly because it takes a resolved `sub`, whereas this endpoint receives a raw identifier and the port carries no other targeted lookup.

### Patch Changes

- Updated dependencies [[`0c679fa`](https://github.com/doctor-school/ds-platform/commit/0c679faae7a1639341a575638316064c7592cb56)]:
  - @ds/schemas@0.8.0

## 0.11.0

### Minor Changes

- [#312](https://github.com/doctor-school/ds-platform/pull/312) [`3cacb44`](https://github.com/doctor-school/ds-platform/commit/3cacb446955cb681dd201614971b24f1fe41c2a2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Auth identity-sync hardening ([#119](https://github.com/doctor-school/ds-platform/issues/119), 003-design §11): wire the periodic reconciliation sweep and harden the Zitadel webhook.

  - **Reconcile scheduler** — `ReconcileScheduler` registers a config-driven `@nestjs/schedule` interval that calls `ReconcileService.sweep()` (the EARS-19 eventual-consistency backstop). Period is `RECONCILE_SWEEP_INTERVAL_MS` (default 15 min; `0` disables); the scheduler guards against overlapping ticks and is fail-soft.
  - **Manual ops trigger** — `pnpm --filter @ds/api reconcile:sweep` boots an HTTP-less Nest context and runs one sweep (`{ reconciled: N }`). Not an HTTP endpoint: v1 has no admin-auth surface.
  - **Constant-time webhook secret check** — the `IDP_WEBHOOK_SECRET` comparison now uses `crypto.timingSafeEqual` (no length oracle, fail-closed preserved), removing a timing side-channel in the prior string compare.
  - **Sweep skips machine/service accounts** — `listUsers()` enumerates Zitadel users without email/phone (e.g. the BFF service user); those are skipped so the `users_email_or_phone` CHECK no longer fails the sweep, and `reconciled` counts only human identities.

## 0.10.0

### Minor Changes

- [#223](https://github.com/doctor-school/ds-platform/pull/223) [`0413ad6`](https://github.com/doctor-school/ds-platform/commit/0413ad67fba93d3a3c10e04e70017ce42aec4319) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Relax password-recovery friction: auto-login after reset + forgiving auth rate-limit ([#221](https://github.com/doctor-school/ds-platform/issues/221), [#222](https://github.com/doctor-school/ds-platform/issues/222), 003 EARS-12/13).

  Two product-owner-approved refinements to feature 003 found in live testing, both
  shipped together.

  **Auto-login after password reset ([#221](https://github.com/doctor-school/ds-platform/issues/221), EARS-12).** Completing a password reset
  no longer drops the user back on `/login`. `POST /v1/auth/password/reset/complete`
  keeps the global force-logout (`revokeAllForSub`) and the `PasswordResetCompleted`
  audit, then mints a **fresh authenticated session** for the subject via the same
  `SessionService.establish` hop login uses — emitting the identical session-created
  `LoginSucceeded` audit row and setting the `__Host-ds_session` cookie. The
  response body stays token-free (`{status:"reset_completed"}`, EARS-8). The IdP
  port's `completePasswordReset` now returns a checked `IdpSession` (the real
  adapter runs a `POST /v2/sessions` password check with the new password; the
  `FakeIdpClient` is no more permissive). The portal `/reset` page routes to
  `/account` on success. A bad/expired code or unknown identifier is unchanged — the
  same generic 400, no session, no existence oracle (EARS-16).

  **Forgiving auth rate-limit ([#222](https://github.com/doctor-school/ds-platform/issues/222), EARS-13, ADR-0001 §7).** The per-user EARS-13
  ceiling is raised **5 → 10 / 15 min** so a normal forgot-password → login recovery
  flow is not throttled mid-journey (per-IP 20/15 min and per-ASN 100/h unchanged).
  A **successful** login AND a **successful** reset-complete now **forgive** (clear)
  the per-user window for that identifier (`RateLimitService.reset({ip, identifier})`,
  keyed identically to the guard), so a recovering user is never stranded. Only the
  per-user window is forgiven — per-IP / per-ASN are deliberately left intact. The
  throttled response stays generic (no account-existence oracle).

## 0.9.0

### Minor Changes

- [#210](https://github.com/doctor-school/ds-platform/pull/210) [`bd2e078`](https://github.com/doctor-school/ds-platform/commit/bd2e07842252e03d52b8912d7441f4cf7e68a446) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Flag-gate the BFF account-exists notice transport on `email-delivery-real` ([#209](https://github.com/doctor-school/ds-platform/issues/209), 003 EARS-23).

  The EARS-23 account-exists notice ([#207](https://github.com/doctor-school/ds-platform/issues/207)/[#208](https://github.com/doctor-school/ds-platform/issues/208)) selected its SMTP transport purely
  from `MAILER_SMTP_*` env, blind to the `email-delivery-real` Unleash flag — so
  flipping the flag moved Zitadel's identity-credential channel to the real relay
  while the BFF notice stayed on Mailpit (an inconsistent, per-channel toggle).

  `SmtpMailer` now carries a **dual transport** — the **Mailpit intercept**
  (`MAILER_SMTP_*`, the dev/test default) and the **real relay** (reusing the
  `IDP_SMTP_REAL_*` creds) — and selects per send from the `email-delivery-real`
  flag read **live** (env default `EMAIL_DELIVERY_MODE === "real"` as the
  Unleash-unreachable fallback), mirroring `DeliveryReconcileService`. One operator
  flag flip now moves **both** channels between Mailpit-intercept and the real relay
  with no restart. Fail-soft: flag ON but `IDP_SMTP_REAL_*` unconfigured ⇒ warn and
  use the intercept (never throws, never silently drops); the selected transport's
  host unset ⇒ the existing logged no-op holds. FakeMailer ↔ SmtpMailer create-time
  parity and the [#207](https://github.com/doctor-school/ds-platform/issues/207) invariants (fire-and-forget, per-address throttle, no
  account/consent/`auth.register` write, EARS-16-identical response) are unchanged.

  `env.schema.ts` gains the optional `IDP_SMTP_REAL_HOST` (carries `host:port`),
  `IDP_SMTP_REAL_PORT`, `IDP_SMTP_REAL_USER`, `IDP_SMTP_REAL_PASSWORD`, and
  `IDP_SMTP_REAL_SENDER_ADDRESS` (`secure` derived from port 465).

- [#191](https://github.com/doctor-school/ds-platform/pull/191) [`c3c73a4`](https://github.com/doctor-school/ds-platform/commit/c3c73a4af9d61f7e3a1636436460e3a9b48323d0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(api): [#185](https://github.com/doctor-school/ds-platform/issues/185) migrate runtime feature flags to Unleash + delivery reconcile

  The api now reads three dev-stand runtime flags from Unleash (server SDK,
  `unleash-client`) so an operator toggles them in the Unleash admin UI with no
  `.env.local` edit + restart:

  - `bot-protection` — read **live per request** by the captcha guard/provider. The
    `SmartCaptchaProvider` master switch became an `isEnabled()` callback wired to
    the live flag; `BOT_PROTECTION_ENABLED` is now the bootstrap default and the
    **fail-closed** fallback (an Unleash outage never silently opens the gate).
  - `email-delivery-real` / `sms-delivery-real` — drive a **reconcile**: the api
    does not send OTP email/SMS (Zitadel does, via its active provider), so a flag
    change cannot branch in code — it repoints Zitadel. A new `DeliveryReconcileService`
    reacts to the SDK `changed` event (and reconciles on boot), finds the Zitadel
    provider whose stable `description` matches the desired mode among the
    pre-configured pair (`provision.sh` now ensures BOTH Mailpit + real SMTP and
    both sms-sink + SMS-Aero providers), and calls the admin `…/_activate`. It holds
    no SMTP/SMS secrets (only flips which provider is active), is idempotent
    (already-active ⇒ no-op), and safe (a not-provisioned target ⇒ leave the active
    provider, log a clear note, never activate the wrong one).

  A new `FeatureFlagsService` wraps the SDK behind a `FEATURE_FLAGS` port: reads are
  fail-soft (env default when Unleash is unreachable / the flag is unknown), with a
  clean SDK shutdown on `OnModuleDestroy` (shutdown hooks enabled in `main.ts`). New
  env: `UNLEASH_URL`, `UNLEASH_API_TOKEN`. The delivery flags' boot/Unleash-unreachable
  fallback derives from the existing `EMAIL_DELIVERY_MODE` / `SMS_DELIVERY_MODE` knobs
  (`mode === "real"`) — the SAME vars `provision.sh` uses to activate the boot provider,
  so boot intent and the api fallback share one source of truth (no parallel boolean).
  The SDK + reconcile bind only when their env is present (the shared-CI / fake-IdP
  default runs env-only), so the api test topology is unchanged.

### Patch Changes

- Updated dependencies [[`1e45957`](https://github.com/doctor-school/ds-platform/commit/1e45957ac70d20c67b80b7f612d85d8421fafb67), [`a381363`](https://github.com/doctor-school/ds-platform/commit/a38136342b366df2dcbac73f674e8f806cd3b6e9)]:
  - @ds/schemas@0.7.0

## 0.8.0

### Minor Changes

- [#156](https://github.com/doctor-school/ds-platform/pull/156) [`0de3290`](https://github.com/doctor-school/ds-platform/commit/0de32903ae781ec5f5663807c6e0e3a28fc33c77) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(api): [#153](https://github.com/doctor-school/ds-platform/issues/153) wire EARS-6/7 OTP-login against real Zitadel Session v2

  The real Zitadel adapter's four passwordless-login methods — `requestEmailOtp`,
  `loginWithEmailOtp`, `requestSmsOtp`, `loginWithSmsOtp` — were fail-closed seams
  that rejected, so no passwordless login (EARS-6 email / EARS-7 SMS) could
  complete against a real Zitadel; only password login ([#122](https://github.com/doctor-school/ds-platform/issues/122)) and verification
  ([#148](https://github.com/doctor-school/ds-platform/issues/148)) were live-wired. They are now real Session v2 wire calls, the twin of
  [#122](https://github.com/doctor-school/ds-platform/issues/122)/[#148](https://github.com/doctor-school/ds-platform/issues/148).

  The request hop creates a Zitadel session with a `user` check plus an
  `otpEmail`/`otpSms` challenge (`POST /v2/sessions`) so Zitadel dispatches the
  code via its notifier; it is enumeration-safe like `requestPasswordReset` — an
  unknown identifier or any provider error still resolves void, never an existence
  oracle. The verify hop updates the same session with the submitted code
  (`POST /v2/sessions/{id}`) and, on a 2xx, caches the checked-session token via
  `rememberSessionToken` so the shared `exchangeSessionForTokens` hop mints tokens;
  any miss (no live challenge / wrong-or-expired code / unknown identifier) returns
  `null`, all indistinguishable (EARS-16). The cached challenge is deleted only on
  a successful verify (single-use); a failed verify KEEPS it so the user retries
  the SAME already-delivered code against the SAME Zitadel session — matching the
  fake, letting Zitadel natively own the attempt-limit / lockout / code expiry
  (EARS-15), and avoiding a fresh `requestSmsOtp` that would burn a paid SMS send
  and the EARS-14 budget on every typo. The challenge is carried between the two
  port calls by a new `otpChallenges` Map keyed by the lowercased identifier,
  mirroring the existing `sessionTokens` cache — a second hidden cross-request
  state on the singleton adapter that openly ADDS to the [#143](https://github.com/doctor-school/ds-platform/issues/143) (IdpSession port
  widening) debt rather than deepening it silently.

  The exact Session-v2 field names/paths are pinned deterministically by the
  adapter unit spec and AWAIT live confirmation against the dev-stand (the accepted
  [#122](https://github.com/doctor-school/ds-platform/issues/122)→[#145](https://github.com/doctor-school/ds-platform/issues/145)/[#148](https://github.com/doctor-school/ds-platform/issues/148) precedent). A new `IDP_ISSUER`-gated integration spec proves the
  email path end-to-end (request → Mailpit → login → token exchange) and SKIPS in
  CI; the SMS path has no dev-stand provider and is declared honestly as
  unit-pinned-only, not faked green. The `FakeIdpClient`-backed BFF suites are
  unchanged.

### Patch Changes

- [#154](https://github.com/doctor-school/ds-platform/pull/154) [`02773bd`](https://github.com/doctor-school/ds-platform/commit/02773bd6d66c59e8060b50c8768a7e0ac110d724) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(api): [#141](https://github.com/doctor-school/ds-platform/issues/141) keyed HMAC-SHA256 + pepper for audit_ledger identifier_hash

  The `audit_ledger` masked raw identifiers (email / phone) with a bare
  `createHash("sha256")`. Because the identifier space is low-entropy and an
  unkeyed digest is reproducible, the access-controlled ledger became an existence
  oracle — a rainbow table over a phone range trivially confirms whether a given
  identifier appears in a `auth.login.failure` / `auth.otp.sent` /
  `auth.password.reset_requested` row (ADR-0001 §7, ADR-0003 §6).

  `hashIdentifier` is now `HMAC-SHA256(pepper, identifier.toLowerCase())`, so the
  masked value is not reproducible without the server-side secret. The pepper is a
  new optional `AUDIT_IDENTIFIER_PEPPER` env key threaded explicitly into the pure
  mapping (`toLedgerRow` takes the bound mask), resolved once in the
  `DrizzleAuthAuditLog` constructor. The writer **fails closed**: construction
  throws if no pepper is configured in a non-test runtime; under VITEST a fixed
  deterministic test pepper keeps the DB-gated e2e suite runnable without
  provisioning a secret. Per-event ledger behaviour is unchanged — `identifier_hash`
  stays a hex string and no raw identifier ever reaches a row.

## 0.7.0

### Minor Changes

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

- [#142](https://github.com/doctor-school/ds-platform/pull/142) [`6c955c0`](https://github.com/doctor-school/ds-platform/commit/6c955c0c08177a7a86167f6f70d038a5b7599572) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(api): [#122](https://github.com/doctor-school/ds-platform/issues/122) wire real Zitadel OIDC session→token exchange (003 F2 decision-debt)

  Replaces the fail-closed seam in `ZitadelIdpClient.exchangeSessionForTokens`
  (EARS-8) and `refreshTokens` (EARS-9) with the real OIDC dance against a live
  Zitadel: authorize-with-session → link the checked session
  (`POST /v2/oidc/auth_requests/{id}`) → `authorization_code` token exchange, plus
  the `refresh_token` grant. Principal claims are parsed from the id_token —
  `roles[]` from the Zitadel project-roles claim
  (`urn:zitadel:iam:org:project:roles`) and `mfa` from `amr` — per 003-design §3.

  The exchange requires the OIDC **application** config, now plumbed end-to-end:
  `IDP_CLIENT_ID` / `IDP_CLIENT_SECRET` / `IDP_REDIRECT_URI` / `IDP_SCOPES`
  (`apps/api/src/config/env.schema.ts` → the `IdpModule` factory →
  `ZitadelConfig`). When that config is absent, both paths still fail closed (throw,
  mint nothing) — never an open gate (ADR-0001 §7) — while the rest of the adapter
  is unaffected. `FakeIdpClient` is unchanged (the dev/unit seam). Claim parsing
  and the three-hop wire shape are pinned by `idp/zitadel.idp.spec.ts`; the live
  path is asserted by an `IDP_ISSUER`-gated integration spec that skips in CI and
  until the dev-stand `ds-platform-dev` OIDC app is provisioned. Also records the
  003-design §11 decision that the Zitadel Action webhook authenticates with a
  shared secret (mTLS rejected for v1), feeding [#119](https://github.com/doctor-school/ds-platform/issues/119).

### Patch Changes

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

- [#146](https://github.com/doctor-school/ds-platform/pull/146) [`177eaf8`](https://github.com/doctor-school/ds-platform/commit/177eaf88f33718f6f78d5b7dabc04d90d914159a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(api): [#145](https://github.com/doctor-school/ds-platform/issues/145) send a `profile` on Zitadel `createUser` + live login wire-shape fixes (003)

  First live smoke-test of the real `ZitadelIdpClient` against a dev-stand Zitadel
  v4.15 surfaced three wire-shape deltas masked by the `FakeIdpClient` override in
  every auth e2e:
  1. **`createUser` → 400**: Zitadel v4 requires a `profile` object
     (`givenName`/`familyName`) on `POST /v2/users/human`. Self-service
     registration (EARS-1/2) collects no name (the `users` mirror has no name
     column, design §5), so the adapter now sends a minimal placeholder profile
     (`givenName` = email local-part or `"doctor"`, `familyName` = `"guest"`) —
     a pure adapter detail the domain never reads, mirrors, or surfaces.
  2. **`passwordLogin` rejected**: the `POST /v2/sessions` response does not echo
     the `factors` object live, so the checked user's id (our `sub`) is now read
     via a follow-up `GET /v2/sessions/{id}`.
  3. **OIDC authorize param**: the authorize 302 carries `authRequestID` (capital
     `ID`) live, not the lowercase `authRequest` the merged [#122](https://github.com/doctor-school/ds-platform/issues/122) code parsed.

  No portal-facing contract change — internal Zitadel-adapter fixes only.

  Adds an `IDP_ISSUER`-gated live integration spec
  (`test/auth/zitadel-create-user.e2e-spec.ts`) pinning the `createUser` wire
  shape (creation + the 409 duplicate→`alreadyExisted` enumeration hinge) so the
  delta cannot regress silently; it skips in CI (no `IDP_ISSUER`).

- [#152](https://github.com/doctor-school/ds-platform/pull/152) [`2f56c78`](https://github.com/doctor-school/ds-platform/commit/2f56c7853f670808fb50033f7821201bb2197162) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(api): [#148](https://github.com/doctor-school/ds-platform/issues/148) email/phone-verify resend wire-shape vs live Zitadel v4.15

  First live smoke-test of `ZitadelIdpClient` email/phone verification against a
  dev-stand Zitadel v4.15 surfaced four 404 wire-shape deltas masked by the
  `FakeIdpClient` and the scripted unit double (same class as [#145](https://github.com/doctor-school/ds-platform/issues/145)/[#122](https://github.com/doctor-school/ds-platform/issues/122)). The
  custom-verb paths were renamed to the live REST shapes:

  | Op           | Was (404 live)                         | Now (200 live)                     | Body                          |
  | ------------ | -------------------------------------- | ---------------------------------- | ----------------------------- |
  | email send   | `POST /v2/users/{id}/email/_send_code` | `POST /v2/users/{id}/email/resend` | `{ "sendCode": {} }`          |
  | phone send   | `POST /v2/users/{id}/phone/_send_code` | `POST /v2/users/{id}/phone/resend` | `{ "sendCode": {} }`          |
  | email verify | `POST /v2/users/{id}/email/_verify`    | `POST /v2/users/{id}/email/verify` | `{ "verificationCode": "…" }` |
  | phone verify | `POST /v2/users/{id}/phone/_verify`    | `POST /v2/users/{id}/phone/verify` | `{ "verificationCode": "…" }` |

  The send body is a oneof: `sendCode` routes the code through Zitadel's SMTP
  notifier (→ Mailpit on the dev-stand) and never echoes the secret inline.
  Fail-closed discipline is preserved — a non-2xx send still throws. Email send +
  verify are live-verified via a new `IDP_ISSUER`-gated round-trip e2e (send →
  fetch from Mailpit → verify) that skips in CI; phone paths are aligned by parity
  (the dev-stand has no SMS provider). No portal-facing contract change — internal
  Zitadel-adapter fixes only.

- [#144](https://github.com/doctor-school/ds-platform/pull/144) [`bd74198`](https://github.com/doctor-school/ds-platform/commit/bd74198215d88708092c42656485df6e75509234) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(api): [#122](https://github.com/doctor-school/ds-platform/issues/122) EARS-9 refresh grant omits the project-roles scope (live wire-shape)

  Proving the EARS-8/9 token exchange against a live dev-stand Zitadel (v4.15)
  surfaced a refresh-grant delta in the merged `ZitadelIdpClient.refreshTokens`: it
  sent the full default scope set — including the reserved
  `urn:zitadel:iam:org:project:roles` scope — on the refresh request, which Zitadel
  rejects with `invalid_scope` (per RFC 6749 §6 a refresh may only narrow to a
  subset of the originally-granted scopes). The fix sends **no** `scope` param on the
  refresh grant, which re-issues the full originally-granted set; the project-roles
  claim still rides the rotated id_token via the app's role-assertion config
  (`accessTokenRoleAssertion` / `idTokenRoleAssertion` + `projectRoleAssertion`), so
  `parseIdpClaims` still recovers `roles[]`. With this, the
  `zitadel-token-exchange.e2e-spec.ts` integration spec passes GREEN (EARS-8 + EARS-9)
  against the provisioned dev-stand OIDC app. Unit spec unchanged (it does not assert
  the refresh scope param).

- Updated dependencies [[`2f56c78`](https://github.com/doctor-school/ds-platform/commit/2f56c7853f670808fb50033f7821201bb2197162), [`6109639`](https://github.com/doctor-school/ds-platform/commit/610963971ea88b65796b80b59a571e92def6d9ca)]:
  - @ds/schemas@0.6.0

## 0.6.0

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

### Patch Changes

- Updated dependencies [[`cad6ad3`](https://github.com/doctor-school/ds-platform/commit/cad6ad3c7d1297ecc5a2e05a37d4b2d4b161b9ab), [`03d5d2e`](https://github.com/doctor-school/ds-platform/commit/03d5d2e79ffc84f13b88eac2e34c043e0b3ee294)]:
  - @ds/schemas@0.5.0

## 0.5.0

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

### Patch Changes

- Updated dependencies [[`2db1879`](https://github.com/doctor-school/ds-platform/commit/2db18796e2db751abe31c1f5287c9400fb9e3f84)]:
  - @ds/schemas@0.4.0

## 0.4.0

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

### Patch Changes

- Updated dependencies [[`6e7bd0c`](https://github.com/doctor-school/ds-platform/commit/6e7bd0c30e98f04fe0ccd9f3c93b4f3067006a2e)]:
  - @ds/schemas@0.3.0

## 0.3.0

### Minor Changes

- [#116](https://github.com/doctor-school/ds-platform/pull/116) [`abca9ca`](https://github.com/doctor-school/ds-platform/commit/abca9ca9ee9d7f07dfbaffcbe4d3c131b0bfa14e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(api,portal): [#84](https://github.com/doctor-school/ds-platform/issues/84) bootstrap BotProtection abstraction + Yandex SmartCaptcha adapter

  003 is the platform's first consumer of bot protection, so it bootstraps the
  mechanism behind an interface rather than a separate package (design §10.1,
  ADR-0001 open-q [#7](https://github.com/doctor-school/ds-platform/issues/7)). Backend (`@ds/api`): a `BotProtection` provider interface
  (`verify(token, action, clientIp) → ok`) bound to the `BOT_PROTECTION` DI token,
  a Yandex SmartCaptcha adapter (RF-accessible; fail-closed on any error), a
  `@BotProtected(action)` decorator, and a global `BotProtectionGuard` that no-ops
  unless a handler opts in — so swapping the provider (DSO-26) never touches a call
  site. Disabled by default (`BOT_PROTECTION_ENABLED=false`) so the dev-stand runs
  without a Yandex account.

  Frontend (`@ds/portal`): a provider-neutral `BotProtectionField` wrapping a
  self-contained Yandex SmartCaptcha widget that emits the token the guard
  verifies, wired onto the sign-in scaffold. EARS-17 policy (which surfaces, when)
  is owned by 003 F1/F5/F6; this ships the mechanism only. Closes [#84](https://github.com/doctor-school/ds-platform/issues/84).

## 0.2.0

### Minor Changes

- [#62](https://github.com/doctor-school/ds-platform/pull/62) [`275d575`](https://github.com/doctor-school/ds-platform/commit/275d575a0a5878c8a077146971b6e4cc7ce88d11) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(api): GET /v1/ready with Postgres + pgvector probes

  Adds a readiness endpoint that probes Postgres (`SELECT 1`) and the pgvector
  extension (`to_regtype('vector')`) via `Promise.allSettled`, returning a
  Zod-validated body (HTTP 200 when both pass, HTTP 503 — same shape — when any
  probe fails). `@ds/schemas` gains `ReadinessResponseSchema` + `CheckStatusSchema`
  (reusable building block for future Redis/MinIO/Centrifugo probes). Closes [#60](https://github.com/doctor-school/ds-platform/issues/60).

### Patch Changes

- Updated dependencies [[`275d575`](https://github.com/doctor-school/ds-platform/commit/275d575a0a5878c8a077146971b6e4cc7ce88d11)]:
  - @ds/schemas@0.2.0

## 0.1.0

### Minor Changes

- [#9](https://github.com/doctor-school/ds-platform/pull/9) [`1fa06ec`](https://github.com/doctor-school/ds-platform/commit/1fa06eccfbb41aae1b0de016f2012874b07a3f9e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Bootstrap `apps/api` (NestJS 11 + Fastify + nestjs-zod, ESM, Node 22) with the first endpoint `GET /v1/health` returning `{ status: 'ok', uptime, timestamp }` via `VersioningType.URI`. Bootstrap `packages/schemas` from stub to host `HealthResponseSchema` — the first Zod entry in the API SSOT (ADR-0002 §3, ADR-0006 §6.2).

### Patch Changes

- Updated dependencies [[`1fa06ec`](https://github.com/doctor-school/ds-platform/commit/1fa06eccfbb41aae1b0de016f2012874b07a3f9e)]:
  - @ds/schemas@0.1.0
