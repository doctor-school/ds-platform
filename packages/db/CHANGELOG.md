# @ds/db

## 4.0.0

### Major Changes

- [#3586](https://github.com/doctor-school/ds-platform/pull/3586) [`0d505a0`](https://github.com/doctor-school/ds-platform/commit/0d505a0452c2579719f4d106978ec4504e6f553f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Projects catalog (030, [#3503](https://github.com/doctor-school/ds-platform/issues/3503)): migration 0055 absorbs the 012 projects — every project keeps its id, slug, state, version and links, gets the stage «Проект идёт», keeps its former kind only as the read-only `legacyKind` hint, and has no results; every organisation link gets the investor role. The project form drops the kind and gains the stage («Проект идёт» / «Скоро» / «Завершён», «Скоро» by default) with «Что происходит сейчас» required for «Скоро»; `GET/PUT /v1/admin/projects/:id/results` read and replace a project's ordered results (0–20, each with an output kind, a title, an optional description and an optional doctor-storefront link); `/v1/admin/project-output-kinds` lists the «Виды результатов» (Школа, Курс, Подкаст, Событие, Конгресс, Клуб) with result counts, adds, renames, retires (refused while a draft or published project's result holds the kind) and restores them. Publishing a project now reports every missing item together — title, description, at least one result, the stage note of «Скоро» and the curator — as `409 PUBLISH_REQUIREMENTS_NOT_MET` field errors. The public project summary no longer carries `kind`.

  The admin gains the «Результаты» tab on a project (ordered rows, move up/down, saved as one set), the «Виды результатов» section, a «Стадия» column with «Не на сайте: нет результатов» in the project list, and a refused «Опубликовать» that lists each missing item with a control opening the tab that fixes it.

  Deploy window: between migration 0055 and the new api container, the still-running old api reads the renamed `projects.kind` column, so admin project reads and the public project relationship routes fail until the new api is up; the hot public event and Academy paths select explicit project columns and are unaffected.

- [#4642](https://github.com/doctor-school/ds-platform/pull/4642) [`71828f2`](https://github.com/doctor-school/ds-platform/commit/71828f201f4c381ffd8ab4f461d8bb532efd389d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.20 ([#4604](https://github.com/doctor-school/ds-platform/issues/4604)): the old-platform migration's provenance tables — `migration_crosswalk` (one row per source record, unique by source system, entity and id), `merge_log` (reversible merges of two person or expert rows, made by a migration run or a reviewer) and `value_crosswalk` (old reference-field strings matched to the reference books, with a review status), migration 0089. Expand step of `old_platform_people`: the shipped old ids, source date and run times are copied into `migration_crosswalk`, one row per old record of a person, each with its own last change; the old columns stay, unread and unwritten, until a following release drops them. Breaking: the consent source values are renamed in place to the evidence kinds — `form-registrant` → `form-checkbox`, `bulk-2023` → `no-evidence` — in the `old_platform_consent_source` enum.

- [#4967](https://github.com/doctor-school/ds-platform/pull/4967) [`a131d18`](https://github.com/doctor-school/ds-platform/commit/a131d18bd386f04e261cf7ae65f748578ce1ffe1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 / 020 EARS-17 ([#4609](https://github.com/doctor-school/ds-platform/issues/4609)): the code no longer knows the free-text partner of an event; an event's partners are its organisation links. Migration 0105 changes nothing in the database: the `events.partner_ref` column stays, unread, until its own later migration, so the previous release keeps running.

  **Breaking:**

  - `@ds/db`: `events.partnerRef` is removed from the table definition.
  - `@ds/schemas`: `partnerRef` is removed from `CreateEventRequestSchema`, `UpdateEventRequestSchema` and `EventAdminDetailSchema`. A request that still carries the key is accepted and the key is ignored.
  - `@ds/api`: the admin event reads no longer return `partnerRef`.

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

### Minor Changes

- [#5238](https://github.com/doctor-school/ds-platform/pull/5238) [`2ad264f`](https://github.com/doctor-school/ds-platform/commit/2ad264f22822bfdb635080c7c207186165a42cb1) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 006 EARS-21, 007 EARS-34 ([#5231](https://github.com/doctor-school/ds-platform/issues/5231)): `POST /v1/integrations/kinescope/drm-auth` decides from the request alone only for `type: vod`. Every other `type`, or none, also needs an event in `live` whose stream is that Kinescope event; the state is held for at most 5 seconds from the start of its read, and a failed or slow read answers 403. New optional settings: `KINESCOPE_LIVE_PROJECT_ID` (unset: no live call, every question about a broadcast is refused), `KINESCOPE_LIVE_DRM_TOKEN_TTL_SEC`, `KINESCOPE_LIVE_STATE_HOLD_MS`. At boot the DRM callback also goes to the live project. The Kinescope client gains the calls of a live event, not used by any route yet. A migration adds an index on `stream_config.embed_ref`.

- [#4444](https://github.com/doctor-school/ds-platform/pull/4444) [`edcf6f2`](https://github.com/doctor-school/ds-platform/commit/edcf6f2b661479fdf6678d423a0dd72af8f54d10) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-17 ([#4427](https://github.com/doctor-school/ds-platform/issues/4427)): a `platform` event in `draft` or `published` can be cancelled through `POST /v1/admin/events/:id/cancel` (`If-Match` + `Idempotency-Key`, body `{ reason: moved | partner | speaker | other, publicText? }`, the text trimmed, at most 1000 characters, a blank one stored as none). The event moves to the new terminal lifecycle state `cancelled`; the left state, the category and the text are stored on the event (migration 0084: enum value `cancelled`, enum `event_cancellation_reason`, columns `cancelled_from`, `cancellation_reason`, `cancellation_public_text`, `replacement_event_id`, with CHECKs tying them to the state) and one `event.cancelled` ledger row carries the left state and the category. Any other state and every `legacy` event are refused 409 `INVALID_TRANSITION`; a cancelled event takes no further command, and the generic transition route no longer accepts `cancelled` as a target. `EventAdminDetail` gains `cancellation`, and `validTransitions` lists `cancelled` on a draft or published `platform` event.

- [#4836](https://github.com/doctor-school/ds-platform/pull/4836) [`e782e24`](https://github.com/doctor-school/ds-platform/commit/e782e24b5ed9144c2c8139b35fccd42c04703339) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-13/14 ([#1295](https://github.com/doctor-school/ds-platform/issues/1295), [#1296](https://github.com/doctor-school/ds-platform/issues/1296), [#1977](https://github.com/doctor-school/ds-platform/issues/1977)): an expert is withdrawn and restored through the lifecycle-impact preview. New `GET /v1/admin/experts/:id/lifecycle-impact` and `POST /v1/admin/experts/:id/retire|restore` (If-Match + `Lifecycle-Impact-Token`; a moved world answers 412 `LIFECYCLE_IMPACT_STALE`). The sole curator of a published project is refused with 409 `PUBLISHED_PROJECT_REQUIRES_CURATOR` naming the projects; a content-removed expert is never restored. The preview gets the row kinds `material` and `lesson` and lists a project only when it has a public page. A new project link and a curator handover on a draft project refuse a retired expert. In a lesson's interactive series an expert who is not published, a restored draft included, reads without name and photo; a series write and a lesson publish claim the experts they name. In the admin, the expert «Публикация» tab offers «Снять с публикации» / «Вернуть». The shared confirmation dialog now asserts the version its preview was read at, so a record edited in another tab no longer refuses every later confirm. A preview the api refuses (a 4xx) is never retried: the dialog closes with that refusal and the page re-reads the record, so the status and the offered action are the server's, while an unsaved edit stays. The expert preview lists event links last.

- [#4315](https://github.com/doctor-school/ds-platform/pull/4315) [`a2c54eb`](https://github.com/doctor-school/ds-platform/commit/a2c54eba0a7581171811371aa90f5d9967962db4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-31: an expert's link to an event carries a required programme role `speaker | moderator` («Докладчик» / «Модератор»); the link's `role` becomes an optional caption, and the public speaker item carries it or `null`. The forward migration gives every existing link `speaker` and keeps every caption.

  Admin: the «Привязать эксперта к мероприятию» dialog and its edit choose «Роль» from «Докладчик» / «Модератор» (no free text, nothing preselected), and the old role box becomes the optional «Подпись спикера», shown above the name; each link card shows both.

- [#4313](https://github.com/doctor-school/ds-platform/pull/4313) [`4349d38`](https://github.com/doctor-school/ds-platform/commit/4349d38b8190ef7f5807fc2c90779570549a1886) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-1 / EARS-2 / EARS-27 / EARS-28 ([#4282](https://github.com/doctor-school/ds-platform/issues/4282)): a module's club and the module reward. `PATCH /v1/admin/learning/modules/{id}` takes `clubEventId` (a live 020 event, `null` turns the club off; an unknown or removed event is refused naming the field) and the admin module read carries `clubEventId` with the event's title and start. The 024 rule setting `module.reward` (`points` | `document` | `both`, platform default `points`) is set at the course and the module layers through the existing rules endpoints; on a published course its change takes `learning_rules_editor`. Migration 0079 adds `learning_modules.club_event_id` and the platform seed value. In the admin the course editor picks, shows (title and Moscow start), changes and clears each module's club through the events picker, and the rules editor offers «Награда за модуль» as a choice («Баллы», «Документ», «Баллы и документ») at the course and module scopes.

- [#4837](https://github.com/doctor-school/ds-platform/pull/4837) [`e671d42`](https://github.com/doctor-school/ds-platform/commit/e671d42a3993cf4903b5e430a274a9b3c63c0661) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-2 / EARS-4 / EARS-10 / EARS-13 / EARS-16 / EARS-28 / EARS-31 ([#4013](https://github.com/doctor-school/ds-platform/issues/4013)): two step types of a lesson — `microlearning` (1…30 cards, each with an optional illustration) and `clinical-case` (1…20 stages, each with an optional question).

  Server. `POST` / `PATCH /v1/admin/learning/steps` take the two payloads; the ids of cards, stages and options are the server's. `PUT` / `DELETE /v1/admin/learning/steps/{id}/cards/{cardId}/image` store and release a card's illustration: an upload is refused before its body is read when the step cannot take it, and names the file as the refused field. The doctor's facts gain `card-viewed`, `case-answered` (the first answer stands) and `case-end` (refused while a question has no answer). Every step read carries `reader`, an opaque value of the person it was made for; a fact may send it back as the optional `reader` and is refused with `409 LEARNING_READER_CHANGED` when another person has signed in since. Publishing a lesson again keeps what a doctor had finished when a card or a question was added. The golden seed holds the course `golden-course-content-steps`.

  The doctor reads a card at a time, and walks a case a stage at a time and past a question only once the answer is stored. At the first report refused because another person has signed in or the session ended, the step of any type stops and reports nothing more, a playing Kinescope or Rutube video is paused, and one alert says which of the two happened and offers a reload; nothing is read for the new person before it, and the progress of the previous person is never counted for another. For that pause `RecordingPlayer` gains `controlRef` with `pause()` and `@ds/room` `providerPauseCommand`.

  Staff compose the two types on the admin lesson screen: they order cards and stages and upload an illustration. A refused save keeps what was typed, and a save over another window's change warns first.

- [#4884](https://github.com/doctor-school/ds-platform/pull/4884) [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-56/57/58/61/62 ([#4839](https://github.com/doctor-school/ds-platform/issues/4839)): a lesson can refer to existing events of any kind and format. Staff add, reorder and remove them through `POST /v1/admin/learning/lessons/:id/events`, `PUT …/lessons/:id/event-order` and `DELETE …/lesson-events/:id`, under the lesson's version, on a draft and on a published lesson alike; every refusal is a field error that names its reason, and `participation: "required"` is refused until [#4880](https://github.com/doctor-school/ds-platform/issues/4880). The admin lesson read lists the events with the reason doctors do not see one. The course path and the lesson read carry `events` beside `steps`, each with the card of the doctor events feed; steps, counts, durations and statuses are unchanged. Migration 0100 adds the table `learning_lesson_events` and the enum `learning_event_participation`.

- [#4949](https://github.com/doctor-school/ds-platform/pull/4949) [`a7f0966`](https://github.com/doctor-school/ds-platform/commit/a7f0966240c116ef078743fc831a8574d5395359) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-62…EARS-65 ([#4880](https://github.com/doctor-school/ds-platform/issues/4880)): an event of a lesson can be required, and a course that has required events is done only when the doctor took part in each, in its replacement or in its substitute; lessons, steps and their unlocks do not depend on it. On the course path a required event stands on the line itself with «Участие обязательно», «Вы участвовали» or «Участие не отмечено»; the step screen says the same above the event's card, and when only required events are left the course says so. In the admin the lesson's event section sets the participation, names a substitute, marks a doctor by hand and shows which events need action. In the API staff set the participation and a substitute with `PATCH /v1/admin/learning/lesson-events/:id` (or on add), see how many doctors a change affects with `POST …/lessons/:id/events/preview` and choose whether earned completions stay, and record participation by the account's email with `POST …/lesson-events/:id/marks`. On a course that was ever published a change of requirements needs `learning_rules_editor`. The admin lesson read names the required events that need action and why. The course path and the lesson read carry `attendance`, `awaitingReplacement` and `hasSubstitute` on a required event, and the path carries `requiredEventsLeft` when only required events are left. A course completed earlier stays completed unless the staff member chose otherwise, also when the doctor finishes it while the change is being saved. A required event counts from the first publish of its lesson on, also while the lesson is unpublished for an edit: unpublishing and publishing it again completes no course for a doctor who did not take part, and while it is unpublished its requirements cannot be changed. The admin lesson read carries `requirementsInForce`. A change, a publish, an attendance mark or the end of an event that waits too long for another change answers `503 RESOURCE_BUSY` instead of a 500, and the admin says to repeat it. Migration `0102_4880_required_events` adds `learning_lesson_events.substitute_for_id`, `learning_lessons.first_published_at` (filled for the lessons published now), the subject of a rule change and an index on the replacement marks of `audit_ledger`.

- [#4581](https://github.com/doctor-school/ds-platform/pull/4581) [`752ae8f`](https://github.com/doctor-school/ds-platform/commit/752ae8f6292c7b92962be27872389b63a3e96f14) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-44…53 ([#4574](https://github.com/doctor-school/ds-platform/issues/4574)): lesson video on Kinescope. Staff upload a lesson video right on the lesson composition screen and in every series part: the browser sends the file in 16 MiB parts straight into the private DS bucket with its own uploaded share, the API completes the upload and hands the master to Kinescope, and the field shows `sending`, `processing`, `done` or `error` with its reason, with «Отправить заново» for a stored master; the source becomes `kinescope` only when Kinescope reports the video done, the earlier source playing until then, and a lesson whose video is not done is refused publish. Hand-typed provider pickers no longer offer `kinescope`. The API gains the Kinescope typed client, the handoff with its deterministic duplicate rule, the Basic-auth webhook, the reconciliation sweep, the `drmAuthToken` of the doctor's step read and the `drm-auth` callback (200/403, fail-closed). On the doctor storefront a `kinescope` video step or series part plays in the Kinescope IFrame API player with that token, its `TimeUpdate` and `DurationChange` feeding the step's watched share; a player error or stall shows the player failure state and a retry re-creates the player.

- [#4785](https://github.com/doctor-school/ds-platform/pull/4785) [`0d6c948`](https://github.com/doctor-school/ds-platform/commit/0d6c9483e85cac3b3f9870a5e02344bbd9c0d67b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-2 / EARS-16 / EARS-23 / EARS-28 ([#4013](https://github.com/doctor-school/ds-platform/issues/4013)): the partner of a download step, the lesson rating and the feedback on a partner's step, on the server. `POST` / `PATCH /v1/admin/learning/steps` take `partnerOrganisationId` (a live 032 organisation) on a `download` step and refuse it on any other type; the doctor step read carries `partner` (`{ name }`, the name `null` while the registry does not show it) and `lessonRating`, and its test body `everPassed` (the doctor has passed this test at any time; a submitted attempt now keeps whether it passed under the pass mark of its moment). `PUT /v1/me/learning/lessons/{lessonId}/rating` keeps one rating of one to five stars per doctor and lesson; `POST /v1/me/learning/steps/{stepId}/feedback` stores each feedback on a partner's step under its `Idempotency-Key` (a retry stores nothing new), answers `422 LEARNING_FEEDBACK_NOT_TAKEN` on any other step and `429 LEARNING_FEEDBACK_LIMIT_REACHED` past ten feedbacks of a doctor on a step within 24 hours. Staff read a lesson's feedback at `GET /v1/admin/learning/lessons/{id}/feedback`, newest first, without the doctor. `@ds/learning/client` gains `rateLesson` and `sendFeedback` and now reads a refusal's `errorCode`, so a test that cannot be started yet says so instead of showing the general failure. The golden seed holds partner downloads, ratings and feedback at volume.

  The admin lesson screen picks the partner of a download step (the course page's picker, now one shared field that names a saved partner outside its first page) and shows a refused organisation on that field; below the steps it lists the lesson's feedback a page at a time, without the doctor.

  The doctor's step screen marks a partner's material in its header («Партнёрский материал · <partner>», without the name while the registry does not show it) and asks «Как вам урок?» under a passed exit test, on the result and on a later visit, a later failed attempt included: one to five stars, the last pick wins even when made while an earlier one is being saved, a failed send restores the stored rating and says so. `@ds/design-system` gains the `StarRating` primitive (bespoke from the canvas: the `Button` variants carry an offset cast and 16 px icons), and `FEED_CARD_COPY.partner` takes a partner without a name.

  Under a partner's material the doctor opens «Оставить отзыв о материале» in place: the form says that Doctor.School staff read the feedback and the partner gets only an anonymised summary, refuses a blank text and names the 2000-character limit once it is passed, keeps the text when a send fails or the daily limit is reached, and gives way to the thanks when it is stored. A step without a partner offers none of it.

  The problem filter the 012, 024, 025, 033 and materials routes share no longer writes a failed query's parameters to the API log: it logs the error class, the SQLSTATE, the constraint, table and column names and the stack frames. The HTTP answers are unchanged.

- [#4346](https://github.com/doctor-school/ds-platform/pull/4346) [`bc3cb0b`](https://github.com/doctor-school/ds-platform/commit/bc3cb0b8135a5e03dc50e4831dea24b31ef73c52) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-32 / EARS-33 / EARS-4 / EARS-19 ([#4272](https://github.com/doctor-school/ds-platform/issues/4272)): test question formats. A test question takes a `format` — `choice` (the default), `multi`, `statement`, `order`, `match` or `image-choice` — each validated by its own bounds, with an optional `context` and the per-question explanation. `PUT /v1/admin/learning/questions/{id}/media` uploads an image-choice question's image with its alt text, and publishing refuses an image-choice question without both. An attempt serves opaque per-attempt ids (order items and match rights shuffled, never the correct order) recorded in `learning_attempts.presented`; a submit resolves every id through it, grades per format and refuses a malformed answer with `422 LEARNING_ANSWER_INVALID` before storing anything. The result lists, per question, the doctor's answer, the correct answer and the explanation. An attempt started before this release is graded the old way. Migration 0080 adds the question columns, `learning_question_items`, `learning_question_pairs` and `learning_attempts.presented`.

- [#5084](https://github.com/doctor-school/ds-platform/pull/5084) [`4b547e2`](https://github.com/doctor-school/ds-platform/commit/4b547e23a92079bd4881378b480efdf91a70844f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-20 ([#4014](https://github.com/doctor-school/ds-platform/issues/4014)): the test-out of a lesson. A doctor who knows the material passes a later lesson by its own test: where only the order holds the lesson, the course path of the doctor storefront offers «Перейти сюда — сдать тест по пропущенному», and «Начать досрочную сдачу» opens the test on its own screen `/courses/{courseSlug}/test-outs/{lessonId}`. A pass credits the lesson and every skipped step before it, and the path goes on from the next lesson; a fail changes nothing on the path and names when the next attempt opens. A guest gets the registration gate with this address as the return target.

  Staff keep the test on the lesson's composition screen; it is no step and changes no step count, duration or completion rule. It is offered only where the rules allow it (`testOut.allowed`), with the pause of `testOut.pauseMin` after a fail. In the API: `PUT` / `DELETE /v1/admin/learning/lessons/{id}/test-out` under the lesson's version, `GET /v1/me/learning/test-outs/{lessonId}`, `POST …/attempts` and `POST …/attempts/{attemptId}/submit`; the path marks such a lesson `test-out-reachable` and carries `testOut` and `testedOut`. Migration `0115_4014_test_out_tests` lets a test belong to a lesson instead of a step.

- [#4585](https://github.com/doctor-school/ds-platform/pull/4585) [`5c15532`](https://github.com/doctor-school/ds-platform/commit/5c15532f4a520f3925465722d4852f9e30b28761) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 030 EARS-12 / EARS-22 ([#4564](https://github.com/doctor-school/ds-platform/issues/4564)): projects gain the mark «Показывать на главной» (`projects.show_on_home boolean not null default true`, migration 0086 — every existing project and every new one starts marked). The admin project form sets and clears it under the project's `If-Match` version; `GET /v1/public/projects?onHome=true` returns only the marked public projects in catalog order and item shape (any other `onHome` value `400`); no public item carries the mark. The Academy home's «Что мы делаем» block now reads that selection, while the hero's projects count keeps reading the full catalog.

- [#4576](https://github.com/doctor-school/ds-platform/pull/4576) [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 030 EARS-21 ([#3507](https://github.com/doctor-school/ds-platform/issues/3507)): projects gain the optional free-text field «Кого ищет проект» (`projects.sought_expert`, migration 0085; trimmed, 1–120 characters, empty ⇒ `null`). The admin project form edits it, the admin project contract validates it, and `GET /v1/public/projects/{idOrSlug}` carries it as nullable `soughtExpert`.

- [#5021](https://github.com/doctor-school/ds-platform/pull/5021) [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-33 ([#5006](https://github.com/doctor-school/ds-platform/issues/5006)): the organisation form of the admin has a third checkbox, «Скрыть из каталога партнёров», off by default. It is `catalogueHidden` in the create, update and detail contracts and `organisations.catalogue_hidden` in the database (additive migration `0109_5006_catalogue_hidden`, every existing organisation stays not hidden). The names of a hidden organisation on projects and events, and the partner count, do not change.

- [#4235](https://github.com/doctor-school/ds-platform/pull/4235) [`2afbe91`](https://github.com/doctor-school/ds-platform/commit/2afbe9163a349ed897b2ff7071de6801f8528ad3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 queue core: the shared application queue — `POST /v1/me/applications/author` with consent, idempotency and bot protection; the daily expiry and erasure purge; the account-erasure step; the queue's PD columns masked in the audit ledger.

- [#4247](https://github.com/doctor-school/ds-platform/pull/4247) [`a4ef875`](https://github.com/doctor-school/ds-platform/commit/a4ef875edfa5c30a77b4a4a65b47dbb1242212d4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 partnership kind: `POST /v1/public/applications/partnership` (guest, bot-protected, idempotent) stores the Academy home's partnership requests in the application queue; `applications:import-partnership` imports the interim form's stored records once, marked `imported` so no team notice goes out for them.

- [#4317](https://github.com/doctor-school/ds-platform/pull/4317) [`1007607`](https://github.com/doctor-school/ds-platform/commit/100760758ea20b96c818a680730ad278372839bb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 034 investor kind: `POST /v1/public/applications/investor` (guest, bot-protected, idempotent) stores the Academy «Инвесторам» requests in the application queue with the consent `investor-request-personal-data` on the row, and sends the 033 team notice and «Заявка получена» receipt to the work email.

- [#4393](https://github.com/doctor-school/ds-platform/pull/4393) [`26f95cc`](https://github.com/doctor-school/ds-platform/commit/26f95cc01a04d6238df0959e17077d4e744226a6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 043 EARS-5 ([#4362](https://github.com/doctor-school/ds-platform/issues/4362)): new table `old_platform_people`, one row per account of a person of the old platform, written in the transaction that creates the account through `PasswordlessAccounts.createPasswordlessAccount`; no consent row is written. `PasswordlessAccountInput` names become optional: without both, the IdP gets the no-name placeholder profile `register` uses; 044 is unchanged.

- [#4410](https://github.com/doctor-school/ds-platform/pull/4410) [`ffdbb02`](https://github.com/doctor-school/ds-platform/commit/ffdbb020e3969063c096361508089902f5e5bea1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 043 EARS-7 ([#4364](https://github.com/doctor-school/ds-platform/issues/4364)): `old_platform_people` gains `consent_source` (enum `old_platform_consent_source`, NOT NULL) and `old_registered_at` (migration 0083). A person whose every parsed Bubble `Creation Date` falls on 2023-08-13/14 Europe/Moscow (at least one present) came with no consent evidence; everyone else registered through the form with the consent checkbox, `WebUser`-only people included. `old_registered_at` is the earliest creation date over the person's old records. A later run never changes a recorded source and fills the date only while empty; no consent row is written.

- [#4228](https://github.com/doctor-school/ds-platform/pull/4228) [`337781d`](https://github.com/doctor-school/ds-platform/commit/337781deec3fa39a22bf0c7e56fbc273b65e3378) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 slice 3 (EARS-38…45, 47, 51): the VK connector — the Callback route, wall post and VK Видео mapping with dedup, the hourly wall reconcile with «Удалён в VK», the VK source check with the month's call count, and VK addresses on «Источники».

- [#5062](https://github.com/doctor-school/ds-platform/pull/5062) [`94e86cd`](https://github.com/doctor-school/ds-platform/commit/94e86cd43a44d16a9941d5eb8ce084d2462873ca) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 052 EARS-1 to EARS-4, EARS-12 and EARS-13 ([#5025](https://github.com/doctor-school/ds-platform/issues/5025)): polls of a live event, prepared and run by staff. Migration 0112 adds `event_polls`, `event_poll_options`, `event_poll_votes` and `event_poll_vote_options`. New `/v1/admin/events/{id}/polls` endpoints for a platform admin and a broadcast director create, change, delete, open and close a poll; one poll is open at a time, and it closes by hand, at its deadline or with the broadcast. Copying an event copies its polls as drafts. The event card in the admin gains the «Опросы» tab with the drafts, the time left and the results, read again every 3 seconds while a poll is open. Polls are off until `ROOM_POLLS_ENABLED=true`: the tab is then absent and no poll can be opened.

- [#2719](https://github.com/doctor-school/ds-platform/pull/2719) [`8350915`](https://github.com/doctor-school/ds-platform/commit/835091584a7a9f2e44a3e5dbbc70bd27e7b17495) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 046 programme committee ([#2437](https://github.com/doctor-school/ds-platform/issues/2437)): the `congress-program-committee` role (TOTP, bound to one or more events by migration 0047), the event-scoped submission registry, card and status change with the committee letters and the three-working-day revision deadline, and the platform administrator's deadline extension (ADR-0001 A3).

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

- [#5248](https://github.com/doctor-school/ds-platform/pull/5248) [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 007 EARS-26, EARS-28, 004 EARS-12, 044 EARS-34 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547)): `events` stores `settlement_id`, `venue_city` and `venue_time_zone` (one additive migration, no back-fill). `CreateEvent`, `UpdateEvent` and `CopyEvent` take `startsAtLocal` for an in-person event, read by the clock of its city, and `startsAtMsk` (`startsAt` for a copy) for the other formats. A new in-person event needs a city. New read `GET /v1/admin/events/time-zones`, each zone with Russian search words; the settlement search answers the zones of each region. The day, the month and the order of the public reads, the admin list and the attendance days follow the time shown. The reschedule, cancellation and congress letters print the start with its zone label, and the reschedule letter names both cities when the city changed; the letter goes out only when the moment changes.

- [#5137](https://github.com/doctor-school/ds-platform/pull/5137) [`8b3abd4`](https://github.com/doctor-school/ds-platform/commit/8b3abd4e224326a56958b0e8fb3a49f8465b1f3d) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#2612](https://github.com/doctor-school/ds-platform/issues/2612) (ADR-0016 design §2.17): an event of the audience `doctors` names its specialties by an ordered link to the closed Минздрав book, one of them primary, instead of typed text. Migration 0119 adds `event_specialties` and carries the texts of the events for doctors: by name or code, `Orthobiology` as «Травматология и ортопедия»; a text with no match stays in `events.specialties` and is reported by a WARNING with the event id. The doctor's feed, month grid and counts, «Идёт сейчас», the specialty feed and the split of the sign-ups take an event by this link or by its directions, so nothing visible before disappears. An event of the audience `experts` keeps its text labels, now «Для кого» in the form.

  `specialtyLinks` is new in `CreateEventRequestSchema`, `UpdateEventRequestSchema`, `LegacyBroadcastCreateBodySchema` and `EventAdminDetailSchema`. `specialties` of the public reads keeps its shape.

  **Breaking (`@ds/api`):** the admin event writes refuse a non-empty `specialties` on an event for `doctors` with a 400 on that field.

- [#2921](https://github.com/doctor-school/ds-platform/pull/2921) [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff access (047 EARS-1…EARS-6, EARS-8, EARS-9 grant half): `GET /v1/admin/staff-access` lists every holder of a grantable staff role, one row per person, role and event, reading every page of the IdP grant search; `POST /v1/admin/staff-access/grants` (`platform_admin`, live revalidation, `stepUp`) finds or creates the account, adds the role to its existing IdP grant, writes the event binding and the `auth.role.granted` row, and returns a one-time temporary password for a new account or one without a password; an existing account whose email was never verified is refused with `409 STAFF_GRANT_EMAIL_UNVERIFIED` and nothing changed. An email that more than one IdP account holds is refused with `409 STAFF_GRANT_EMAIL_AMBIGUOUS` and nothing changed. Grants for one email are serialized under a per-email advisory lock. A stale second factor answers `STEP_UP_REQUIRED` with `stepUpUrl: "/mfa/challenge?mode=reverify"`; `POST /v1/admin/auth/mfa/reverify` refreshes the session's second factor in place and appends `auth.step_up.*` rows. `@ds/schemas` exports the staff-access and reverify contracts; `@ds/db` adds the event-grant list and insert helpers.

- [#2953](https://github.com/doctor-school/ds-platform/pull/2953) [`8735745`](https://github.com/doctor-school/ds-platform/commit/8735745144c3cee0815777dd4f72cce6d331e3e0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff access revocation (047 EARS-7…EARS-9): `POST /v1/admin/staff-access/revocations` (`platform_admin`, live revalidation, `stepUp`) takes `{userId, role, eventId?}`, ends every admin session and pending admin sign-in of the person, removes the role at the IdP (and the IdP grant itself when it was the grant's last role), deletes the event binding and appends the `auth.role.revoked` row; it answers `204`. Refusals: `403 REVOKE_SELF_PLATFORM_ADMIN` (the caller's own platform-administrator role), `409 REVOKE_ALREADY_COMPLETE` (a role the person does not hold — nothing changed), `401 STEP_UP_REQUIRED`, `400`, and `503` when the IdP fails after the sessions were already ended. `@ds/db` adds the event-binding delete helper; the SDK is regenerated.

- [#3426](https://github.com/doctor-school/ds-platform/pull/3426) [`0614f2c`](https://github.com/doctor-school/ds-platform/commit/0614f2c6ac5c52fe7b7b107505c0fdcf2cd29d1b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The live participant count is hidden from viewers by default (006 EARS-19, 007 EARS-13, 020 EARS-24, 019 EARS-30, [#2911](https://github.com/doctor-school/ds-platform/issues/2911)). Migration `0052` adds `events.show_presence_count boolean not null default false` (every existing event now hides the count from viewers). `CreateEvent` accepts `showPresenceCount` (default `false`), `UpdateEvent` sets it only when the key is present, and `EventAdminDetail` returns its state. While it is off, a caller whose session claims carry no staff role receives `presenceCount: null` from the `RoomConfig` read, every heartbeat ack, the room-entry participation CTA and each «Идёт сейчас» strip, and the realtime `presence-count` message rides the new staff-only `room:staff:<id>` channel that only a staff caller's connection token lists (`RoomChatCredential.staffChannel`, `null` for a viewer); while it is on, it rides the shared `room:event:<id>` channel as before. Staff always receive the count. Turning the setting on or off on a live event re-publishes the count to the new audience at once. Presence capture and minutes are unchanged. Breaking: `RoomConfig.presenceCount`, `PresenceHeartbeatAck.presenceCount` and `EventLiveStrip.presenceCount` are now `number | null`, and `RoomChatCredential` gains the required `staffChannel: string | null`.

- [#2922](https://github.com/doctor-school/ds-platform/pull/2922) [`6040122`](https://github.com/doctor-school/ds-platform/commit/6040122fdbe6d98643612e1a3ad851b0861257a0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - An event can hide its registrant count (007 EARS-12, 019 EARS-19, [#2913](https://github.com/doctor-school/ds-platform/issues/2913)). Migration `0048` adds `events.hide_sign_up_count boolean not null default false` (every existing event keeps showing its count). `CreateEvent` accepts `hideSignUpCount` (default `false`), `UpdateEvent` sets it only when the key is present, and `EventAdminDetail` returns its state — no admin read carries the count itself. While it is on, every public card read serves `signUpCount: null` and does not count the event at all: the Academy listing (`UpcomingBroadcastCardSchema`, upcoming and past, and the bare `/v1/public/events` read) and the doctor feed that the 018 nearest-events block also reads (`DoctorEventCardSchema`). Breaking: both `signUpCount` fields are now `number | null`; the `events-storefront` card model follows, and a `null` count hands the shared card no count line and no label.

- [#3200](https://github.com/doctor-school/ds-platform/pull/3200) [`0212f80`](https://github.com/doctor-school/ds-platform/commit/0212f80678da2fb087688192404cf0c5447f1521) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The sign-in host's API (003 EARS-5/24/44/60/64/66–71, ADR-0015 §4, [#3170](https://github.com/doctor-school/ds-platform/issues/3170)):
  `/v1/sign-in-host/*` reads a Zitadel auth request, picks the storefront by
  `client_id`, runs the storefront's own sign-in, code, registration and reset
  steps under the same guards, and keeps one shared browser session per browser
  (`sign_in_host_records`, sealed at rest, 30-day lifetime, 7-day idle). Revoking
  every session of a person (reset, first verification) now also ends their
  sign-in-host records. Disabled (404) until the whole configuration block is set.

- [#3482](https://github.com/doctor-school/ds-platform/pull/3482) [`ee5f0d5`](https://github.com/doctor-school/ds-platform/commit/ee5f0d5cc4b86a1e6dc45722ff88cc03cf690dd5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The colleagues' sign-up count is hidden by default on every event (007 EARS-12, 019 EARS-19, [#3479](https://github.com/doctor-school/ds-platform/issues/3479)). Migration `0053` sets `events.hide_sign_up_count` to `default true` and back-fills `true` on every existing event, so every public read (doctor feed and month read, 018 nearest-events block, Academy listing, 020 event page) serves `signUpCount: null` / `signUps: null` until an operator turns «Скрыть число записавшихся» off for that event. `CreateEventRequest.hideSignUpCount` now defaults to `true` when omitted; `UpdateEvent` is unchanged. `@ds/admin`: the event create form starts «Скрыть число записавшихся» ticked; the edit form keeps showing the event's own state.

- [#3543](https://github.com/doctor-school/ds-platform/pull/3543) [`fb38777`](https://github.com/doctor-school/ds-platform/commit/fb387779501473a8c19f1aaf19272b4b4bc3962e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Organisation registry (032, [#3492](https://github.com/doctor-school/ds-platform/issues/3492)): migration 0054 renames the partner registry to `organisations` / `project_organisations` with every id, slug, state and link kept, adds the organisation-role reference book (Инвестор, Клиническая площадка, Образовательный лицензиат) and gives every absorbed partner the investor role. The admin API moves to `/v1/admin/organisations` and gains a description, two public display rules and a role set; `/v1/admin/organisation-roles` lists, adds and renames roles. In the admin, «Партнёры» become «Организации» — a list with roles, status and update date, and a full-page form with a description, the roles as checkboxes and the two display rules — and the new «Роли организаций» section lists the roles with their holder counts, adds and renames them.

- [#3583](https://github.com/doctor-school/ds-platform/pull/3583) [`d67683f`](https://github.com/doctor-school/ds-platform/commit/d67683f69b9df535d13e9735e2931c1647d18e7f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 materials feed ([#3512](https://github.com/doctor-school/ds-platform/issues/3512)): the `materials` and `feed_entries` tables (migration `0056_materials_feed`, 010 audit triggers, `first_published_at` and the slug pinned once published), the material authoring contract (`CreateMaterialRequestSchema`, `UpdateMaterialRequestSchema`, `AdminMaterialListQuerySchema`, `MaterialAdminDetailSchema`, `MaterialAdminListSchema`, `materialPublishMissing`) and the «Материалы» admin API — `GET/POST /v1/admin/materials`, `GET/PATCH /v1/admin/materials/{id}`, `POST /v1/admin/materials/{id}/publish` and `/unpublish` — where a publish, an edit of a published material and an unpublish write or remove the material's feed entry in the same transaction. The material cover is the 012 media slot `materials.cover_ref`: multipart `cover` part on create / edit (normalized WebP under a server-generated key), `mediaAction: "clear"` on edit, the released object handed to `media_cleanup_jobs` (`media_entity_kind` gains `material`, migration `0057_media_entity_kind_material`), and the slot registered with the 012 media-slot registry so neither media sweep deletes a live cover.

- [#3821](https://github.com/doctor-school/ds-platform/pull/3821) [`1d044ef`](https://github.com/doctor-school/ds-platform/commit/1d044eff367955f42e720b8daede06456f7edafe) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The 025 attention-points ledger core (EARS-1, 4, 22, 27, 31, [#3807](https://github.com/doctor-school/ds-platform/issues/3807)): tables `points_accounts`, `points_posting_keys`, `points_rule_versions` and the monthly-partitioned, append-only `points_postings` (migration 0058); `PointsLedgerService` in `apps/api/src/points/` — the one account-resolution API and the one fact write entry point (per-account serialisation, database-enforced dedupe by event id or dedupe key, no overdraw of available Pul, `points-account-closed` for a frozen account) — and the fact/outcome contracts in `@ds/schemas`.

- [#3885](https://github.com/doctor-school/ds-platform/pull/3885) [`83a6ac3`](https://github.com/doctor-school/ds-platform/commit/83a6ac363ff91b430a20dcff73b7032f74c22e80) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The attention-points spend slice (025 EARS-13, 14, 17, 18, 19, 21, 26, 35, 41, EARS-2 read side, [#3810](https://github.com/doctor-school/ds-platform/issues/3810)): migration 0061 adds the price list (`points_prices`, any item kind, mode open/advance/threshold, Pul price) and the `points_reserves` / `points_obligations` hold projections. The engine gains reserve / settle / release effects with per-obligation netting, the `concurrentOpen` reserve limit, real `item.*` predicates and a write-free `quote`. New endpoints: admin `PUT /v1/admin/points/prices/:itemRef` (refuses lesson / module / НМО-accredited items; advance refused like threshold until [#3811](https://github.com/doctor-school/ds-platform/issues/3811)) and doctor `GET /v1/me/points/gating/:itemRef` (a decision for every valid request: `open` / `reserve` / `short` / `blocked`). The 005 registration reports `registration.created` in its transaction (a refusal fails the sign-up closed with a 4xx naming the problem); the no-show sweep releases holds; attendance settles them. The public 044 congress intake stays out of the spend path: a priced event is refused with its generic refusal (044 EARS-41).

- [#4063](https://github.com/doctor-school/ds-platform/pull/4063) [`9843583`](https://github.com/doctor-school/ds-platform/commit/98435837f4af21a6a4bd8432e85fef8e2284fc00) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3993](https://github.com/doctor-school/ds-platform/issues/3993): 048 slice 2 source list — `feed_sources` with the slice-2 `feed_entries` columns and CHECKs (migration `0062_feed_sources`); the source contract normalizing `https://t.me/<имя>`, `t.me/<имя>`, `@<имя>`, `<имя>` to the lowercase username; `GET/POST /v1/admin/feed-sources`, `PATCH /v1/admin/feed-sources/{id}` (with the `href` rewrite) and `POST …/{id}/disable|enable` (with the entry marks in one transaction); the public feed excludes hidden and switched-off entries. Admin: «Материалы» → «Источники» — the source list with «Добавить источник», «Изменить адрес», «Выключить» (with a confirmation) / «Включить», the address refused at its field.

- [#4080](https://github.com/doctor-school/ds-platform/pull/4080) [`e04a39b`](https://github.com/doctor-school/ds-platform/commit/e04a39bcc5a6c3b0570cceec7cbbd465060fe995) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3994](https://github.com/doctor-school/ds-platform/issues/3994): 048 Telegram connector — the `post` feed entry kind and the `feed_entry_messages` dedup table (migration `0063_telegram_connector`); `TELEGRAM_BOT_TOKEN` (optional — unset, the connector is off and nothing is called); the Bot API client of ADR-0011 channel [#10](https://github.com/doctor-school/ds-platform/issues/10); a long poll of `getUpdates` ([#4165](https://github.com/doctor-school/ds-platform/issues/4165) — the RF hosting network cannot receive a webhook) that runs in one API instance at a time under a Postgres advisory lock, deletes any webhook the bot had, retries a lost call with a backoff capped at 60 s, and advances its offset (`telegram_update_cursor`, migration `0066_telegram_update_cursor`) only past a processed or dropped update, turning channel posts, albums and edits into one feed entry each.

  The preview of a photo or video post is copied into object storage (retried every 10 minutes with backoff for at least 24 h; migration `0064_telegram_preview_cleanup` adds the `feed_entry` media cleanup kind); the source check of EARS-31 runs hourly and at once on add / address edit / switch-on, binding the channel id, and reports «Telegram не может доставить новые посты» when the poller has answered no `getUpdates` within the hour.

- [#4052](https://github.com/doctor-school/ds-platform/pull/4052) [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4011](https://github.com/doctor-school/ds-platform/issues/4011): the first course path (024) — backend. New package `@ds/learning` (pure model: catalogs, layered rules with the platform seed and three presets, the evaluator and the rule-sentence builder; `./server`: admin and doctor services). Migration `0065_learning_path` adds the school → course → module → lesson → step structure, rule layers and presets, append-only progress facts and test attempts. The API serves the public path and lesson reads, the doctor's step reads, progress facts and exit-test attempts, and the admin structure, publish gate, video source / download file, rules and presets; the first completed lesson records one 025 `lesson.completed` fact.

- [#4196](https://github.com/doctor-school/ds-platform/pull/4196) [`a130564`](https://github.com/doctor-school/ds-platform/commit/a1305649303530f120c97ab77f0589bce0b8ecad) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Rules of a once-published course take the new staff role «Редактор правил обучения» (`learning_rules_editor`, 024 EARS-30, [#4012](https://github.com/doctor-school/ds-platform/issues/4012)); a draft course's rules stay with its editors. A change on such a course is previewed (how many doctors' statuses would change), keeps earned progress by default or requires it again, and is recorded once with its recompute (EARS-31); the doctor's lesson and path node show the change's reason — «Условия урока изменились», what changed and what to do now — until the next completion (EARS-24). Unpublishing a course no longer frees its rules from the role: `learning_courses.first_published_at` is kept after an unpublish.

- [#4164](https://github.com/doctor-school/ds-platform/pull/4164) [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4017](https://github.com/doctor-school/ds-platform/issues/4017): the school and the course header data (023) — backend. Migration `0067_023_school_course_data` adds the school's description, «О школе» facts, «скоро» note, community link and mentoring / internship offers, and the course's description, academic hours, document, prerequisites, partner organisation and position in its school; the 024 admin creates accept them. New public read `GET /v1/learning/schools/{schoolSlug}` answers a published school with its courses in school order and, for a signed-in doctor, each course's state; the course path read carries the course data and the rules summary, and the lesson read the lesson's first step. The golden school is published with its data.

- [#4225](https://github.com/doctor-school/ds-platform/pull/4225) [`0387fbe`](https://github.com/doctor-school/ds-platform/commit/0387fbeb2e073e0eed2399531e046462ce0f6629) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-6/7: a school with no published course shows «Скоро» and «Школа готовится»; a doctor asks to hear when it opens («Вы в списке», «Не сообщать»), a guest through registration and back; each interested doctor gets one school-opened letter when its first course is published; the admin school read counts active interests.

- [#5124](https://github.com/doctor-school/ds-platform/pull/5124) [`0165568`](https://github.com/doctor-school/ds-platform/commit/01655687edcec8436f0bfe39907d9f592da49c7a) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 023 EARS-18 / EARS-19 / EARS-20 ([#4021](https://github.com/doctor-school/ds-platform/issues/4021)): graduate reviews. A doctor who has done a course of a school rates and reviews it in a form open on the school page, sees the review's state and may change it; staff publish or reject it in «Обучение → Отзывы выпускников», and may take a published one down; everyone reads the published reviews with the average, the author's specialty and city, never the name. New endpoints: `GET /v1/learning/schools/{slug}/reviews`, `GET /v1/me/learning/schools/{id}/reviews`, `PUT /v1/me/learning/courses/{id}/review`, `GET /v1/admin/learning/reviews`, `POST …/reviews/{id}/publish|reject`. New table `learning_reviews` (migration 0118).

  `@ds/design-system`: `StarRating` takes `invalid` and `describedBy`; `StarScore` shows a given rating; `Badge` has the `danger` variant; the body of `Alert` fills its width; `Textarea` over its limit reads invalid whatever the caller passes, and `countedText` names the text its budget counts.

- [#5180](https://github.com/doctor-school/ds-platform/pull/5180) [`d47dab4`](https://github.com/doctor-school/ds-platform/commit/d47dab4959aa16ccdb711e577707f24f933c7fe9) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 023 EARS-15 / EARS-16 / EARS-17 ([#4022](https://github.com/doctor-school/ds-platform/issues/4022)): the school page goes on beyond lessons. «Вебинары-разборы» shows the club events of the school's modules through the events feed block, whatever the doctor's specialty; a school without clubs shows no event of the general feed. «Наставничество и стажировка» shows the school's offers and lets a doctor who meets `school.mentoringEligibility` (`course-done` by default, `any-doctor`) send one request, confirmed on the page; «Сообщество школы» links to its community. The school editor sets who may ask and lists the requests with the doctor's current name and email. New endpoints: `POST /v1/me/learning/schools/{id}/mentoring-requests`, `GET /v1/admin/learning/schools/{id}/mentoring-requests`; `GET /v1/storefront/doctor/events` takes `clubs`; the school read adds `mentoring` and `clubEventIds`. New table `learning_mentoring_requests` (migration 0120).

  `@ds/events-storefront`: `EventsFeed` and its block retry take `clubs`.

  A rule change that touches only `school.mentoringEligibility` or `module.reward` is always saved as «keep» and its dialog asks nothing: neither decides completion, so it can no longer take a completed course away.

- [#4403](https://github.com/doctor-school/ds-platform/pull/4403) [`3b0acd4`](https://github.com/doctor-school/ds-platform/commit/3b0acd43f9571ddb478b3b0e21e77459f74a7f7d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Release-pipeline spec A1 ([#4399](https://github.com/doctor-school/ds-platform/issues/4399)): the read schema `agent_ro` — the `NOLOGIN` role `agent_ro`, the non-login view owner `agent_ro_owner`, views over users, events, stream config, recordings, event role grants, registrations, attendance and presence beats with technical columns only, and the column manifest `@ds/db/agent-ro`. An api e2e checks the manifest, the views' dependency graph and the role's effective privileges.

- [#4739](https://github.com/doctor-school/ds-platform/pull/4739) [`c2cd3f2`](https://github.com/doctor-school/ds-platform/commit/c2cd3f27d7545780baafcc0d6dc86550b1916559) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - People model for the old-platform migration (ADR-0016 design §2.1, [#4490](https://github.com/doctor-school/ds-platform/issues/4490)): `users` gains the nullable profile columns `surname`, `first_name`, `patronymic`, `gender`, `settlement_id` (→ `settlements`), `settlement_source_text` and `social_links`; the new table `user_contacts` holds a person's additional e-mails and phones, never a sign-in identifier; `doctor_specialty_role` gains `additional`. The new personal-data columns and `users.birth_date` are masked in the audit ledger.

- [#5274](https://github.com/doctor-school/ds-platform/pull/5274) [`c926824`](https://github.com/doctor-school/ds-platform/commit/c926824c5c7de6847ba23b47d9ce2f0ec70852ef) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#4491](https://github.com/doctor-school/ds-platform/issues/4491): when an event ends, every active registration of it gets a computed row in `participation_outcomes`: attended, whole minutes, completed (ADR-0016 design §2.19, rule version 1). A desk mark set or cleared after the end corrects `attended`. The attention points and the learning facts of the end are made from the outcomes, as before, except that a person without any registration gets none. A migration writes the outcomes of the events that ended before; it makes no points, facts or letters.

  `presence:export` reads the outcomes: `EventPresence` lists those who attended with `minutes` (now whole, or `null`), `attended`, `completed` and `basis`, computed and migrated alike. Breaking: `intervalSeconds` is gone from the answer and from the command, an event that has not ended is refused, and `DoctorPresenceMinutesSchema` is replaced by `EventPresenceDoctorSchema`. The golden seed has outcomes for its events that are over.

- [#5263](https://github.com/doctor-school/ds-platform/pull/5263) [`9601c08`](https://github.com/doctor-school/ds-platform/commit/9601c08e4268659ad9c5ec57d9a296e32e917e00) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#4491](https://github.com/doctor-school/ds-platform/issues/4491): the table `participation_outcomes` — what came of a registration, one row for each — and `old-platform:registrations`, an operator command of the old-platform migration. It writes the old registrations into `registrations` and the old platform's attendance and minutes into `participation_outcomes` with the basis «migrated». Several old registrations of one person for one event become one, dated by the earliest, with the outcome of all. No points, learning facts or letters come from it. It runs after `old-platform:people` and `old-platform:events`, takes `--dry-run` and `--raw-prefix`, prints one JSON report and writes nothing on a second run. No screen reads the new table yet.

- [#4654](https://github.com/doctor-school/ds-platform/pull/4654) [`7cffe67`](https://github.com/doctor-school/ds-platform/commit/7cffe672562f7a43772a6eef3573f6439a2203d4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4561](https://github.com/doctor-school/ds-platform/issues/4561): `agent_ro` carries a read view for every table of `public`, each with every column the A1 boundary allows; a table without a view is named in the new `AGENT_RO_EXCLUDED_TABLES` with its reason, and the api e2e fails a table with neither. New column class `vocabulary`: a `text` column a validated CHECK constraint restricts to a literal list (applications kind/status/outcome/notices, congress kinds and statuses, points and learning vocabularies), proven from the catalogue. The views are a derived layer: `packages/db/src/agent-ro/views.sql` is their one source, and every migrate (`packages/db/scripts/migrate.mjs` behind `drizzle:migrate` / `drizzle:migrate:ci`, and the prod migration rehearsal) drops them before the pending migrations and re-creates them after, so no migration has to work around a view; migration 0090 drops the views 0082 created on a database migrated from empty.

- [#4614](https://github.com/doctor-school/ds-platform/pull/4614) [`423ea8e`](https://github.com/doctor-school/ds-platform/commit/423ea8ed3459fa6c8f1e2f47ba5b7f6850a2f4e2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.15 ([#4603](https://github.com/doctor-school/ds-platform/issues/4603)): the region and settlement reference book. New tables `regions` (`fias_id` unique, `title`) and `settlements` (`fias_id` unique, `title`, `kind`, `region_id`, `retired_at`; a generated `search_title` with a pg_trgm GIN index), migration 0087. `pnpm gar:load <dir>` loads them from an extracted GAR archive (two levels: region and settlement), idempotent by `fias_id`, and prints a run report of rows inserted / updated / retired — a settlement GAR no longer holds as active is stamped retired, never deleted, and only within the regions the archive holds. `GET /v1/public/settlements/search?q=…&limit=…` (public) returns settlements by word prefix and by similar spelling, each with its region; retired settlements are not offered.

- [#4695](https://github.com/doctor-school/ds-platform/pull/4695) [`ea777c7`](https://github.com/doctor-school/ds-platform/commit/ea777c70b084fefb652903bc5eea5a89b77336bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4604](https://github.com/doctor-school/ds-platform/issues/4604) ADR-0016 design §2.20: the merge-candidate register `merge_candidates` (expand migration 0091, an `agent_ro` view). The people level records every disputed pair there — it stays two accounts — and a reviewer or support confirms (merge through `merge_log`) or rejects it; a rejected pair is never queued or merged again. The people rules are tightened: a placeholder phone or full name takes part in no matching rule (the stored value is kept), swapped surname and given name count as an equal name, a bare full name is no pair, and two different birth dates mean two people (rows of one old id excepted).

- [#4717](https://github.com/doctor-school/ds-platform/pull/4717) [`a53f633`](https://github.com/doctor-school/ds-platform/commit/a53f63369b47a7d75702e4efd03241b0d00d1eeb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4604](https://github.com/doctor-school/ds-platform/issues/4604) ADR-0016 design §2.1: `old_platform_people` holds the account, its consent source and the old registration date only. Contract migration 0092 drops `webuser_id`, `bubble_user_id`, `source_modified_at`, `first_imported_at` and `last_imported_at` with their unique constraints; the old ids, the source date and the run times live in `migration_crosswalk`, where 0089 carried every value. The `agent_ro.old_platform_people` view reads the three kept columns.

- [#4788](https://github.com/doctor-school/ds-platform/pull/4788) [`18010a5`](https://github.com/doctor-school/ds-platform/commit/18010a5c55d7463f7bc71918f6bc4438d1cc7967) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.16 ([#4605](https://github.com/doctor-school/ds-platform/issues/4605)): the medical organisation reference book. New table `med_organisations` (`frmo_id` unique, `title`, `short_title`, `ogrn`, `inn`, `settlement_id`, `address`, `type`, `parent_id`, `retired_at`; generated search columns with pg_trgm GIN indexes) and `organisations.med_organisation_id`, migration 0096. `pnpm frmo:load <csv>` loads it from FRMO's CSV, idempotent by `frmo_id`, and prints a run report; an organisation closed in FRMO or gone from it is stamped retired, never deleted, and a partial or defective file changes nothing. `GET /v1/public/med-organisations/search?q=…&limit=…&settlementId=…&regionId=…` (public) returns organisations by word prefix of the short or full name and by similar spelling of the short one, each with its settlement and region; retired ones are not offered.

- [#5092](https://github.com/doctor-school/ds-platform/pull/5092) [`acdded1`](https://github.com/doctor-school/ds-platform/commit/acdded17ebb0a274a11c1503636c424916ab9b8a) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#4606](https://github.com/doctor-school/ds-platform/issues/4606) (ADR-0016 design §2.21): migration 0114 adds the kinds `event_photo` and `attachment` to `file_kind`. The operator command `old-platform:files` leaves no downloaded file out for want of a kind: a photo of an event's photo report becomes an `event_photo`, a file no known column holds an `attachment`, and `withoutKind` is gone from its report. A HEIC picture is stored as it is, as `image/heic`, and is never linked as the picture of a person, expert, organisation or project. No API response changes.

- [#5032](https://github.com/doctor-school/ds-platform/pull/5032) [`88ef265`](https://github.com/doctor-school/ds-platform/commit/88ef26538a9091604744bd4f7006a7ffe92616bc) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4606](https://github.com/doctor-school/ds-platform/issues/4606) (ADR-0016 design §2.21): the table `files` holds one row per stored photo, logo and cover, and `users`, `experts`, `organisations`, `projects` and `event_recordings` link to it. Migration 0110 makes the rows and links for the existing keys. An upload writes the file row with its size and SHA-256, the link and the old key; every read signs the URL from the link. A file two entities share is deleted only after its last link. No API response changes.

- [#4799](https://github.com/doctor-school/ds-platform/pull/4799) [`7cffddb`](https://github.com/doctor-school/ds-platform/commit/7cffddbe87d17daab69cdf50fa776e5c9f41ee5d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.1 ([#4607](https://github.com/doctor-school/ds-platform/issues/4607)): the table `doctor_workplaces` — a doctor's workplaces, each linked to a medical organisation of the FRMO book or kept as the old platform's string, with the position, the main flag and the period (expand migration 0097, an `agent_ro` view, the workplace and the position masked in the audit ledger). `old-platform:cleanse` now matches the old workplace strings to the open FRMO organisations by short or full name, the legal form included: one organisation of that name is applied; several, none, or a string too generic to mean one stay queued with the source string.

- [#4834](https://github.com/doctor-school/ds-platform/pull/4834) [`7de53a3`](https://github.com/doctor-school/ds-platform/commit/7de53a3ced7fe7957d6ea7b368b2691796c937e9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.3, §2.4 ([#4608](https://github.com/doctor-school/ds-platform/issues/4608)): the table `memberships` — a person's staff role in an organisation or membership of a professional association, with the period, the revocation and the source (expand migration 0098, an `agent_ro` view, the organisation and the source string masked in the audit ledger); the database allows one active staff membership per person. The migration adds the organisation role «Профессиональная ассоциация», which the organisation form of the admin then offers. `pnpm associations:load` adds the starting list of 43 associations as draft organisations; an organisation that exists gets only the kind, with its version raised. `old-platform:cleanse` matches the old association strings to them by title or alias, and drops the clinics entered as associations.

- [#4956](https://github.com/doctor-school/ds-platform/pull/4956) [`1414aa6`](https://github.com/doctor-school/ds-platform/commit/1414aa60bc31765a8ef3900653b65e8a3b2e4efb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-17 ([#4609](https://github.com/doctor-school/ds-platform/issues/4609)): an event's partners are organisations picked from «Организации», not typed text. Migration 0103 adds `event_organisations` (role, partnership level, note, one active primary per event), the `partnership_levels` reference book and `project_organisations.partnership_level_id`, and carries every name of `events.partner_ref` into a link: a published organisation with the same title is reused, otherwise one is created. New `/v1/admin/event-partners` endpoints and `GET /v1/admin/partnership-levels`; the event page in the admin gains the «Партнёры» tab in place of the free-text field, and copying an event carries its active partner links. The public event read fills `partners` from the links — one entry per organisation, the primary first — so a page that read «A, B» now reads «A · B».

- [#5106](https://github.com/doctor-school/ds-platform/pull/5106) [`07c580f`](https://github.com/doctor-school/ds-platform/commit/07c580ffb677467a9e9cc3954a13524f55ff0c81) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#4610](https://github.com/doctor-school/ds-platform/issues/4610) (ADR-0016 design §2.18): the database holds an event's programme (days, sections, talks, ordered moderators and speakers, each of them an expert), its programme files and the pictures of its photo report. The programme PDF of an event is a `files` row linked through `event_programme_files`; create, edit, copy and read use the link, and a replaced PDF is deleted by the retained cleanup job. The code no longer names `events.program_pdf_ref`; the column stays until a later migration drops it, and the triggers of this one keep it equal to the storage key of the event's first programme file. `@ds/schemas` gains the read contract `EventProgramme`. No API response changes.

- [#4966](https://github.com/doctor-school/ds-platform/pull/4966) [`778a432`](https://github.com/doctor-school/ds-platform/commit/778a43299cb69b56c427464b214680d82716bd3f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.22 ([#4613](https://github.com/doctor-school/ds-platform/issues/4613)): the outgoing-message log. Migration 0104 adds `message_log`, partitioned by month on `sent_at`. The API writes one row per finished e-mail to an account (provider, provider message id, or the failure class) and one `queued` row per SMS code asked of the identity provider; no address, subject, body or code is stored, and the log never fails, delays or repeats a message. A people merge no longer counts `message_log` rows as a blocking reference. `agent_ro.message_log` exposes the row without its template and provider message id.

- [#4972](https://github.com/doctor-school/ds-platform/pull/4972) [`1ecd8d7`](https://github.com/doctor-school/ds-platform/commit/1ecd8d742da488cb36a8ee9ae6375ec2b961bc81) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-31, EARS-32 ([#4613](https://github.com/doctor-school/ds-platform/issues/4613)): the application queue gains the kind `support` («Обращение в поддержку») for the support requests of the old platform. It has no intake, no notices and no consent, and the daily purge neither expires nor erases it; the erasure on request and the account erasure still apply. Migration 0108 widens the kind check, makes `consent_purpose` and `consent_version_tag` nullable and adds `applications_consent_check`, which keeps them mandatory for every other kind. In the admin detail contract `consent` is `null` for this kind, and the page shows no «Согласие» section then. No row is written yet: the import is a separate change.

- [#4758](https://github.com/doctor-school/ds-platform/pull/4758) [`a87b36f`](https://github.com/doctor-school/ds-platform/commit/a87b36f47dede4e9c7ebb2509d4a8a11a2e0c695) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-1, EARS-5, EARS-10, EARS-11, EARS-13 ([#4755](https://github.com/doctor-school/ds-platform/issues/4755)): a course can lead to no document. The document kind gains `none` («Без документа» in the admin course form; the default stays `certificate`; migration 0094 only adds the enum value). For such a course the course card, the course header, the rules summary, the path and its outline name no certificate, НМО or document; the path read answers `document: null`. Courses of the two existing kinds read and render as before.

- [#4833](https://github.com/doctor-school/ds-platform/pull/4833) [`35c640c`](https://github.com/doctor-school/ds-platform/commit/35c640c64547c9963608fa361514a5e15c1c1f35) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-26…EARS-30 ([#4816](https://github.com/doctor-school/ds-platform/issues/4816)): `POST /v1/public/applications/clinical-case`, the one-step form of the expert landing. One submission creates the Doctor.School account, or finds the one the email has, files a `clinical_case` application in the queue and answers with a sign-in hand-off. The admin «Заявки» gains the kind «Клинический случай». Expand migration 0099 widens two checks; the consent document `consent-author-application` has a new edition of 2026-12-15 that names the clinical case and the contacts typed in the form.

- [#5296](https://github.com/doctor-school/ds-platform/pull/5296) [`ca9a3e4`](https://github.com/doctor-school/ds-platform/commit/ca9a3e4a643428296f1e9dc5396f53e29881722f) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 006 EARS-25 and 007 EARS-32 ([#5236](https://github.com/doctor-school/ds-platform/issues/5236)), server part: `PUT /v1/admin/events/:id/stream` also works while the event is `live`; `ended`, `hidden`, `cancelled` and a `legacy` event stay refused. Every applied save raises the new `stream_config.version`. On a `live` event the room channel then gets `stream-changed` with the version alone, and the room read and the heartbeat answer carry `streamVersion`. A failed publication does not fail the save.

- [#2451](https://github.com/doctor-school/ds-platform/pull/2451) [`b7e535c`](https://github.com/doctor-school/ds-platform/commit/b7e535c34ce4bbd750c5167f750c3e88dd7b381d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A platform administrator edits an event's congress intake settings in the admin
  (046 EARS-2/EARS-3, [#2432](https://github.com/doctor-school/ds-platform/issues/2432)): «Приём материалов Конгресса» on the event detail
  opens `/events/:id/congress-intake` — registration address, first-author rule,
  last revision day, and per kind (oral, poster, abstracts) the opening day, the
  last day, the limit and the age limit, as Moscow calendar days. An event
  without settings opens on the product defaults; a server refusal lands on its
  field in Russian. The golden seed configures the upcoming эфир as a congress
  (oral and poster open, abstracts announced).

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

- [#2088](https://github.com/doctor-school/ds-platform/pull/2088) [`390c917`](https://github.com/doctor-school/ds-platform/commit/390c9178288cc3737efbad87ba9ee1dbe5289d6b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2063](https://github.com/doctor-school/ds-platform/issues/2063) — `@ds/db` gains the golden dataset and its seed (`src/seed/golden`), the
  deterministic fixture the staging regression contour restores from.

  Every identity is pinned: fixed UUIDs (`goldenUuid`) and a typed `golden`
  catalogue of the entities scenarios address by name
  (`golden.events.upcoming.slug`, `golden.doctors.verifiedCardiologist`, …).
  Timestamps are derived from one «now» that defaults to the seed run time — so an
  «upcoming» event stays upcoming on a stand whose apps read the real clock — with
  `GOLDEN_NOW` as the explicit pin for the unit suite and the drift check; the
  set-once publication instants (`first_published_at`) are excluded from the
  upsert's update set and keep the value of the first write. `seedGolden` upserts
  the whole set in one transaction keyed on those ids, so a second run under the
  same pin rewrites the same values into the same rows and changes nothing
  observable; it refuses to run when a golden IdP account's subject is missing
  rather than inventing one.

  New scripts: `pnpm seed:golden` (fills the database `DATABASE_URL` points at) and
  `pnpm staging:golden-db` (`tools/staging/golden-db.mjs` — builds `ds_golden_next`,
  migrates, fills, then rotates it into `ds_golden` and keeps one `ds_golden_prev`;
  it never migrates the live template in place).

- [#2216](https://github.com/doctor-school/ds-platform/pull/2216) [`640a608`](https://github.com/doctor-school/ds-platform/commit/640a60846ef16544d4bf4e61d4d22db6e6d53ba1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2213](https://github.com/doctor-school/ds-platform/issues/2213) — the golden dataset gains every remaining admin family and the targeting
  chain that carries an эфир to a doctor.

  `taxonomy.ts` is a new authored catalogue: 41 directions (38 `published`, 2
  `draft`, 1 `retired`), 14 partners across the same three states, and 77 weighted
  adjacency edges between the published directions. The 118 `Раздел I` specialties
  of the Минздрав book are PARTITIONED over those directions, and the
  `event_directions` walk sweeps the published directions contiguously, so at any
  pin a doctor who picks any specialty of the book reaches an upcoming published
  эфир — the invariant a feed that renders empty behind healthy-looking counts
  violates. `project_experts` and `project_partners` complete the admin nav: one
  active curator per project, at most one primary partner.

  New exports: the `taxonomy.ts` catalogue, `resolveDirectionSpecialtyRows`
  (maps authored specialty names onto the seeded book's ids and fails loudly on a
  name it does not carry), `goldenDirectionId`, `goldenPartnerId`,
  `partnerLogoKey` / `ordinalFromPartnerLogoKey`, `renderPartnerLogoSvg` and
  `PARTNER_LOGO_CONTENT_TYPE`. Every partner row now names a logo object, and the
  media plan generates it: a deterministic inline-SVG wordmark derived from the
  partner's own title and ordinal, written `if-absent` like a committed portrait
  because nothing in it moves with the pin.

  `GOLDEN_SEED_ORDER` writes the taxonomy parents before every link that
  references them, and the referential check covers the nine new FK columns.

### Patch Changes

- [#4768](https://github.com/doctor-school/ds-platform/pull/4768) [`cfb91e6`](https://github.com/doctor-school/ds-platform/commit/cfb91e68017cca109c9c119beae25af930ad9d91) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-13 ([#4749](https://github.com/doctor-school/ds-platform/issues/4749)): the preview of retiring a published direction lists its published learning schools (the new `school` row kind), and every school that references the direction is in the fingerprint, so a school added or changed after the preview makes the confirmation 412 `LIFECYCLE_IMPACT_STALE`. Creating a school claims its direction and refuses a retired one with a `directionId` field error, which «Новая школа» shows at the field. The retire dialog's texts name the schools.

  030 EARS-17 ([#4751](https://github.com/doctor-school/ds-platform/issues/4751)): the «Публикация» tab of a published project without results says that the project is not on the site and why.

- [#4354](https://github.com/doctor-school/ds-platform/pull/4354) [`cd07013`](https://github.com/doctor-school/ds-platform/commit/cd07013b07dddeeef9a5c0ab1cf13e897ff8fcd2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-28 / EARS-32 / EARS-4 ([#4272](https://github.com/doctor-school/ds-platform/issues/4272)): the admin test editor authors every question format. Per question, staff pick the format («Один верный ответ», «Несколько верных ответов», «Верно или неверно», «Расставить по порядку», «Сопоставить пары», «Выбор по картинке») and fill an optional context line, the text, an optional explanation and the format's own fields; the API's field errors show on their fields in words. An existing test is edited in place («Изменить вопросы»), and a saved image-choice question takes its image with alt text from the step row, showing «нужна картинка» until then. Until the doctor storefront renders the new formats, publishing a lesson whose test holds a format other than `choice` is refused with `409 PUBLISH_REQUIREMENTS_NOT_MET`, naming each such question («формат пока не показывается врачам»). The golden seed no longer writes learning status rows for a draft lesson.

- [#4964](https://github.com/doctor-school/ds-platform/pull/4964) [`7fdbb55`](https://github.com/doctor-school/ds-platform/commit/7fdbb550f2e221f5b1d70ea8b2a6d9ac214d9bef) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-31 ([#4960](https://github.com/doctor-school/ds-platform/issues/4960)): what «Потребовать заново» takes from a doctor while a lesson of the course is unpublished, or before it is, is no longer given back, neither when that or another lesson is published again, nor by a later rule change the doctor does not meet, nor by a repeated fact that finishes nothing or a cleared attendance mark: the lesson, the module and the course stay not done until the doctor meets the new rules. The change is judged by the steps of the lesson as the doctors last saw them (new column `learning_lessons.seen_steps`, migration 0106), so the change dialog counts the doctors it takes the completion from whatever the edit adds, replaces or removes. A module or course the doctor has is judged without the unpublished lessons they finished it without; a doctor who meets the new rules keeps it, and a republish with no such change keeps every earned completion, as before.

- [#4388](https://github.com/doctor-school/ds-platform/pull/4388) [`20a4deb`](https://github.com/doctor-school/ds-platform/commit/20a4deb0cc326f980abd0d1cbc68d3a5d1af9c20) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-34 / EARS-19 / EARS-4 ([#4272](https://github.com/doctor-school/ds-platform/issues/4272)): the doctor storefront renders every test question format — one answer, several answers, true/false, order («выше» / «ниже» per item, keyboard-reachable), match (tap a left item, then a right one; a visible pair number on both sides, unpair before submit) and image choice — and submits each format's answer shape. The test result lists every question in its own form under «Ответы по вопросам»: right or wrong, the doctor's answer, the correct answer, the explanation and, when set, the corrective step. The temporary publish refusal for non-`choice` formats is removed; the admin's format refusal line now reads «Выберите формат вопроса». The golden seed publishes the order/match format lesson.

- [#4892](https://github.com/doctor-school/ds-platform/pull/4892) [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 031 EARS-1, 3, 7 ([#4827](https://github.com/doctor-school/ds-platform/issues/4827)): the public reads of the Academy expert page. New `GET /v1/public/experts/{slug}` answers one published expert with the biography, and `GET /v1/public/experts/{slug}/broadcasts` every public broadcast the person takes part in, for both sites, as running, upcoming and past ones with the number of all past ones. The items of `GET /v1/public/experts/{slug}/projects` carry `outputs`. All three answer the same `404` for an unknown, draft, retired or removed expert. The golden seed holds an expert for each state of the page.

- [#5021](https://github.com/doctor-school/ds-platform/pull/5021) [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-15, 16, 17, 29, 30, 31 ([#5006](https://github.com/doctor-school/ds-platform/issues/5006)): the reads of the Academy partner page. For anyone, `GET /v1/public/organisations/{slug}` answers one public organisation with its roles and description, `…/projects` its public projects and `…/experts` the experts of those projects. For a signed-in visitor only, `GET /v1/organisations/{slug}/events` answers its events of both sites as running, upcoming and past ones, and `GET /v1/organisations/{slug}/experts` the experts of its projects and events together. All five answer the same `404` for an unknown, draft, retired, name-hidden or catalogue-hidden organisation. The golden seed holds a partner for each state of the page.

- [#5037](https://github.com/doctor-school/ds-platform/pull/5037) [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-21, 22, 26, 29, 32 ([#5007](https://github.com/doctor-school/ds-platform/issues/5007)): the reads of the Academy partners catalogue. For anyone, `GET /v1/public/organisations` lists the public organisations on the list contract of 050, with a search over the name, the facet «Роль» and the number of public projects on each card. For a signed-in visitor only, `GET /v1/organisations/event-counts` answers the number of events the page of each organisation of the catalogue shows. A draft, retired, name-hidden or catalogue-hidden organisation is in neither. The golden seed holds 62 organisations for the catalogue.

- [#5095](https://github.com/doctor-school/ds-platform/pull/5095) [`76a7d69`](https://github.com/doctor-school/ds-platform/commit/76a7d694820ba6764341711aab83215395ec4770) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 032 EARS-4/6/7/8 ([#3493](https://github.com/doctor-school/ds-platform/issues/3493)): an organization is published, and stays published through an edit, only with an active role (`409 PUBLISH_REQUIREMENTS_NOT_MET` on `roleIds`). `GET /v1/admin/organisations/{id}/lifecycle-impact`, `POST …/retire` and `POST …/restore` take it off publication behind the signed preview, which lists every public page, project, course, lesson, material and event that names it, and return it to a draft. `POST /v1/admin/organisation-roles/{id}/retire` is refused with `409 ORGANISATION_ROLE_IN_USE` while a draft or published organization holds the role; `…/restore` makes it active again. A material, a course and a lesson step that name an organization now claim its row, so none slips past a retire being confirmed; a course and a step that already name a retired one stay editable and keep it.

- [#3931](https://github.com/doctor-school/ds-platform/pull/3931) [`cea32b7`](https://github.com/doctor-school/ds-platform/commit/cea32b79bc496b99220c03bca8d072dfbde76a1b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Product copy on both storefronts no longer says «бесплатно» or who pays for the education. The doctor home hero, the footer note, the registration screen and the partner-data consent, the Academy «Что такое Doctor.School» cards and the golden-seed event descriptions drop the phrase. A zero Pul cost shows nothing: the event page has no «Участие» row and the event card has no cost chip; a positive cost still reads «N Pul». The event-page partner plate is headed by the partner-material mark «Партнёрский материал» instead of «При поддержке».

  Breaking for `@ds/design-system`: `EVENT_PAGE_COPY.priceFree` / `EventPageCopy.priceFree`, the `WebinarCard` `freeLabel` prop and the `EventSignupCondition.tone` field are removed.

- [#2632](https://github.com/doctor-school/ds-platform/pull/2632) [`3f5fb3e`](https://github.com/doctor-school/ds-platform/commit/3f5fb3efc32cb9b49e61662a57e79157e52fc2eb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `WebinarCard` renders the sign-up chip label first and the count after a colon («Коллег записались: 128»), so the wording needs no Russian plural agreement ([#2617](https://github.com/doctor-school/ds-platform/issues/2617)); the doctor feed passes the capitalised label. The golden seed no longer lists «Терапия» twice on an эфир whose own specialty is already «Терапия», which rendered the chip twice on the Academy listing ([#2618](https://github.com/doctor-school/ds-platform/issues/2618)).

- [#2639](https://github.com/doctor-school/ds-platform/pull/2639) [`7a13a8a`](https://github.com/doctor-school/ds-platform/commit/7a13a8a82f723ee0f84f5709a7d3dcd91499530e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Golden seed: the named эфиры are Academy (`experts`) events of kind «Эфир», so the Academy listing and archive carry the cards the 004/014 stage scenarios open; `golden-event-live` stays the doctor storefront's `doctors` room and a new `golden-event-live-academy` is the Academy's, each with a named registrant. The 003 logout scenario expects the storefront home after sign-out.

- [#2864](https://github.com/doctor-school/ds-platform/pull/2864) [`47e4b5a`](https://github.com/doctor-school/ds-platform/commit/47e4b5a2cb43f438e20aa609a28b877e66670cb6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The golden dataset carries one pickable specialty with no эфиры ([#2836](https://github.com/doctor-school/ds-platform/issues/2836)): «Остеопатия» moves out of «Реабилитация и физиотерапия» (the old link is retired) into a published direction of its own that classifies no эфир, with a managed adjacency to реабилитация, неврология and травматология — the real «в вашей специальности пока ничего нет» case of 019 EARS-9. Every new row takes the last ordinal of its family, so no existing golden row changes id.

- [#3430](https://github.com/doctor-school/ds-platform/pull/3430) [`2b93353`](https://github.com/doctor-school/ds-platform/commit/2b933531dd53c1470880aa78daec1258eaab3d34) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3421](https://github.com/doctor-school/ds-platform/issues/3421): the Postgres pool now bounds opening a connection (TCP connect + startup handshake) with `connectionTimeoutMillis`, default 5000 ms (api: `DATABASE_CONNECT_TIMEOUT_MS`). A boot against an unresponsive data box rejects within that bound, so the boot-failure exit path exits 1 and the restart policy retries, instead of the process hanging forever. pg-pool applies the same bound to waiting for a free pooled client: with every pool client busy, a request that waits longer than the bound now fails (5xx) instead of queueing.

- [#3709](https://github.com/doctor-school/ds-platform/pull/3709) [`f509761`](https://github.com/doctor-school/ds-platform/commit/f509761c720e501f312b880c2076254fe8265833) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3705](https://github.com/doctor-school/ds-platform/issues/3705): the golden seed carries one published Academy news item (`golden.materials.published`, slug `golden-material-published`) and its feed card, so the stage route walk resolves the 048 reading page `/materials/[slug]` instead of failing on a missing route-params entry. A re-run keeps the material's first publication instant and the card date together.

- [#3908](https://github.com/doctor-school/ds-platform/pull/3908) [`93def2c`](https://github.com/doctor-school/ds-platform/commit/93def2ccacfc1543efac5bfa68d4f173110f2754) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The attention-points event advance (025 EARS-15, 16, 20 and the advance parts of EARS-13 and 18, [#3811](https://github.com/doctor-school/ds-platform/issues/3811)). A sign-up on an advance-mode priced event with too little Pul now reserves the available Pul and covers exactly the shortfall from the system advance account (`reserve:advance`), opening a per-registration obligation — while the person's open obligations stay within `setting.advance.cap`; beyond the cap the item refuses `points-threshold-short` like a threshold one. Every later Pul credit first nets the beneficiary's open obligations in the same ledger fact (`obligation-settle:<obligationId>`, oldest first) and publishes `AdvanceSettled` after COMMIT. A release reverses the hold's advance and its own obligation's netting and annuls the obligation; other obligations keep their remaining amounts. `GET /v1/me/points/gating/:itemRef` answers `reserve-with-advance` (`reservedFromBalance` + `coveredByAdvance`), and `GET /v1/me/points` reads `advance` from the obligation projection. No migration, no contract change (doc comments only in `@ds/schemas` / `@ds/db`).

- [#4149](https://github.com/doctor-school/ds-platform/pull/4149) [`138feb0`](https://github.com/doctor-school/ds-platform/commit/138feb034b2c00a6a4730b22bdfc699194c32aaf) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4059](https://github.com/doctor-school/ds-platform/issues/4059): the golden seed carries one published learning course (`golden.learning.course`, slug `golden-course-path`): a school, two modules, lesson 1 video → download → exit test and lesson 2 video → exit test, «Путь (Duolingo)» applied on the course from the preset row migration 0065 inserts, and the download's PDF in the golden media plan. The stage route walk resolves `/courses/[courseSlug]` and `/courses/[courseSlug]/steps/[stepId]` (a route-params entry may now answer each segment by name), and the `live/doctor/learning` leg runs on a slot with the seeded slug.

- [#4186](https://github.com/doctor-school/ds-platform/pull/4186) [`2e6022e`](https://github.com/doctor-school/ds-platform/commit/2e6022ed4c17e745f97914ef8ec2ee4dea2d2648) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4172](https://github.com/doctor-school/ds-platform/issues/4172): the golden seed's volume half covers every schema table. A test walks the schema and fails any table with no volume rows unless it carries a reasoned exemption. New volume rows: congress submissions, settings, kind windows and desk attendance on two volume congresses; Telegram feed sources and their post message ids; a long-path school with 12- and 30-module courses whose lessons end in exit tests (tests, questions, options, course rule layers); and the golden doctors' 025 accruals (accounts, journal facts, posting keys, issuance → person postings), so the Pul plate shows a balance. The seed reads account ids, rule versions and already-recorded facts from the database and skips a fact the ledger holds, so a re-seed at another pin adds no posting.

- [#4193](https://github.com/doctor-school/ds-platform/pull/4193) [`58e7c4d`](https://github.com/doctor-school/ds-platform/commit/58e7c4d47bcf02ef86fea11b593057baac1000ae) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Golden seed ([#4192](https://github.com/doctor-school/ds-platform/issues/4192)): the feed volume reaches ~200 visible cards across four working Telegram channels, every channel with its own post texts; photo and video posts carry settled previews and every third own material a cover, stored under the keys the product writes and backed by committed WebP images.

- [#5208](https://github.com/doctor-school/ds-platform/pull/5208) [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 020 EARS-17 ([#4310](https://github.com/doctor-school/ds-platform/issues/4310)): an item of the signed-in `GET /v1/events/:idOrSlug/partners` carries `logoUrl`, the short-lived signed address of the organisation's logo, or `null` without a logo or while its logo rule is off. Who is named, the order, `no-store` and the 401 of a guest are unchanged. The golden seed has an event with eight partners, which show every state of a tile.

- [#4615](https://github.com/doctor-school/ds-platform/pull/4615) [`a1666bf`](https://github.com/doctor-school/ds-platform/commit/a1666bfd557da08c1ecdb158f74a120a4b4a1364) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The GAR loader (`pnpm gar:load`, [#4603](https://github.com/doctor-school/ds-platform/issues/4603)) reads the real GAR export format: lower-case dotted short types (`респ.`, `обл.`, `г.`, `а.окр.`, `а.обл.`; settlement types with and without the dot) are read as one type — the stored settlement `kind` drops a single trailing dot (`д.` → `д`, `г.о.` → `г.о`); region titles are canonical («Республика Адыгея», «Чувашская Республика — Чувашия», «Ханты-Мансийский автономный округ — Югра»); the four federal cities (`г.`) load as both region and settlement; a region folder holding only retired objects is skipped and listed in the run report's new `skippedRegionCodes` instead of stopping the run.

- [#5065](https://github.com/doctor-school/ds-platform/pull/5065) [`96a6a80`](https://github.com/doctor-school/ds-platform/commit/96a6a8015e53cf9b75c012ae6c99b58d2526122a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4606](https://github.com/doctor-school/ds-platform/issues/4606) (ADR-0016 design §2.21): migration 0113 drops `experts.photo_ref`, `organisations.logo_ref` and `projects.cover_ref` with the triggers that kept them equal to the `files` links. It refuses to run while a key has no matching link. `files.size_bytes` and `files.checksum` stay nullable: both are empty only on a row made from an old key whose object was never read. The hourly pass that filled them is removed. No API response changes.

- [#5042](https://github.com/doctor-school/ds-platform/pull/5042) [`613f451`](https://github.com/doctor-school/ds-platform/commit/613f4515531a4f74d2be7d6285f64a4971eacc61) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4606](https://github.com/doctor-school/ds-platform/issues/4606) (ADR-0016 design §2.21): the code no longer names `experts.photo_ref`, `organisations.logo_ref` and `projects.cover_ref`; a photo, logo or cover is read and written only through its `files` link. The columns stay until a later migration drops them; until then the triggers of migration 0111 keep key and link equal, whichever a write changes. Once an hour the API reads the objects of the `files` rows made from old keys and fills their size and SHA-256. No API response changes.

- [#4971](https://github.com/doctor-school/ds-platform/pull/4971) [`489038a`](https://github.com/doctor-school/ds-platform/commit/489038adcfd20bbd956bbb966d68a2f93980014e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-17 ([#4609](https://github.com/doctor-school/ds-platform/issues/4609)): the column `events.partner_ref` leaves the database, and with it the partner names as they were typed (the audit ledger keeps the ones it recorded); the partners themselves are the event's organisation links, which migration 0103 made from those names. The `agent_ro` manifest no longer lists the column.

  **Breaking:** an API release that still declares the column cannot run on this schema: its every read of `events` names it.

- [#4794](https://github.com/doctor-school/ds-platform/pull/4794) [`c1df02c`](https://github.com/doctor-school/ds-platform/commit/c1df02c1bdac836512e91f967ca741a3f4b24213) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - ADR-0016 design §2.15, §2.20 ([#4789](https://github.com/doctor-school/ds-platform/issues/4789)): cities reach the settlement book and the accounts that name them. `pnpm gar:load` reads an active GAR level 2 object of type «г.» as a settlement (28 cities in the export of 2026-12-08). `old-platform:cleanse` links settlement namesakes to the only city among them (`only-city`, confidence 0.9); several cities, a contradicting region or type, and a name whose known city is outside the book stay queued. The settlement key also reads «С.-Петербург», «В.Новгород» and spaces around a hyphen, and takes a trailing parenthesis as the region. `old-platform:people` replaces a settlement link it made from the same source text when the crosswalk now gives another one (`settlementRelinked`) and clears it when the crosswalk no longer applies that text (`settlementUnlinked`); a link beside another text is never touched.

- [#2354](https://github.com/doctor-school/ds-platform/pull/2354) [`33d4899`](https://github.com/doctor-school/ds-platform/commit/33d4899eb80239139650707795fab82fc8be84e9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add `event-registrar` to the API coarse-role vocabulary (044 EARS-17, [#2310](https://github.com/doctor-school/ds-platform/issues/2310)): the congress registrar is authorized from the Zitadel project-roles claim like every other role and only mirrored into `users.role`, the dev-stand/staging IdP converge seeds the project role key by default, and the golden IdP contract can declare it. No endpoint names the role yet — the authorization matrix is unchanged.

- [#2461](https://github.com/doctor-school/ds-platform/pull/2461) [`2886d85`](https://github.com/doctor-school/ds-platform/commit/2886d856bdb3e594c42940e936fd17aa762fde57) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff accounts are users ([#2456](https://github.com/doctor-school/ds-platform/issues/2456)): the account endpoints (`GET /v1/me/profile`, `GET`/`PUT /v1/me/display-name`) serve the visitor and platform-administrator roles (a registrar-only principal stays refused, 044 EARS-19), so a staff session opens its own profile and signs out from it instead of hitting the «Не удалось загрузить профиль» frame. The `users.role` mirror now follows the session's project-roles claim on every signed-in request (any staff role ⇒ that staff role, else `doctor_guest`), and the participant queries — the storefront sign-up count, the roster read model, the registrar's roster page (rows and total), the live room population, its expiry timer and the derived presence minutes — leave staff accounts out. Staff are onboarded with `doctor_guest` + `platform_admin` (runbook step 5; the golden admin and its stage mirror carry both).

## 3.0.0

### Major Changes

- [#1891](https://github.com/doctor-school/ds-platform/pull/1891) [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-24 — the schema drops the free-text speaker storage. The
  `eventSpeakers` table definition is gone from `src/schema/events.ts`,
  `legacySpeakerId` is gone from the `event_experts` link in
  `src/schema/taxonomy.ts`, and `src/schema/speaker-migration.ts` — the phase
  enum and cutover table of the withdrawn staged design — is deleted. Migration
  `0036_speaker_cutover.sql` performs the drops in one release.

  BREAKING: `event_speakers` and `event_experts.legacy_speaker_id` no longer
  exist; anything reading them must source the line-up from `event_experts`.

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

- [#1705](https://github.com/doctor-school/ds-platform/pull/1705) [`654f3ba`](https://github.com/doctor-school/ds-platform/commit/654f3baaf2dd8772de1820e2199baa982d539102) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007/014 — optimistic concurrency on admin event writes: `events.version` + `ETag` / `If-Match`

  The six admin state-changing commands (`publish`, `open`, `close`, `archive`, `mark-ended`, bare `transition`) now REQUIRE an `If-Match` validator. A request without one is refused `428 PRECONDITION_REQUIRED`; an unparseable or stale validator is refused `412 PRECONDITION_FAILED`. Every admin event read/write that returns a detail (`create`, `detail`, `PATCH`, `PUT :id/stream`, all six transitions) emits `ETag: W/"<version>"`, and the detail body carries `version`.

  Bump rationale (`repo-conventions.md` → Bump letter, "unsure → major"): `@ds/api` **major** — an existing successful call becomes a `428` for any client that does not send the header, and `412` is a new consumer-visible refusal on endpoints that previously had neither; that is a changed request contract, not an additive one. `@ds/schemas` **major** — `EventAdminDetailSchema` gains a required `version` field, so any producer of that shape must now supply it. `@ds/db` **minor** — `events.version integer not null default 1` is purely additive (migration `0031_events_version`), no existing column changed. `@ds/admin` **minor** — the lifecycle action bar now sends the rendered version as the validator, and the event detail surface follows the re-read a refusal triggers: the refusal alert clears itself once the state it describes has been replaced, and the edit + stream forms re-project from each refetched detail while keeping fields the operator has edited. Behaviour of the operator surface is unchanged when nobody else is editing.

- [#1807](https://github.com/doctor-school/ds-platform/pull/1807) [`5a8e03f`](https://github.com/doctor-school/ds-platform/commit/5a8e03f0746ffcc3b8fb7260d906785f4b7b9a0e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-1 — one shared event-page core: `EventPageView` (the 004 public projection widened in place with `format` and `seatsLeft`) is now read by both storefronts, the doctor host through the new `GET /v1/storefront/doctor/events/:idOrSlug` that delegates to the same service. Participation is a single server-resolved policy — `ParticipationCta` (`register` · `registered` · `enter-room` · `switch-to-online` · `sold-out` · `unavailable`) — served as a per-viewer sibling read on each host, so neither storefront branches on lifecycle, registration, format or seats of its own.

## 2.0.0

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

## 1.0.0

### Major Changes

- [#1622](https://github.com/doctor-school/ds-platform/pull/1622) [`e1b771f`](https://github.com/doctor-school/ds-platform/commit/e1b771fdeddc55990c67a5f903aba280d7d174b4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1606](https://github.com/doctor-school/ds-platform/issues/1606): converge Expert authoring with an optional unique User link and replace
  the stored free-form Expert name with required family/given names plus optional
  patronymic. Expert display names and slugs are now server-derived, and mutation
  input no longer accepts a slug. Project, Partner, Expert and Direction slugs are
  stable system-owned identities with retained-row-safe collision suffixes and
  kind fallbacks when authored text has no transliterable base.

- [#1575](https://github.com/doctor-school/ds-platform/pull/1575) [`9ee8b78`](https://github.com/doctor-school/ds-platform/commit/9ee8b78b7b3c575a5cf8ae425517040baaaf8cae) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1483](https://github.com/doctor-school/ds-platform/issues/1483) (ADR-0016 §2.8/§5): the curated `topics` book becomes `directions`, and the
  schema gains the two relations the 017 targeting resolution reads.

  BREAKING — a renamed table and renamed exports: `topics` → `directions`, with
  every exported symbol renamed to match. ADR-0016 §5 also names an `event_topics`
  join as following the rename; no such table exists in the shipped schema (events
  carry no direction join yet), so nothing was renamed for it.

  The rename is hand-written as a true SQL `RENAME` over the drizzle-kit diff —
  the generator offers only DROP + CREATE for a renamed table — and it renames every
  dependent constraint, index and trigger with it, so the
  retained-row lifecycle (`record_status`, [#1278](https://github.com/doctor-school/ds-platform/issues/1278)) and every existing row survive
  it; nothing is dropped and re-created.

  New: `direction_specialties` (directions ↔ the closed Минздрав nomenclature) and
  `direction_adjacency` (a DIRECTED self-relation carrying `kind` + `weight`), both
  with RESTRICTIVE foreign keys (ADR-0003) and the same lifecycle columns as every
  other retained-row table.

### Minor Changes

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

## 0.11.0

### Minor Changes

- [#1570](https://github.com/doctor-school/ds-platform/pull/1570) [`f1a6062`](https://github.com/doctor-school/ds-platform/commit/f1a606231c5c3c5ead47465023db479fb4d3b416) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-3 — the platform gains the closed Минздрав specialty reference book. A new `specialties_minzdrav` table is populated by a provenance-stamped seed from Приказ Минздрава России от 14.05.2026 № 435н (Раздел I, in force from 01.09.2026) plus the single «Другое» catch-all, and served by two public reads: `GET /v1/public/specialties` (the whole book with its own `total` — no count literal exists anywhere) and `GET /v1/public/specialties/frequent` (the ordered frequent subset the search-first catalog renders). `@ds/schemas` gains the `SpecialtyRef` / `SpecialtyBook` / `FrequentSpecialties` contracts, the `SPECIALTY_NOT_IN_BOOK` error code and the reusable `isSpecialtyBookMember` predicate; the book has no write path, and any specialty reference outside it is refused fail-closed with RFC 7807.

## 0.10.0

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

- [#1420](https://github.com/doctor-school/ds-platform/pull/1420) [`1d1be8f`](https://github.com/doctor-school/ds-platform/commit/1d1be8f5f4787214ce740eb46f4c6976112ab647) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Retained-row lifecycle: `record_status`/`deleted_at` on events, event speakers, stream config, registrations and users, all cascade FKs turned RESTRICT, and the event-edit/seed write paths now retire and restore rows instead of deleting them.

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

## 0.9.0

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

## 0.8.0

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

## 0.7.0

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

## 0.6.0

### Minor Changes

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

## 0.5.0

### Minor Changes

- [#797](https://github.com/doctor-school/ds-platform/pull/797) [`33f2156`](https://github.com/doctor-school/ds-platform/commit/33f2156dfb2da61cfd5e7657d7a158eaa25122eb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Display-name SSOT + self-scoped `SetDisplayName` endpoint (006 EARS-14/16, [#705](https://github.com/doctor-school/ds-platform/issues/705)): the `users` mirror gains a nullable `display_name` column (no backfill), the SSOT for a doctor's «Имя и фамилия» collected just-in-time at first webinar-room entry — never at registration. A new `me` module serves two `authenticated` / `doctor_guest` / `fast-path` routes: `PUT /v1/me/display-name` (`SetDisplayName` — writes the trimmed, non-empty-after-trim, ≤100-char name via the `packages/schemas` `SetDisplayNameRequest` SSOT to the caller's OWN row) and `GET /v1/me/display-name` (the caller's own `{ displayName: string | null }`). Self-only by construction — no endpoint takes a target user id, so no caller reaches another doctor's name — and the display name never enters chat payloads (chat identity stays the non-PII author tag). New schema exports: `SetDisplayNameRequestSchema`, `MyDisplayNameSchema`, `DisplayNameSchema`.

## 0.4.0

### Minor Changes

- [#775](https://github.com/doctor-school/ds-platform/pull/775) [`54c0175`](https://github.com/doctor-school/ds-platform/commit/54c01754735186fd86c6bbbbf2649c343d84c8eb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Reconcile depth (EARS-19, [#753](https://github.com/doctor-school/ds-platform/issues/753)): the mirror-sync sweep now closes the full reconciliation depth deferred by 003. It resolves mirror-vs-Zitadel divergence **Zitadel-wins** on the identity fields (`email`/`phone`/`email_verified`/`phone_verified`) while preserving the mirror-owned `role`/`id`/`created_at`, and emits an `auth.reconcile.divergence` audit event naming only the changed field names (never the values). Users removed or deactivated in Zitadel have their mirror row **soft-deleted** (new nullable `users.deactivated_at`; rows are never hard-deleted so the audit trail survives) and are not re-granted `doctor_guest`; a user that reappears active is reactivated. `deactivated_at` is a projection flag, not an authz gate. The real `listUsers()` adapter now paginates in full and throws on failure so a partial/failed enumeration can never wipe the mirror.

## 0.3.0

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

## 0.2.0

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

- [#683](https://github.com/doctor-school/ds-platform/pull/683) [`f20f1da`](https://github.com/doctor-school/ds-platform/commit/f20f1da596fce75b03c6696b968e52f95566934c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(room): 006 EARS-4 — server-authoritative heartbeat presence capture (append-only)

  While a gated doctor is in a live room with the tab visible, the client posts an
  authenticated heartbeat immediately on entry and visible resume, then every N
  seconds; the backend appends each accepted beat to a durable append-only
  Postgres table — the durable basis for the per-doctor sponsor minutes (feature
  006, EARS-4; realizes US-3).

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
    doctor-facing affordance): it POSTs a beat immediately on entry and visible
    resume, then every N seconds — N from `RoomConfig.heartbeatIntervalSeconds`
    (server config, default 60 s) — while the tab is the visible, active tab (Page
    Visibility API); a backgrounded tab (`document.hidden`) emits none.

  Cadence N is server config, parameterized downstream: the per-doctor
  minute derivation + concurrent-tab coalescing is EARS-5 ([#581](https://github.com/doctor-school/ds-platform/issues/581)), room-close
  refusal is EARS-7 ([#583](https://github.com/doctor-school/ds-platform/issues/583)), chat is EARS-3 ([#579](https://github.com/doctor-school/ds-platform/issues/579)). The 006↔007 lifecycle seam
  (live/ended driven by seeded events until 007 lands) is unchanged.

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
