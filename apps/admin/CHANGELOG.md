# @ds/admin

## 3.1.0

### Minor Changes

- [#4319](https://github.com/doctor-school/ds-platform/pull/4319) [`7c69aa0`](https://github.com/doctor-school/ds-platform/commit/7c69aa082318b3513ec5b711ff16bda37b747137) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-14 ([#4305](https://github.com/doctor-school/ds-platform/issues/4305)): `GET /v1/admin/events` sorts by one column (`sort` = `startsAt` | `title` | `school` | `state`, `dir` = `asc` | `desc`) and filters by lifecycle `state` and a Moscow-day start period (`startsFrom` / `startsTo`, inclusive); the `q` search also matches the school. A query without `sort` keeps the alphabetical title order the pickers read, and the query stays strict.

  The admin «Мероприятия» list runs on the shared admin list: it opens newest start date first, sorts by «Название», «Школа / серия», «Дата и время (МСК)» or «Статус» in either direction, filters instantly by the search, the state and a «Дата проведения» period as removable chips with «Сбросить всё», keeps the whole view in the address, opens an event from its row, and shows record cards with a «Сортировка» select on a phone.

  An address search longer than the route's 160 characters opens as its first 160 characters instead of no search.

- [#4344](https://github.com/doctor-school/ds-platform/pull/4344) [`b023c1e`](https://github.com/doctor-school/ds-platform/commit/b023c1eac43a77fd9c59bbc457571bdf204718ad) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-15 / EARS-16 ([#1749](https://github.com/doctor-school/ds-platform/issues/1749), [#1750](https://github.com/doctor-school/ds-platform/issues/1750)): the admin event page shows the event's own lifecycle as a graph above the lifecycle actions — «Черновик → Опубликовано → В эфире → Завершено → Скрыто» for a platform event, «Скрыто ⇄ Архивировано» for an архивный эфир — with passed states marked done, the current one emphasised and the later ones muted, and under every state's name one sentence on who sees the event in it and where. A lifecycle button no longer applies on the first click and opens no modal: it turns in place into its confirm with «Отмена» beside it, the other actions hidden, and the text above them says «Статус сменится: Опубликовано → В эфире.», what follows, and «Вернуть предыдущий статус будет нельзя.» for a one-way move; a refusal still shows in the lifecycle alert.

  `@ds/design-system` adds the generic `LifecycleStepper` block (`steps` of `{ key, label, description? }`, `currentKey`, `linear` / `pair`).

- [#4530](https://github.com/doctor-school/ds-platform/pull/4530) [`d816416`](https://github.com/doctor-school/ds-platform/commit/d8164169be9d777fe8360709d08422d8d6359e47) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-18 ([#4428](https://github.com/doctor-school/ds-platform/issues/4428)): the admin lifecycle bar of a draft or published `platform` event offers «Отменить мероприятие» beside the forward action. It opens the EARS-16 inline confirm with «Статус сменится: … → Отменено.», the no-return line, a required «Причина отмены» select (Перенос / Решение партнёра / Спикер / Иное) and an optional «Текст для зрителей» with its «N из 1000 символов» counter; the confirm stays disabled until a category is picked, and it sends one `CancelEvent` with the category and the trimmed text. A cancelled event's page shows the lifecycle graph ending on «Отменено» after the state it left, no edit and no stream form, and a read-only «Отмена мероприятия» card (category, text or «Не указан», replacement or «Не назначена»). The cancel action is offered only to the platform administrator, who alone may run it.

  `@ds/api`: an edit of a terminal event is refused with a 409 message that names the event's actual state (`cancelled`), not «hidden».

- [#4488](https://github.com/doctor-school/ds-platform/pull/4488) [`1cc3ec8`](https://github.com/doctor-school/ds-platform/commit/1cc3ec8f8814b94ffbe4766041300466122b5ccb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-19 ([#4429](https://github.com/doctor-school/ds-platform/issues/4429)): a start change committed by `UpdateEvent` is recorded in the same transaction — one `event.rescheduled` audit row with the previous and the new instant on a `published` event, one `event.date_corrected` row on a `live` / `ended` event, nothing on a `draft` or when the start equals the stored one (so a retried edit records nothing twice). The reschedule letter to registrants is EARS-20 ([#4430](https://github.com/doctor-school/ds-platform/issues/4430)).

  The admin edit form states under the date field «Записавшимся придёт письмо о новой дате.» while the start of a published event differs from the stored one.

- [#4445](https://github.com/doctor-school/ds-platform/pull/4445) [`2c6b386`](https://github.com/doctor-school/ds-platform/commit/2c6b386ec31fe60f214ee05502cd6089acd292c9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-22 ([#4432](https://github.com/doctor-school/ds-platform/issues/4432)): `POST /v1/admin/events/:id/copy` (`Idempotency-Key`) copies an event in any state of either machine into a new `platform` `draft` with the start the operator entered: the authored fields, classification, display flags, the active expert / project / direction links, the program-committee grants and the program PDF under a new key are copied; registrations, recordings, stream config, seats, the readiness date, the cancellation and the event-registrar grant are not. A retired kind refuses the copy with nothing written; one `event.copied` audit row names the source.

  The admin event page gets «Копировать» beside the state badge: an inline form asks for the copy's date and time (МСК), refuses an empty start, and on success opens the new draft.

- [#4528](https://github.com/doctor-school/ds-platform/pull/4528) [`24e940f`](https://github.com/doctor-school/ds-platform/commit/24e940f36a1ee46b00902dd3dfc011dc5395f701) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-23 ([#4433](https://github.com/doctor-school/ds-platform/issues/4433)): `CopyEvent` accepts `asReplacement: true` for a `cancelled` source. Under the source's `If-Match` (428 absent, 412 stale), the same transaction that creates the copy points the cancelled event's replacement at it (a later replacement copy re-points it) and appends one `event.replacement_marked` row on the cancelled event. A source that is not cancelled is refused with 409 `EVENT_NOT_CANCELLED` and nothing written.

  On a cancelled event the admin «Копировать» form offers «Это замена отменённого мероприятия»; checked, the copy is marked as the replacement.

- [#5136](https://github.com/doctor-school/ds-platform/pull/5136) [`3d9502c`](https://github.com/doctor-school/ds-platform/commit/3d9502c7511ecfc6be80f9bed831106eea990bd1) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 007 EARS-25 ([#1719](https://github.com/doctor-school/ds-platform/issues/1719), [#1720](https://github.com/doctor-school/ds-platform/issues/1720)): saving an event and its stream config requires the `If-Match` of the version it was read at — 428 without it, 412 when it is unusable or outdated, the 409 of the state first — so one administrator's save never silently replaces another's, and a refused save leaves no uploaded programme file behind. The admin forms send the version they were rendered from, say in Russian that nothing was saved, keep the input and offer the current data; an event whose state allows no edit shows its data read-only with the reason. `@ds/schemas` exports `isEventEditable` and `isStreamConfigurable`.

  012 EARS-7 ([#1978](https://github.com/doctor-school/ds-platform/issues/1978)): a refused expert link keeps the dialog, the role and the position; a taken position is said at its field.

- [#4836](https://github.com/doctor-school/ds-platform/pull/4836) [`e782e24`](https://github.com/doctor-school/ds-platform/commit/e782e24b5ed9144c2c8139b35fccd42c04703339) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-13/14 ([#1295](https://github.com/doctor-school/ds-platform/issues/1295), [#1296](https://github.com/doctor-school/ds-platform/issues/1296), [#1977](https://github.com/doctor-school/ds-platform/issues/1977)): an expert is withdrawn and restored through the lifecycle-impact preview. New `GET /v1/admin/experts/:id/lifecycle-impact` and `POST /v1/admin/experts/:id/retire|restore` (If-Match + `Lifecycle-Impact-Token`; a moved world answers 412 `LIFECYCLE_IMPACT_STALE`). The sole curator of a published project is refused with 409 `PUBLISHED_PROJECT_REQUIRES_CURATOR` naming the projects; a content-removed expert is never restored. The preview gets the row kinds `material` and `lesson` and lists a project only when it has a public page. A new project link and a curator handover on a draft project refuse a retired expert. In a lesson's interactive series an expert who is not published, a restored draft included, reads without name and photo; a series write and a lesson publish claim the experts they name. In the admin, the expert «Публикация» tab offers «Снять с публикации» / «Вернуть». The shared confirmation dialog now asserts the version its preview was read at, so a record edited in another tab no longer refuses every later confirm. A preview the api refuses (a 4xx) is never retried: the dialog closes with that refusal and the page re-reads the record, so the status and the offered action are the server's, while an unsaved edit stays. The expert preview lists event links last.

- [#4662](https://github.com/doctor-school/ds-platform/pull/4662) [`8b61bb0`](https://github.com/doctor-school/ds-platform/commit/8b61bb01472f9ff282a108a2b410b9dc6b33b47d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-13/14, 030 EARS-4/7 ([#4656](https://github.com/doctor-school/ds-platform/issues/4656)): a project is withdrawn and restored through the lifecycle-impact preview. New `GET /v1/admin/projects/:id/lifecycle-impact` and `POST /v1/admin/projects/:id/retire|restore` (If-Match + `Lifecycle-Impact-Token`; retire keeps every link and result, restore returns the same row as a draft). The project-organisation link's retire/restore now require the same preview token (428 without it, 412 `LIFECYCLE_IMPACT_STALE` on a moved world). In the admin, the project «Публикация» tab offers «Снять с публикации» / «Вернуть», and the «Организации» panel's «Снять связь» / «Вернуть связь» open the same confirmation listing the affected public rows.

- [#4315](https://github.com/doctor-school/ds-platform/pull/4315) [`a2c54eb`](https://github.com/doctor-school/ds-platform/commit/a2c54eba0a7581171811371aa90f5d9967962db4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-31: an expert's link to an event carries a required programme role `speaker | moderator` («Докладчик» / «Модератор»); the link's `role` becomes an optional caption, and the public speaker item carries it or `null`. The forward migration gives every existing link `speaker` and keeps every caption.

  Admin: the «Привязать эксперта к мероприятию» dialog and its edit choose «Роль» from «Докладчик» / «Модератор» (no free text, nothing preselected), and the old role box becomes the optional «Подпись спикера», shown above the name; each link card shows both.

- [#4313](https://github.com/doctor-school/ds-platform/pull/4313) [`4349d38`](https://github.com/doctor-school/ds-platform/commit/4349d38b8190ef7f5807fc2c90779570549a1886) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-1 / EARS-2 / EARS-27 / EARS-28 ([#4282](https://github.com/doctor-school/ds-platform/issues/4282)): a module's club and the module reward. `PATCH /v1/admin/learning/modules/{id}` takes `clubEventId` (a live 020 event, `null` turns the club off; an unknown or removed event is refused naming the field) and the admin module read carries `clubEventId` with the event's title and start. The 024 rule setting `module.reward` (`points` | `document` | `both`, platform default `points`) is set at the course and the module layers through the existing rules endpoints; on a published course its change takes `learning_rules_editor`. Migration 0079 adds `learning_modules.club_event_id` and the platform seed value. In the admin the course editor picks, shows (title and Moscow start), changes and clears each module's club through the events picker, and the rules editor offers «Награда за модуль» as a choice («Баллы», «Документ», «Баллы и документ») at the course and module scopes.

- [#4278](https://github.com/doctor-school/ds-platform/pull/4278) [`40352e8`](https://github.com/doctor-school/ds-platform/commit/40352e8b68517e820c010f3e986af0039470cb06) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-26 / EARS-27 / EARS-28 ([#4018](https://github.com/doctor-school/ds-platform/issues/4018)): the school → course → module structure editor. Staff create a school by direction, leading expert and project, edit its data (facts up to four, «скоро», community, mentoring and internship offers), publish or unpublish it and order its courses; in a course they edit its data and partner, rename and order its modules and publish it once it holds a published lesson. New admin endpoints under the existing envelope: `PATCH /v1/admin/learning/schools/{id}`, `POST …/schools/{id}/publish|unpublish`, `PUT …/schools/{id}/course-order`, `PATCH …/courses/{id}`, `PUT …/courses/{id}/module-order`, `PATCH …/modules/{id}`.

  A school republished while it already has a published course sends its pending «first course open» notices once (023 EARS-7).

- [#4354](https://github.com/doctor-school/ds-platform/pull/4354) [`cd07013`](https://github.com/doctor-school/ds-platform/commit/cd07013b07dddeeef9a5c0ab1cf13e897ff8fcd2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-28 / EARS-32 / EARS-4 ([#4272](https://github.com/doctor-school/ds-platform/issues/4272)): the admin test editor authors every question format. Per question, staff pick the format («Один верный ответ», «Несколько верных ответов», «Верно или неверно», «Расставить по порядку», «Сопоставить пары», «Выбор по картинке») and fill an optional context line, the text, an optional explanation and the format's own fields; the API's field errors show on their fields in words. An existing test is edited in place («Изменить вопросы»), and a saved image-choice question takes its image with alt text from the step row, showing «нужна картинка» until then. Until the doctor storefront renders the new formats, publishing a lesson whose test holds a format other than `choice` is refused with `409 PUBLISH_REQUIREMENTS_NOT_MET`, naming each such question («формат пока не показывается врачам»). The golden seed no longer writes learning status rows for a draft lesson.

- [#4837](https://github.com/doctor-school/ds-platform/pull/4837) [`e671d42`](https://github.com/doctor-school/ds-platform/commit/e671d42a3993cf4903b5e430a274a9b3c63c0661) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-2 / EARS-4 / EARS-10 / EARS-13 / EARS-16 / EARS-28 / EARS-31 ([#4013](https://github.com/doctor-school/ds-platform/issues/4013)): two step types of a lesson — `microlearning` (1…30 cards, each with an optional illustration) and `clinical-case` (1…20 stages, each with an optional question).

  Server. `POST` / `PATCH /v1/admin/learning/steps` take the two payloads; the ids of cards, stages and options are the server's. `PUT` / `DELETE /v1/admin/learning/steps/{id}/cards/{cardId}/image` store and release a card's illustration: an upload is refused before its body is read when the step cannot take it, and names the file as the refused field. The doctor's facts gain `card-viewed`, `case-answered` (the first answer stands) and `case-end` (refused while a question has no answer). Every step read carries `reader`, an opaque value of the person it was made for; a fact may send it back as the optional `reader` and is refused with `409 LEARNING_READER_CHANGED` when another person has signed in since. Publishing a lesson again keeps what a doctor had finished when a card or a question was added. The golden seed holds the course `golden-course-content-steps`.

  The doctor reads a card at a time, and walks a case a stage at a time and past a question only once the answer is stored. At the first report refused because another person has signed in or the session ended, the step of any type stops and reports nothing more, a playing Kinescope or Rutube video is paused, and one alert says which of the two happened and offers a reload; nothing is read for the new person before it, and the progress of the previous person is never counted for another. For that pause `RecordingPlayer` gains `controlRef` with `pause()` and `@ds/room` `providerPauseCommand`.

  Staff compose the two types on the admin lesson screen: they order cards and stages and upload an illustration. A refused save keeps what was typed, and a save over another window's change warns first.

- [#4419](https://github.com/doctor-school/ds-platform/pull/4419) [`014853a`](https://github.com/doctor-school/ds-platform/commit/014853a9bbcd231d855fbd9a9c53ac99ba0be27f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-28 / EARS-19 ([#4014](https://github.com/doctor-school/ds-platform/issues/4014)): staff set a question's corrective step in the admin test editor. Each question has «Разбор при ошибке» listing the course's steps by module › lesson, with «Без разбора» as the empty choice; the pick is saved and read back on edit. The API accepts `correctiveStepId` on every question format only for a live step of the same course other than the test itself, otherwise it refuses with a field error on `payload.questions.<i>.correctiveStepId` and nothing changes; the admin lesson read carries `courseSteps` for the picker. A doctor who answers that question wrong sees «Разбор по этой ошибке» with «Посмотреть разбор» leading to the step.

- [#4884](https://github.com/doctor-school/ds-platform/pull/4884) [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-59/60/61 ([#4839](https://github.com/doctor-school/ds-platform/issues/4839)): the screens of the events in a lesson. The course path of the doctor storefront shows a lesson's events after its last step: a calendar leaf on a branch beside the line, the kind, weekday and time, the title in at most three lines and the state, or «Вы записаны». It links to the event page, carries no lock, and «Начать курс» / «Продолжить» still point at a step. Every step screen of such a lesson, a locked one and a guest's included, shows «Событие к уроку» / «События к уроку» with the card of the events feed, through the new `@ds/events-storefront/event-cards`. On the admin lesson screen staff add events through the event picker, whose options name the date and the state, put them in order and remove them, on a draft and on a published lesson alike; each event says whether doctors see it and why not, and a refused choice says why on the field until another is picked. `Link` of `@ds/design-system` gains the variant `title`: a title of at most three lines, underlined on each.

- [#4949](https://github.com/doctor-school/ds-platform/pull/4949) [`a7f0966`](https://github.com/doctor-school/ds-platform/commit/a7f0966240c116ef078743fc831a8574d5395359) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-62…EARS-65 ([#4880](https://github.com/doctor-school/ds-platform/issues/4880)): an event of a lesson can be required, and a course that has required events is done only when the doctor took part in each, in its replacement or in its substitute; lessons, steps and their unlocks do not depend on it. On the course path a required event stands on the line itself with «Участие обязательно», «Вы участвовали» or «Участие не отмечено»; the step screen says the same above the event's card, and when only required events are left the course says so. In the admin the lesson's event section sets the participation, names a substitute, marks a doctor by hand and shows which events need action. In the API staff set the participation and a substitute with `PATCH /v1/admin/learning/lesson-events/:id` (or on add), see how many doctors a change affects with `POST …/lessons/:id/events/preview` and choose whether earned completions stay, and record participation by the account's email with `POST …/lesson-events/:id/marks`. On a course that was ever published a change of requirements needs `learning_rules_editor`. The admin lesson read names the required events that need action and why. The course path and the lesson read carry `attendance`, `awaitingReplacement` and `hasSubstitute` on a required event, and the path carries `requiredEventsLeft` when only required events are left. A course completed earlier stays completed unless the staff member chose otherwise, also when the doctor finishes it while the change is being saved. A required event counts from the first publish of its lesson on, also while the lesson is unpublished for an edit: unpublishing and publishing it again completes no course for a doctor who did not take part, and while it is unpublished its requirements cannot be changed. The admin lesson read carries `requirementsInForce`. A change, a publish, an attendance mark or the end of an event that waits too long for another change answers `503 RESOURCE_BUSY` instead of a 500, and the admin says to repeat it. Migration `0102_4880_required_events` adds `learning_lesson_events.substitute_for_id`, `learning_lessons.first_published_at` (filled for the lessons published now), the subject of a rule change and an index on the replacement marks of `audit_ledger`.

- [#4926](https://github.com/doctor-school/ds-platform/pull/4926) [`76adeca`](https://github.com/doctor-school/ds-platform/commit/76adeca3ac5a1ab227f78a284e78c74e66f64f2e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-3, EARS-63 ([#4198](https://github.com/doctor-school/ds-platform/issues/4198)): attendance of an event becomes a learning fact. A `present` mark (044) and the end of an event with the doctor's share of room presence (006) write `event-attended` for any event and `club-attended` for every module whose club the event is, so a module's club can count toward its completion; clearing the last mark takes the credit back, and points already accrued stay. Setting a module's club to an event already attended credits its participants. The new setting `club.onlinePresenceShare` (70 % on the platform, set at a course or a module) is compared at evaluation and shown in the admin rules editor as «Участие онлайн засчитывается от». Migration `0101_4198_event_attendance_facts` seeds the setting and writes the facts of attendance recorded earlier.

- [#4529](https://github.com/doctor-school/ds-platform/pull/4529) [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-42 ([#4517](https://github.com/doctor-school/ds-platform/issues/4517)): the lesson composition screen edits an `interactive-series` step. The new-step form takes the choice heading, the prompt line and two to four options, each with an expert picked through the 012 registry search (`GET /v1/admin/experts`) and its approach; a saved series shows each picked expert's name and photo from the registry record, edits, reorders, adds and removes options, sets the intro's and each branch's video source with its media length through the part-source endpoint, and previews the step with the doctor's own `SeriesBody` (recording no fact). A fifth option, a removal below two, a removal on a published lesson or of an option a doctor has played, and an addition on a published lesson are unavailable with their reason; a refused write and a refused publish name each series field in words. The admin step read gains `playedPartIds` (the series parts any doctor holds a fact on). The editor shows the published-lesson add refusal (`409 INVALID_TRANSITION`) as unavailable before the write. On a published lesson an option switched to an expert that is not publishable (unpublished, retired or without a photo) is refused with a field error naming that expert; the choice heading, the prompt line and every part's video source stay editable there.

- [#4581](https://github.com/doctor-school/ds-platform/pull/4581) [`752ae8f`](https://github.com/doctor-school/ds-platform/commit/752ae8f6292c7b92962be27872389b63a3e96f14) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-44…53 ([#4574](https://github.com/doctor-school/ds-platform/issues/4574)): lesson video on Kinescope. Staff upload a lesson video right on the lesson composition screen and in every series part: the browser sends the file in 16 MiB parts straight into the private DS bucket with its own uploaded share, the API completes the upload and hands the master to Kinescope, and the field shows `sending`, `processing`, `done` or `error` with its reason, with «Отправить заново» for a stored master; the source becomes `kinescope` only when Kinescope reports the video done, the earlier source playing until then, and a lesson whose video is not done is refused publish. Hand-typed provider pickers no longer offer `kinescope`. The API gains the Kinescope typed client, the handoff with its deterministic duplicate rule, the Basic-auth webhook, the reconciliation sweep, the `drmAuthToken` of the doctor's step read and the `drm-auth` callback (200/403, fail-closed). On the doctor storefront a `kinescope` video step or series part plays in the Kinescope IFrame API player with that token, its `TimeUpdate` and `DurationChange` feeding the step's watched share; a player error or stall shows the player failure state and a retry re-creates the player.

- [#4785](https://github.com/doctor-school/ds-platform/pull/4785) [`0d6c948`](https://github.com/doctor-school/ds-platform/commit/0d6c9483e85cac3b3f9870a5e02344bbd9c0d67b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-2 / EARS-16 / EARS-23 / EARS-28 ([#4013](https://github.com/doctor-school/ds-platform/issues/4013)): the partner of a download step, the lesson rating and the feedback on a partner's step, on the server. `POST` / `PATCH /v1/admin/learning/steps` take `partnerOrganisationId` (a live 032 organisation) on a `download` step and refuse it on any other type; the doctor step read carries `partner` (`{ name }`, the name `null` while the registry does not show it) and `lessonRating`, and its test body `everPassed` (the doctor has passed this test at any time; a submitted attempt now keeps whether it passed under the pass mark of its moment). `PUT /v1/me/learning/lessons/{lessonId}/rating` keeps one rating of one to five stars per doctor and lesson; `POST /v1/me/learning/steps/{stepId}/feedback` stores each feedback on a partner's step under its `Idempotency-Key` (a retry stores nothing new), answers `422 LEARNING_FEEDBACK_NOT_TAKEN` on any other step and `429 LEARNING_FEEDBACK_LIMIT_REACHED` past ten feedbacks of a doctor on a step within 24 hours. Staff read a lesson's feedback at `GET /v1/admin/learning/lessons/{id}/feedback`, newest first, without the doctor. `@ds/learning/client` gains `rateLesson` and `sendFeedback` and now reads a refusal's `errorCode`, so a test that cannot be started yet says so instead of showing the general failure. The golden seed holds partner downloads, ratings and feedback at volume.

  The admin lesson screen picks the partner of a download step (the course page's picker, now one shared field that names a saved partner outside its first page) and shows a refused organisation on that field; below the steps it lists the lesson's feedback a page at a time, without the doctor.

  The doctor's step screen marks a partner's material in its header («Партнёрский материал · <partner>», without the name while the registry does not show it) and asks «Как вам урок?» under a passed exit test, on the result and on a later visit, a later failed attempt included: one to five stars, the last pick wins even when made while an earlier one is being saved, a failed send restores the stored rating and says so. `@ds/design-system` gains the `StarRating` primitive (bespoke from the canvas: the `Button` variants carry an offset cast and 16 px icons), and `FEED_CARD_COPY.partner` takes a partner without a name.

  Under a partner's material the doctor opens «Оставить отзыв о материале» in place: the form says that Doctor.School staff read the feedback and the partner gets only an anonymised summary, refuses a blank text and names the 2000-character limit once it is passed, keeps the text when a send fails or the daily limit is reached, and gives way to the thanks when it is stored. A step without a partner offers none of it.

  The problem filter the 012, 024, 025, 033 and materials routes share no longer writes a failed query's parameters to the API log: it logs the error class, the SQLSTATE, the constraint, table and column names and the stack frames. The HTTP answers are unchanged.

- [#5084](https://github.com/doctor-school/ds-platform/pull/5084) [`4b547e2`](https://github.com/doctor-school/ds-platform/commit/4b547e23a92079bd4881378b480efdf91a70844f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-20 ([#4014](https://github.com/doctor-school/ds-platform/issues/4014)): the test-out of a lesson. A doctor who knows the material passes a later lesson by its own test: where only the order holds the lesson, the course path of the doctor storefront offers «Перейти сюда — сдать тест по пропущенному», and «Начать досрочную сдачу» opens the test on its own screen `/courses/{courseSlug}/test-outs/{lessonId}`. A pass credits the lesson and every skipped step before it, and the path goes on from the next lesson; a fail changes nothing on the path and names when the next attempt opens. A guest gets the registration gate with this address as the return target.

  Staff keep the test on the lesson's composition screen; it is no step and changes no step count, duration or completion rule. It is offered only where the rules allow it (`testOut.allowed`), with the pause of `testOut.pauseMin` after a fail. In the API: `PUT` / `DELETE /v1/admin/learning/lessons/{id}/test-out` under the lesson's version, `GET /v1/me/learning/test-outs/{lessonId}`, `POST …/attempts` and `POST …/attempts/{attemptId}/submit`; the path marks such a lesson `test-out-reachable` and carries `testOut` and `testedOut`. Migration `0115_4014_test_out_tests` lets a test belong to a lesson instead of a step.

- [#4715](https://github.com/doctor-school/ds-platform/pull/4715) [`0731e61`](https://github.com/doctor-school/ds-platform/commit/0731e61b027ae12c89aa9f0201a440b9fd41cb6f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 030 EARS-4/5/7 ([#3504](https://github.com/doctor-school/ds-platform/issues/3504)): BREAKING — a project↔organisation link create now requires `roleId`. A link now carries the role the organisation plays in the project and an optional note. `POST /v1/admin/project-partners` requires `roleId` (one of the organisation's active 032 roles — otherwise 400 `VALIDATION_FAILED` on `roleId`) and takes `note` (trimmed, up to 160 characters); `PATCH` re-roles a link and edits or clears its note; the admin detail carries `roleId`, `roleTitle` and `note`. New `GET` / `PUT /v1/admin/projects/order` («Порядок показа»): every non-retired project in display order with the order's ETag; a save stores the whole order in one write under `If-Match` (stale → 412 `PRECONDITION_FAILED`), and a created or restored project goes last. Admin: the project's «Организации» tab adds and edits a link through one dialog (organisation, its role, a note, the «Инвестор проекта» mark) with every refusal on its field, and the new «Порядок показа» screen, reached from the project list, moves projects up and down and saves the whole order, refusing a stale save with «Обновить».

- [#4585](https://github.com/doctor-school/ds-platform/pull/4585) [`5c15532`](https://github.com/doctor-school/ds-platform/commit/5c15532f4a520f3925465722d4852f9e30b28761) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 030 EARS-12 / EARS-22 ([#4564](https://github.com/doctor-school/ds-platform/issues/4564)): projects gain the mark «Показывать на главной» (`projects.show_on_home boolean not null default true`, migration 0086 — every existing project and every new one starts marked). The admin project form sets and clears it under the project's `If-Match` version; `GET /v1/public/projects?onHome=true` returns only the marked public projects in catalog order and item shape (any other `onHome` value `400`); no public item carries the mark. The Academy home's «Что мы делаем» block now reads that selection, while the hero's projects count keeps reading the full catalog.

- [#4576](https://github.com/doctor-school/ds-platform/pull/4576) [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 030 EARS-21 ([#3507](https://github.com/doctor-school/ds-platform/issues/3507)): projects gain the optional free-text field «Кого ищет проект» (`projects.sought_expert`, migration 0085; trimmed, 1–120 characters, empty ⇒ `null`). The admin project form edits it, the admin project contract validates it, and `GET /v1/public/projects/{idOrSlug}` carries it as nullable `soughtExpert`.

- [#5021](https://github.com/doctor-school/ds-platform/pull/5021) [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-33 ([#5006](https://github.com/doctor-school/ds-platform/issues/5006)): the organisation form of the admin has a third checkbox, «Скрыть из каталога партнёров», off by default. It is `catalogueHidden` in the create, update and detail contracts and `organisations.catalogue_hidden` in the database (additive migration `0109_5006_catalogue_hidden`, every existing organisation stays not hidden). The names of a hidden organisation on projects and events, and the partner count, do not change.

- [#5095](https://github.com/doctor-school/ds-platform/pull/5095) [`76a7d69`](https://github.com/doctor-school/ds-platform/commit/76a7d694820ba6764341711aab83215395ec4770) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 032 EARS-4/6/7/8 ([#3493](https://github.com/doctor-school/ds-platform/issues/3493)): the tab «Публикация» of an organization has «Снять с публикации» with the list of affected records and «Вернуть»; a refused publish names the missing role and opens the form at it. «Роли организаций» retires and restores a role; a refused retire lists the organizations that hold it as links.

- [#5105](https://github.com/doctor-school/ds-platform/pull/5105) [`0414416`](https://github.com/doctor-school/ds-platform/commit/04144165b50d7087a936735b16ec392db8260092) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 032 EARS-9/10 ([#3495](https://github.com/doctor-school/ds-platform/issues/3495)): the list «Организации» is filtered by role beside the search and the status. The form of a new organization says when one with the same name or site already exists, with a link to it and «Всё равно создать».

- [#4248](https://github.com/doctor-school/ds-platform/pull/4248) [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 admin «Заявки»: the application queue list (newest first, «Вид» and «Статус» filters, outcome chips, «Команда не уведомлена» and «Персональные данные стёрты» marks, a cursor pager), the application detail with the sent fields, the applicant, the consent and the notice outcomes, «Взять в работу», «Закрыть» with «Принята» / «Отклонена», internal notes, the erasure of the applicant's personal data with its confirmation, and the reload notice when another administrator changed the application first.

- [#4320](https://github.com/doctor-school/ds-platform/pull/4320) [`09a5a9b`](https://github.com/doctor-school/ds-platform/commit/09a5a9b4e82677e928345451a76115da096e61ae) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 034 investor requests in the admin «Заявки»: the «Вид» filter and its applied chip offer them as «Инвесторы» (each kind option now carries its `filterLabel` from the kinds table), while the rows and the detail keep the kind «Инвестор»; the other kinds keep their filter text.

- [#4924](https://github.com/doctor-school/ds-platform/pull/4924) [`af1d32a`](https://github.com/doctor-school/ds-platform/commit/af1d32a7653fb42c07a7952e092f83ccc293a401) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-34 ([#4921](https://github.com/doctor-school/ds-platform/issues/4921)): attendance is marked on the days of the event whose registrants list is open. The configured congress keeps the days of `CONGRESS_SIGNUP_EVENT_DAYS`; any other event has its own Moscow calendar days, from its start to its last instant, and does not read the congress configuration. The list, the presence filter, the participant card and the mark use the same days; a day the event does not have is refused with 422 `CONGRESS_DAY_UNKNOWN`.

- [#4935](https://github.com/doctor-school/ds-platform/pull/4935) [`48cfb4f`](https://github.com/doctor-school/ds-platform/commit/48cfb4f9a16ceafb757770b56a164883fa9b14b7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-34 ([#4880](https://github.com/doctor-school/ds-platform/issues/4880)): staff can clear an attendance mark on a day the event no longer has. After an event is moved, the registrants list and the participant card show the marks that stand on its former days (`former: true`), and `PUT …/attendance/:day { present: false }` clears them; clearing the last standing mark withdraws the learning attendance facts. The participant card keeps a cleared former day in its history of marks. A mark still cannot be set on such a day (422 `CONGRESS_DAY_UNKNOWN`).

- [#4107](https://github.com/doctor-school/ds-platform/pull/4107) [`c092e97`](https://github.com/doctor-school/ds-platform/commit/c092e976573859a4f038cecba5e536d9c280805f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-32: «Публикации» of a feed source — list its posts, hide one from the Academy rail and return it.

- [#4228](https://github.com/doctor-school/ds-platform/pull/4228) [`337781d`](https://github.com/doctor-school/ds-platform/commit/337781deec3fa39a22bf0c7e56fbc273b65e3378) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 slice 3 (EARS-38, 44, 47, 52): VK on «Источники» and «Публикации» — the platform «VK» with «Адрес сообщества» and its field errors, VK sources listed as `vk.com/<имя>` with the six VK check reasons, the month's VK call line (a warning from 8 000), and on «Публикации» the kind of each entry, «Удалён в VK», «Открыть в VK ↗» and the VK note.

- [#5013](https://github.com/doctor-school/ds-platform/pull/5013) [`b8c6527`](https://github.com/doctor-school/ds-platform/commit/b8c6527a85019e0ce83e2bceccf81d035dad23c8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 051 ([#4979](https://github.com/doctor-school/ds-platform/issues/4979)): the admin section «Что умеет платформа», open to every staff role. A colleague searches the questions in their own words, narrows them by status, place and topic, and opens the answer in its row; the address keeps the whole view, and a question without an answer is copied for the team chat. The browser receives the records without their sources.

  `DisclosureSummary` takes `variant="text"`, a line of text that opens its content under it. `DataTable` takes `rowAlign="first-line"` for a record that opens inside its row, and an inert record title is now a block element. The search and text fields of `FilterBar` no longer lose typed letters in a list that trims its query or shows it late, and an outside change (a removed chip, «Сбросить всё») cancels a text whose pause has not ended.

- [#5062](https://github.com/doctor-school/ds-platform/pull/5062) [`94e86cd`](https://github.com/doctor-school/ds-platform/commit/94e86cd43a44d16a9941d5eb8ce084d2462873ca) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 052 EARS-1 to EARS-4, EARS-12 and EARS-13 ([#5025](https://github.com/doctor-school/ds-platform/issues/5025)): polls of a live event, prepared and run by staff. Migration 0112 adds `event_polls`, `event_poll_options`, `event_poll_votes` and `event_poll_vote_options`. New `/v1/admin/events/{id}/polls` endpoints for a platform admin and a broadcast director create, change, delete, open and close a poll; one poll is open at a time, and it closes by hand, at its deadline or with the broadcast. Copying an event copies its polls as drafts. The event card in the admin gains the «Опросы» tab with the drafts, the time left and the results, read again every 3 seconds while a poll is open. Polls are off until `ROOM_POLLS_ENABLED=true`: the tab is then absent and no poll can be opened.

- [#5162](https://github.com/doctor-school/ds-platform/pull/5162) [`ced3233`](https://github.com/doctor-school/ds-platform/commit/ced32333bb46d87eb82b5cb6b5a0f580072856af) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 052 EARS-14 ([#5028](https://github.com/doctor-school/ds-platform/issues/5028)): polls in the broadcast room are available in production. The setting `ROOM_POLLS_ENABLED` is gone and an environment that still has it is not affected. The staff list of the polls no longer has `enabled`, and the refusal `polls-disabled` no longer exists: the event card offers the «Опросы» tab for every platform event.

- [#2757](https://github.com/doctor-school/ds-platform/pull/2757) [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress roster sort in admin (044 EARS-22/EARS-37, owner Stage-A pick S1). `DataTable` gains an opt-in server-sort API: a column (or the record column) declares `sortKey`, the table is controlled through `sort` + `onSortChange`, and a sortable header renders as a `<button>` inside `<th aria-sort>` with an always-visible muted double arrow and, on the active column, a single direction arrow in the `primary-action` accent; the active column's body cells are shaded with the new semantic token `table-sorted` (neutral.50 light / neutral.925 dark); a column's optional `headerDetail` renders as a smaller second header line; the sort button follows the column alignment; below `md` `sortSelect` renders a «Сортировка» select over the record cards. With `defaultSort` a header is the tri-state cycle — ascending, descending, back to the default order — and `sortActionLabel` puts what the next click does on its `title`; `TableRow` drops its `transition-colors`, so every DS table's hover / pressed row tint is instant, and the sorted cells carry no transition either — a hovered row's sorted cell repaints in the same frame as the row. Tables without `sortKey` are unchanged. `AdminDataList` carries an optional `sort` in its query state (a sort change resets to page 1). The roster sorts by ФИО, специальность, город, телефон and дата регистрации, and by «Присутствие» for the chosen congress day (header «Присутствие» over «день ДД.ММ»); the sort lives in the address (`?sort=&dir=`) and defaults to registration date ascending (a third header click, or the «По умолчанию — …» option, returns to it and clears the address) — an address sort the screen cannot honour (presence after a reload drops the day) is rewritten to the default.

- [#2809](https://github.com/doctor-school/ds-platform/pull/2809) [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-23 — the congress roster's «Все фильтры» (owner layout F1): `FilterBar` gains an opt-in `moreFilters` toggle (applied-count badge, open/closed caret) expanding a filter panel inside the same bar, plus `FilterBarTextField` on the bar's debounce and a `count` `Badge` variant. The admin roster filters by ФИО, место работы, город, регион, телефон, email, специальность, статус письма and a registration date range — city, region and specialty through searchable selectors — each applied filter a chip, all in the address and composing with search, presence and sort.

- [#2851](https://github.com/doctor-school/ds-platform/pull/2851) [`d343086`](https://github.com/doctor-school/ds-platform/commit/d34308684b0abd775bd38a6d79f8535a19d3ca53) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-31 — the congress roster shows the «Возможный дубль» label under the ФИО of each row whose contact phone matches another registration (the same label the participant card shows; no new column), and the «Все фильтры» panel gains a «Возможный дубль» select (Любой / Да / Нет) that narrows the roster server-side, as a chip in the address that survives a reload ([#2328](https://github.com/doctor-school/ds-platform/issues/2328)).

- [#2724](https://github.com/doctor-school/ds-platform/pull/2724) [`0583ccd`](https://github.com/doctor-school/ds-platform/commit/0583ccd4b5b891b3da03650f5a6c367d2fc02e47) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 046 programme committee in the admin ([#2437](https://github.com/doctor-school/ds-platform/issues/2437)): a committee member's admin is the «Заявки» registry of each bound event — filters by kind, status, sent dates and submitter, title/author search, server-side sort — with the submission card in a side panel and the «Решение» block (allowed transitions only, a comment required for «Отклонена» and «На доработке»); the platform administrator sees «Заявки» and «Настройки приёма» per event and alone can extend a revision deadline in the card. Status and kind labels come from `@ds/congress-submissions`, the author cabinet's source.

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

- [#5248](https://github.com/doctor-school/ds-platform/pull/5248) [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 007 EARS-14, EARS-22, EARS-26, EARS-28 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547)): the event form asks an in-person event for its city, by search in the settlement book or typed with a time zone, reads the typed start by the clock of that city and shows the same moment by Moscow time below. Another city keeps the hours; the form says so and warns about the letter «о новом времени» when the moment changes. The zone of a typed city is found by country, region or city, and a new city name asks to check the zone it kept. The list, the event page, the copy form and the other event headings print the time with its label.

- [#5137](https://github.com/doctor-school/ds-platform/pull/5137) [`8b3abd4`](https://github.com/doctor-school/ds-platform/commit/8b3abd4e224326a56958b0e8fb3a49f8465b1f3d) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#2612](https://github.com/doctor-school/ds-platform/issues/2612) (ADR-0016 design §2.17): an event of the audience `doctors` names its specialties by an ordered link to the closed Минздрав book, one of them primary, instead of typed text. Migration 0119 adds `event_specialties` and carries the texts of the events for doctors: by name or code, `Orthobiology` as «Травматология и ортопедия»; a text with no match stays in `events.specialties` and is reported by a WARNING with the event id. The doctor's feed, month grid and counts, «Идёт сейчас», the specialty feed and the split of the sign-ups take an event by this link or by its directions, so nothing visible before disappears. An event of the audience `experts` keeps its text labels, now «Для кого» in the form.

  `specialtyLinks` is new in `CreateEventRequestSchema`, `UpdateEventRequestSchema`, `LegacyBroadcastCreateBodySchema` and `EventAdminDetailSchema`. `specialties` of the public reads keeps its shape.

  **Breaking (`@ds/api`):** the admin event writes refuse a non-empty `specialties` on an event for `doctors` with a 400 on that field.

- [#2797](https://github.com/doctor-school/ds-platform/pull/2797) [`0d8d973`](https://github.com/doctor-school/ds-platform/commit/0d8d973b1e42c3ec60635d8856c1f65dc2085265) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-29/36, 046 EARS-28 ([#2770](https://github.com/doctor-school/ds-platform/issues/2770)): the admin shows every congress contact phone in one format built from its normalised E.164 value — a Russian number as `+7 (XXX) XXX-XX-XX`, any other as plain `+<digits>` — in the roster, the participant card and the 046 submission card, so one number typed two ways never reads two ways. The typed phone stays stored but is no longer displayed.

  **Breaking (`@ds/api`, `@ds/schemas`):** changed field semantics — `phone` on `CongressRosterRow`, `CongressParticipantCard` and `CongressSubmissionCard.submitter` now carries the normalised E.164 value instead of the phone exactly as typed (field names and shapes unchanged). `@ds/schemas` also adds `formatContactPhone`. `@ds/admin` (minor): the three surfaces render the phone through it.

- [#2921](https://github.com/doctor-school/ds-platform/pull/2921) [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff access (047 EARS-1…EARS-6, EARS-8): a platform administrator gets the «Доступы» section — the list of everyone with admin access (ФИО, почта, роль, мероприятие) with search and paging, and «Выдать доступ»: email, ФИО, role and, for a congress role, the event. A new account gets a temporary password shown once with «Скопировать»; an existing account gets the role added; every refusal shows at the form with the input kept. When the operator's second factor is older than the step-up window, the grant opens the existing code screen in re-verify mode and, after the code, returns to «Доступы» and sends the grant again with the entered values — only for the same admin session, only after the code was confirmed, and within 10 minutes; sign-out clears a pending grant. An email several accounts share is refused with «Этой почте соответствует несколько учётных записей. Выдача не выполнена — обратитесь к разработчикам.». Congress registrars and the programme committee do not see the section.

- [#2953](https://github.com/doctor-school/ds-platform/pull/2953) [`8735745`](https://github.com/doctor-school/ds-platform/commit/8735745144c3cee0815777dd4f72cce6d331e3e0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff access revocation (047 EARS-7, EARS-8): every «Доступы» row gets «Отозвать», which opens the confirmation «Отозвать доступ: <ФИО> — <роль>?» naming the event for a congress role. On success the row disappears and the person's open admin session ends; when the revocation fails the dialog stays open with the reason and «Повторить»; the caller's own platform-administrator role is refused by name. A second factor older than the step-up window sends the revocation through the code screen and back to «Доступы», where it is sent once. The data provider now accepts a `204 No Content` answer to an admin command.

- [#3426](https://github.com/doctor-school/ds-platform/pull/3426) [`0614f2c`](https://github.com/doctor-school/ds-platform/commit/0614f2c6ac5c52fe7b7b107505c0fdcf2cd29d1b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The room, the «Идёт сейчас» strip and the admin event editor follow the withheld live participant count (006 EARS-19, 019 EARS-30, 007 EARS-13, [#2911](https://github.com/doctor-school/ds-platform/issues/2911)). `@ds/room`: the presence context holds `number | null` — `RoomPresenceProvider.initialCount`, `usePresenceCount()` and `usePresenceCountSetter()` now take/return `number | null` (breaking for consumers of those exports); a `null` count renders no header «N врачей в комнате» and no chat-heading « · N», a heartbeat ack carrying `null` drops the shown count, and the room's Centrifugo handler applies a `presence-count` message arriving on the staff-only `chat.staffChannel` (and nothing else from that channel). `@ds/events-storefront`: a strip whose `presenceCount` is `null` carries no «N в комнате» segment. `@ds/admin`: the event form gains the checkbox «Показывать зрителям число участников» (default off, not offered on an архивный эфир create), sent on create and update and pre-filled on edit.

- [#2922](https://github.com/doctor-school/ds-platform/pull/2922) [`6040122`](https://github.com/doctor-school/ds-platform/commit/6040122fdbe6d98643612e1a3ad851b0861257a0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - An event can hide its registrant count (007 EARS-12, 019 EARS-19, [#2913](https://github.com/doctor-school/ds-platform/issues/2913)). Migration `0048` adds `events.hide_sign_up_count boolean not null default false` (every existing event keeps showing its count). `CreateEvent` accepts `hideSignUpCount` (default `false`), `UpdateEvent` sets it only when the key is present, and `EventAdminDetail` returns its state — no admin read carries the count itself. While it is on, every public card read serves `signUpCount: null` and does not count the event at all: the Academy listing (`UpcomingBroadcastCardSchema`, upcoming and past, and the bare `/v1/public/events` read) and the doctor feed that the 018 nearest-events block also reads (`DoctorEventCardSchema`). Breaking: both `signUpCount` fields are now `number | null`; the `events-storefront` card model follows, and a `null` count hands the shared card no count line and no label.

- [#3482](https://github.com/doctor-school/ds-platform/pull/3482) [`ee5f0d5`](https://github.com/doctor-school/ds-platform/commit/ee5f0d5cc4b86a1e6dc45722ff88cc03cf690dd5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The colleagues' sign-up count is hidden by default on every event (007 EARS-12, 019 EARS-19, [#3479](https://github.com/doctor-school/ds-platform/issues/3479)). Migration `0053` sets `events.hide_sign_up_count` to `default true` and back-fills `true` on every existing event, so every public read (doctor feed and month read, 018 nearest-events block, Academy listing, 020 event page) serves `signUpCount: null` / `signUps: null` until an operator turns «Скрыть число записавшихся» off for that event. `CreateEventRequest.hideSignUpCount` now defaults to `true` when omitted; `UpdateEvent` is unchanged. `@ds/admin`: the event create form starts «Скрыть число записавшихся» ticked; the edit form keeps showing the event's own state.

- [#3543](https://github.com/doctor-school/ds-platform/pull/3543) [`fb38777`](https://github.com/doctor-school/ds-platform/commit/fb387779501473a8c19f1aaf19272b4b4bc3962e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Organisation registry (032, [#3492](https://github.com/doctor-school/ds-platform/issues/3492)): migration 0054 renames the partner registry to `organisations` / `project_organisations` with every id, slug, state and link kept, adds the organisation-role reference book (Инвестор, Клиническая площадка, Образовательный лицензиат) and gives every absorbed partner the investor role. The admin API moves to `/v1/admin/organisations` and gains a description, two public display rules and a role set; `/v1/admin/organisation-roles` lists, adds and renames roles. In the admin, «Партнёры» become «Организации» — a list with roles, status and update date, and a full-page form with a description, the roles as checkboxes and the two display rules — and the new «Роли организаций» section lists the roles with their holder counts, adds and renames them.

- [#3586](https://github.com/doctor-school/ds-platform/pull/3586) [`0d505a0`](https://github.com/doctor-school/ds-platform/commit/0d505a0452c2579719f4d106978ec4504e6f553f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Projects catalog (030, [#3503](https://github.com/doctor-school/ds-platform/issues/3503)): migration 0055 absorbs the 012 projects — every project keeps its id, slug, state, version and links, gets the stage «Проект идёт», keeps its former kind only as the read-only `legacyKind` hint, and has no results; every organisation link gets the investor role. The project form drops the kind and gains the stage («Проект идёт» / «Скоро» / «Завершён», «Скоро» by default) with «Что происходит сейчас» required for «Скоро»; `GET/PUT /v1/admin/projects/:id/results` read and replace a project's ordered results (0–20, each with an output kind, a title, an optional description and an optional doctor-storefront link); `/v1/admin/project-output-kinds` lists the «Виды результатов» (Школа, Курс, Подкаст, Событие, Конгресс, Клуб) with result counts, adds, renames, retires (refused while a draft or published project's result holds the kind) and restores them. Publishing a project now reports every missing item together — title, description, at least one result, the stage note of «Скоро» and the curator — as `409 PUBLISH_REQUIREMENTS_NOT_MET` field errors. The public project summary no longer carries `kind`.

  The admin gains the «Результаты» tab on a project (ordered rows, move up/down, saved as one set), the «Виды результатов» section, a «Стадия» column with «Не на сайте: нет результатов» in the project list, and a refused «Опубликовать» that lists each missing item with a control opening the tab that fixes it.

  Deploy window: between migration 0055 and the new api container, the still-running old api reads the renamed `projects.kind` column, so admin project reads and the public project relationship routes fail until the new api is up; the hot public event and Academy paths select explicit project columns and are unaffected.

- [#3583](https://github.com/doctor-school/ds-platform/pull/3583) [`d67683f`](https://github.com/doctor-school/ds-platform/commit/d67683f69b9df535d13e9735e2931c1647d18e7f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 ([#3512](https://github.com/doctor-school/ds-platform/issues/3512)): the «Материалы» admin section — list with kind/status facets, the full-page material form (kind, title, author or expert, partner, «Обложка» cover set / replace / clear, rich-text body), publish / unpublish with refusals at their fields, and the stale-save reload notice.

- [#3657](https://github.com/doctor-school/ds-platform/pull/3657) [`7068f13`](https://github.com/doctor-school/ds-platform/commit/7068f138748ccdda57597777f439c73794803999) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 materials feed ([#3514](https://github.com/doctor-school/ds-platform/issues/3514)): the reading page. New block `MaterialArticle` (`@ds/design-system/material-article`, from the Stage-A-approved canvas `design-source/academy-material.dc.html`) — kind label, title, byline «<author> · <day>», the partner mark «Партнёрский материал · <name>» under the byline only when the read carries a partner, the cover only when there is one, the body through `RichTextContent`, plus its loading and error («Повторить») states. The Academy route `/materials/{slug}` renders it over `GET /v1/public/materials/{slug}` with the material title as the document title and the Academy not-found page for a draft, unknown or non-public material; the admin material form gains «Предпросмотр», a full-screen `Sheet` with the same `MaterialArticle` from the unsaved form state under «Предпросмотр — материал не опубликован». The doctor storefront keeps no `/materials` route (EARS-17). The `Sheet` primitive gains `size="full"` on its root — a full-screen cover that is modal at every width.

- [#3763](https://github.com/doctor-school/ds-platform/pull/3763) [`c0c5ca6`](https://github.com/doctor-school/ds-platform/commit/c0c5ca67601210283e4ca28d6619e881196ddcd5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3740](https://github.com/doctor-school/ds-platform/issues/3740) (049 EARS-3…EARS-5): «Доступы» belongs to the superadministrator. The three staff-access endpoints require `superadmin` (live revalidation, step-up unchanged); a platform administrator no longer sees the section and `/access` shows the refusal page. The grant form offers «Режиссёр трансляций» (`broadcast_director`, no event); `superadmin` is listed («Суперадминистратор») but refused `400` on grant and revoke. Each list row carries `revocable`, and «Отозвать» is drawn only on revocable rows; revoking `platform_admin` from a holder of `superadmin` is refused `409 STAFF_REVOKE_SUPERADMIN_HOLDER` with nothing changed.

- [#3792](https://github.com/doctor-school/ds-platform/pull/3792) [`5c8d368`](https://github.com/doctor-school/ds-platform/commit/5c8d368d6c0e36f24814ee81647be749ea164351) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3743](https://github.com/doctor-school/ds-platform/issues/3743) (049 EARS-7, EARS-8): the broadcast director («Режиссёр трансляций») reaches the admin events. The event list and card, create and edit, the stream config, the 007 lifecycle commands, the event's experts / projects / directions links and the dictionary reads those screens make admit `broadcast_director`; every other admin endpoint refuses it with `403`. In the admin a director without `platform_admin` sees «Мероприятия» alone, opens the event list, create form and card, and never sees the roster / intake / submissions links, the recordings tab, the «Архивный эфир» option or the legacy commands; any other route shows the refusal page.

- [#4063](https://github.com/doctor-school/ds-platform/pull/4063) [`9843583`](https://github.com/doctor-school/ds-platform/commit/98435837f4af21a6a4bd8432e85fef8e2284fc00) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3993](https://github.com/doctor-school/ds-platform/issues/3993): 048 slice 2 source list — `feed_sources` with the slice-2 `feed_entries` columns and CHECKs (migration `0062_feed_sources`); the source contract normalizing `https://t.me/<имя>`, `t.me/<имя>`, `@<имя>`, `<имя>` to the lowercase username; `GET/POST /v1/admin/feed-sources`, `PATCH /v1/admin/feed-sources/{id}` (with the `href` rewrite) and `POST …/{id}/disable|enable` (with the entry marks in one transaction); the public feed excludes hidden and switched-off entries. Admin: «Материалы» → «Источники» — the source list with «Добавить источник», «Изменить адрес», «Выключить» (with a confirmation) / «Включить», the address refused at its field.

- [#4052](https://github.com/doctor-school/ds-platform/pull/4052) [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4011](https://github.com/doctor-school/ds-platform/issues/4011): the admin «Обучение» section — a course list, the course's modules and lessons (new module, new lesson), the lesson composition screen (video, download and test steps of the element-type catalog, reorder, remove, publish with the missing items named in words) and the course's rule preset choice, served by `@ds/learning/admin`; the per-type step inputs are one `@ds/schemas` table (`LEARNING_STEP_INPUTS`) read by the server catalog and the admin screens.

- [#5124](https://github.com/doctor-school/ds-platform/pull/5124) [`0165568`](https://github.com/doctor-school/ds-platform/commit/01655687edcec8436f0bfe39907d9f592da49c7a) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 023 EARS-18 / EARS-19 / EARS-20 ([#4021](https://github.com/doctor-school/ds-platform/issues/4021)): graduate reviews. A doctor who has done a course of a school rates and reviews it in a form open on the school page, sees the review's state and may change it; staff publish or reject it in «Обучение → Отзывы выпускников», and may take a published one down; everyone reads the published reviews with the average, the author's specialty and city, never the name. New endpoints: `GET /v1/learning/schools/{slug}/reviews`, `GET /v1/me/learning/schools/{id}/reviews`, `PUT /v1/me/learning/courses/{id}/review`, `GET /v1/admin/learning/reviews`, `POST …/reviews/{id}/publish|reject`. New table `learning_reviews` (migration 0118).

  `@ds/design-system`: `StarRating` takes `invalid` and `describedBy`; `StarScore` shows a given rating; `Badge` has the `danger` variant; the body of `Alert` fills its width; `Textarea` over its limit reads invalid whatever the caller passes, and `countedText` names the text its budget counts.

- [#5180](https://github.com/doctor-school/ds-platform/pull/5180) [`d47dab4`](https://github.com/doctor-school/ds-platform/commit/d47dab4959aa16ccdb711e577707f24f933c7fe9) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 023 EARS-15 / EARS-16 / EARS-17 ([#4022](https://github.com/doctor-school/ds-platform/issues/4022)): the school page goes on beyond lessons. «Вебинары-разборы» shows the club events of the school's modules through the events feed block, whatever the doctor's specialty; a school without clubs shows no event of the general feed. «Наставничество и стажировка» shows the school's offers and lets a doctor who meets `school.mentoringEligibility` (`course-done` by default, `any-doctor`) send one request, confirmed on the page; «Сообщество школы» links to its community. The school editor sets who may ask and lists the requests with the doctor's current name and email. New endpoints: `POST /v1/me/learning/schools/{id}/mentoring-requests`, `GET /v1/admin/learning/schools/{id}/mentoring-requests`; `GET /v1/storefront/doctor/events` takes `clubs`; the school read adds `mentoring` and `clubEventIds`. New table `learning_mentoring_requests` (migration 0120).

  `@ds/events-storefront`: `EventsFeed` and its block retry take `clubs`.

  A rule change that touches only `school.mentoringEligibility` or `module.reward` is always saved as «keep» and its dialog asks nothing: neither decides completion, so it can no longer take a completed course away.

- [#4956](https://github.com/doctor-school/ds-platform/pull/4956) [`1414aa6`](https://github.com/doctor-school/ds-platform/commit/1414aa60bc31765a8ef3900653b65e8a3b2e4efb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-17 ([#4609](https://github.com/doctor-school/ds-platform/issues/4609)): an event's partners are organisations picked from «Организации», not typed text. Migration 0103 adds `event_organisations` (role, partnership level, note, one active primary per event), the `partnership_levels` reference book and `project_organisations.partnership_level_id`, and carries every name of `events.partner_ref` into a link: a published organisation with the same title is reused, otherwise one is created. New `/v1/admin/event-partners` endpoints and `GET /v1/admin/partnership-levels`; the event page in the admin gains the «Партнёры» tab in place of the free-text field, and copying an event carries its active partner links. The public event read fills `partners` from the links — one entry per organisation, the primary first — so a page that read «A, B» now reads «A · B».

- [#4972](https://github.com/doctor-school/ds-platform/pull/4972) [`1ecd8d7`](https://github.com/doctor-school/ds-platform/commit/1ecd8d742da488cb36a8ee9ae6375ec2b961bc81) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-31, EARS-32 ([#4613](https://github.com/doctor-school/ds-platform/issues/4613)): the application queue gains the kind `support` («Обращение в поддержку») for the support requests of the old platform. It has no intake, no notices and no consent, and the daily purge neither expires nor erases it; the erasure on request and the account erasure still apply. Migration 0108 widens the kind check, makes `consent_purpose` and `consent_version_tag` nullable and adds `applications_consent_check`, which keeps them mandatory for every other kind. In the admin detail contract `consent` is `null` for this kind, and the page shows no «Согласие» section then. No row is written yet: the import is a separate change.

- [#4846](https://github.com/doctor-school/ds-platform/pull/4846) [`1ff94a7`](https://github.com/doctor-school/ds-platform/commit/1ff94a7430c70d110b76facd854d0e1e0bf414fa) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-32, 007 EARS-24 ([#4719](https://github.com/doctor-school/ds-platform/issues/4719)): the event's «Эксперты» tab warns under the name of a linked expert who is not published that the site does not show this expert; the link to the expert's card stands in the warning only for roles that may open the card. Active links no longer carry the «Активна» badge, on the event and on the expert; a retired link keeps «Отозвана». The expert selector of the event's tab shows before linking that an expert is not published. Pressing «Опубликовать» on an event counts such experts and the inline confirm warns how many of them will not be visible on the site; it never blocks, and a failed count says so. `GET /v1/admin/event-experts` items carry `expertStatus`. The hint of «Подпись спикера» says that the page shows the regalia under the name, or the position when there are none.

- [#4758](https://github.com/doctor-school/ds-platform/pull/4758) [`a87b36f`](https://github.com/doctor-school/ds-platform/commit/a87b36f47dede4e9c7ebb2509d4a8a11a2e0c695) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-1, EARS-5, EARS-10, EARS-11, EARS-13 ([#4755](https://github.com/doctor-school/ds-platform/issues/4755)): a course can lead to no document. The document kind gains `none` («Без документа» in the admin course form; the default stays `certificate`; migration 0094 only adds the enum value). For such a course the course card, the course header, the rules summary, the path and its outline name no certificate, НМО or document; the path read answers `document: null`. Courses of the two existing kinds read and render as before.

- [#4814](https://github.com/doctor-school/ds-platform/pull/4814) [`6ee14be`](https://github.com/doctor-school/ds-platform/commit/6ee14be5fbb3dc90fed3535326d04b87b51b8487) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-5 ([#4798](https://github.com/doctor-school/ds-platform/issues/4798)): an expert publishes with a family name, a given name and at least one of the professional role and the credentials; the affiliation, bio and photo are optional, and the same rule covers a save of a published expert. `409 PUBLISH_REQUIREMENTS_NOT_MET` names only what is missing; the either-or gap is one entry at `professionalRole`. The public event speaker line (`credentials`) carries the professional role when the credentials are empty and the link's caption does not already say it. The admin marks the gap at its field, opens the form from the refused publish, and explains the position, the regalia and the workplace with an example each. `<ExpertCard>` renders no line for an empty role.

- [#5215](https://github.com/doctor-school/ds-platform/pull/5215) [`95a69d9`](https://github.com/doctor-school/ds-platform/commit/95a69d9992029d0b1fbae6e41888d733d11372c0) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 014 EARS-20 ([#5213](https://github.com/doctor-school/ds-platform/issues/5213)): an editor sees the linked poster of a recording on the «Записи» tab and removes it with «Убрать постер». The admin read carries its signed address as `posterFileUrl`, and `PATCH /v1/admin/events/:id/recordings/:rid` takes `posterAction: "clear"`; an update without it keeps the linked file. `posterUrl` of the public read and the poster of the playback read take up to 2,048 characters, so a long signed address no longer drops the event card.

- [#5296](https://github.com/doctor-school/ds-platform/pull/5296) [`ca9a3e4`](https://github.com/doctor-school/ds-platform/commit/ca9a3e4a643428296f1e9dc5396f53e29881722f) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 007 EARS-32 ([#5236](https://github.com/doctor-school/ds-platform/issues/5236)): the stream card of a live event is a form again. A save there asks for a confirmation in place, «Сменить стрим», because everyone in the room gets the new player; a draft and a published event ask nothing. An Enter held down on the save does not confirm by its repeats.

- [#2407](https://github.com/doctor-school/ds-platform/pull/2407) [`4f34db2`](https://github.com/doctor-school/ds-platform/commit/4f34db29f1bbf1354108277b2c6133a808f00949) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The congress roster gains the attendance mark per congress day ([#2381](https://github.com/doctor-school/ds-platform/issues/2381), 044
  EARS-34). A new last column «Присутствие» carries one checkbox per congress day
  («23.04», «24.04»): a click marks or clears the participant's presence at once
  through `PUT /v1/admin/events/:idOrSlug/registrations/:registrationId/attendance/:day`,
  the box is disabled while the write is in flight, and a refused write reverts
  the box and says why (withdrawn grant — never retried; outage — retry; other).
  The filter bar gains a day select and a presence select («Все» /
  «Присутствовал» / «Не отмечен») sent to the roster GET as `attendanceDay` /
  `present`, composing with search and paging.

- [#2451](https://github.com/doctor-school/ds-platform/pull/2451) [`b7e535c`](https://github.com/doctor-school/ds-platform/commit/b7e535c34ce4bbd750c5167f750c3e88dd7b381d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A platform administrator edits an event's congress intake settings in the admin
  (046 EARS-2/EARS-3, [#2432](https://github.com/doctor-school/ds-platform/issues/2432)): «Приём материалов Конгресса» on the event detail
  opens `/events/:id/congress-intake` — registration address, first-author rule,
  last revision day, and per kind (oral, poster, abstracts) the opening day, the
  last day, the limit and the age limit, as Moscow calendar days. An event
  without settings opens on the product defaults; a server refusal lands on its
  field in Russian. The golden seed configures the upcoming эфир as a congress
  (oral and poster open, abstracts announced).

- [#2423](https://github.com/doctor-school/ds-platform/pull/2423) [`2f10e2b`](https://github.com/doctor-school/ds-platform/commit/2f10e2b0da93fa61f34a1dfbfa373d11a14871db) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The congress roster opens a participant card and shows seven columns ([#2383](https://github.com/doctor-school/ds-platform/issues/2383),
  044 EARS-36/EARS-37, admin layer). The roster now shows exactly №, ФИО,
  специальность, город, телефон, дата регистрации, присутствие; workplace,
  region, email and the mail status move into the card. A row click (or Enter on
  the focused row) opens the card in the right-hand side panel over the roster:
  every stored field read-only, the registration source (сайт / стойка
  регистрации / платформа), the consent (purpose, version, time, «на бумаге»),
  the confirmation-mail outcome with its time, the «возможный дубль» marker, and
  per congress day the attendance box (the same mark as the roster's) with the
  history «кто — когда — отметил/снял». ↑/↓ in the panel walk the page's rows,
  Esc closes it and returns focus to the row; the open card is in the address as
  `?registration=<id>`, so a record can be linked. The desk's «Открыть запись»
  for an already-registered email now opens that registration's card.

- [#2399](https://github.com/doctor-school/ds-platform/pull/2399) [`5dd751f`](https://github.com/doctor-school/ds-platform/commit/5dd751fae545e980a4ddc50c79c1fd601b64fb8d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The congress roster screen gets the registrar's desk entry (044 EARS-35, [#2382](https://github.com/doctor-school/ds-platform/issues/2382)):
  «Добавить участника» opens a side panel beside the roster (the roster stays
  visible and usable on a wide screen; a full screen on a phone) with the site
  form's fields (фамилия, имя, отчество — optional, email, телефон, место работы)
  and the tick «Согласие на обработку персональных данных получено на бумаге».
  «Специальность» is searched in the closed book; «Населённый пункт» is searched in
  the same directory as the congress site — a pick fills the region and shows it
  under the field, and the «Регион» field appears only for a place not in the list.
  An accepted entry closes the panel, names the participant and shows the new row;
  an email already registered for the event keeps the panel open with an explicit
  notice at its top — «Участник уже зарегистрирован», the address, «Новая запись не
  создана» — and links to that
  participant's row; without the tick nothing is sent. A grant withdrawn since the
  page loaded replaces the page with the «нет прав» message; a failed rights check
  asks to try again with the typed values kept. The roster search can be seeded
  from the address (`?q=`).

- [#2390](https://github.com/doctor-school/ds-platform/pull/2390) [`ed94b36`](https://github.com/doctor-school/ds-platform/commit/ed94b36260d4ef98d16a9d8f0f1e1bdbd33c8449) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The admin navigation follows the signed-in principal's role and event binding
  (044 EARS-20 / EARS-38, [#2384](https://github.com/doctor-school/ds-platform/issues/2384)). A congress registrar sees exactly one link —
  the participant roster of its bound event — and no events list, no other section
  and no link back to the event, and lands on that roster after sign-in (the
  admin landings `/` and `/events` send a one-link principal there); any other
  admin route reached directly renders the existing «нет
  прав» message in place of the page (the server refuses its data regardless). A
  registrar with no binding sees no link at all. The platform administrator's
  navigation is unchanged. The Refine access-control provider now answers from
  `GET /v1/admin/auth/session` (`roles` + `eventGrants`) instead of session presence,
  the same cached read the chrome draws from; sign-in and sign-out drop that cache.

- [#2358](https://github.com/doctor-school/ds-platform/pull/2358) [`d9454b6`](https://github.com/doctor-school/ds-platform/commit/d9454b69c50b4fe34080c41748107564450fc4cc) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the congress roster screen to admin (044 EARS-21, [#2315](https://github.com/doctor-school/ds-platform/issues/2315)): `/events/:id/roster` shows one event's registrations on the `AdminDataList` composition — instant search and server paging over `GET /v1/admin/events/:idOrSlug/roster`, columns in the EARS-25 order (№, ФИО, специальность, место работы, город, область, телефон, email, дата регистрации, статус письма), answer-less cells rendered empty. View-only: no create, no row link, no lifecycle filter. The event detail page links to it as «Реестр участников». Sort, per-column filters, print and the registrar's navigation are later handlers.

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

### Patch Changes

- [#4768](https://github.com/doctor-school/ds-platform/pull/4768) [`cfb91e6`](https://github.com/doctor-school/ds-platform/commit/cfb91e68017cca109c9c119beae25af930ad9d91) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-13 ([#4749](https://github.com/doctor-school/ds-platform/issues/4749)): the preview of retiring a published direction lists its published learning schools (the new `school` row kind), and every school that references the direction is in the fingerprint, so a school added or changed after the preview makes the confirmation 412 `LIFECYCLE_IMPACT_STALE`. Creating a school claims its direction and refuses a retired one with a `directionId` field error, which «Новая школа» shows at the field. The retire dialog's texts name the schools.

  030 EARS-17 ([#4751](https://github.com/doctor-school/ds-platform/issues/4751)): the «Публикация» tab of a published project without results says that the project is not on the site and why.

- [#4748](https://github.com/doctor-school/ds-platform/pull/4748) [`b6c27b3`](https://github.com/doctor-school/ds-platform/commit/b6c27b32883da8b0c55c9c6e5fd96c313e477c05) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-13 ([#4705](https://github.com/doctor-school/ds-platform/issues/4705), [#4738](https://github.com/doctor-school/ds-platform/issues/4738)): the retire / restore confirmation keeps its heading and its actions in view while a long list of affected records scrolls. Link records read as one family («Связь: проект — организация» and so on). Retiring the «Инвестор проекта» link says whether the public project page shows that organisation as the investor. A draft direction or event kind, or a published project without results, is no longer said to leave public pages, and a published event kind's text matches what the storefront filters do.

- [#5230](https://github.com/doctor-school/ds-platform/pull/5230) [`5edb1b3`](https://github.com/doctor-school/ds-platform/commit/5edb1b37eed552944a93e87120d6ba88c7a45322) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 024 ([#4094](https://github.com/doctor-school/ds-platform/issues/4094), [#4479](https://github.com/doctor-school/ds-platform/issues/4479), [#4478](https://github.com/doctor-school/ds-platform/issues/4478), [#4314](https://github.com/doctor-school/ds-platform/issues/4314), [#4477](https://github.com/doctor-school/ds-platform/issues/4477), [#4954](https://github.com/doctor-school/ds-platform/issues/4954)): the course path is laid out by CSS, so a phone gets the phone path from the first paint and never scrolls sideways. The line under «Путь курса» follows the resolved rules as the course header does; the header says all lessons are open at once also WHILE the order alone frees them, and says nothing of the opening WHILE no one rule is true of every lesson. The document's node says what the course needs, the club's what it is. The rules editor offers no change of a setting on a scope that may not hold it. `counts` of an exit test in the path and step reads follows `test.exitRequired`.

- [#5355](https://github.com/doctor-school/ds-platform/pull/5355) [`15b946b`](https://github.com/doctor-school/ds-platform/commit/15b946b28ad14f31e86cf4e6b247f18dda3579c0) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 024 EARS-18 ([#5307](https://github.com/doctor-school/ds-platform/issues/5307)): a required entry test holds only the steps that stand after it in the lesson. Before, it held every other step, so a lesson whose entry test was not its first step could not be started: the first step waited for the entry test and the entry test for the step before it. Now the steps before the entry test open in their usual order, the entry test opens by the rule of its own place, and the steps after it wait for its submission. A lesson that begins with its entry test is unchanged. The header of a one-lesson course names the order of the steps at any place of the entry test, and the hint at a test's kind in the admin says which steps wait.

- [#4388](https://github.com/doctor-school/ds-platform/pull/4388) [`20a4deb`](https://github.com/doctor-school/ds-platform/commit/20a4deb0cc326f980abd0d1cbc68d3a5d1af9c20) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-34 / EARS-19 / EARS-4 ([#4272](https://github.com/doctor-school/ds-platform/issues/4272)): the doctor storefront renders every test question format — one answer, several answers, true/false, order («выше» / «ниже» per item, keyboard-reachable), match (tap a left item, then a right one; a visible pair number on both sides, unpair before submit) and image choice — and submits each format's answer shape. The test result lists every question in its own form under «Ответы по вопросам»: right or wrong, the doctor's answer, the correct answer, the explanation and, when set, the corrective step. The temporary publish refusal for non-`choice` formats is removed; the admin's format refusal line now reads «Выберите формат вопроса». The golden seed publishes the order/match format lesson.

- [#4248](https://github.com/doctor-school/ds-platform/pull/4248) [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `DataTable`: a `wrap` column and a mobile record card break a value that has no break point — a long email or handle — inside the cell or the card, instead of running into the next column or making the page scroll sideways. In the admin «Заявки» list a long guest contact now stays inside «Заявитель».

- [#5046](https://github.com/doctor-school/ds-platform/pull/5046) [`15bd8b3`](https://github.com/doctor-school/ds-platform/commit/15bd8b358f3c8de5c942ebbd03e94399e5b94a57) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 051 ([#5043](https://github.com/doctor-school/ds-platform/issues/5043)): the records of «Что умеет платформа» name the site they talk about, the doctor site or the Academy, instead of «второй сайт» or «оба сайта», and the list shows the address of the Academy next to the one of the doctor site.

- [#3046](https://github.com/doctor-school/ds-platform/pull/3046) [`44902f9`](https://github.com/doctor-school/ds-platform/commit/44902f9e0b23af2eb8e3227ed78392f3afaa891d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff are participants, not statistics ([#2518](https://github.com/doctor-school/ds-platform/issues/2518)): a staff account's registration now appears in the congress roster (`GET /v1/admin/events/:idOrSlug/roster` — rows, total and the «возможный дубль» population), and the roster takes `hideStaff=true` to leave staff out of all three. The admin roster's «Все фильтры» panel carries the «Скрыть сотрудников» switch (off by default, kept in the address, shown as a chip). The storefront sign-up count, the room's online count and presence minutes still exclude staff. `RegistrationService.eventRoster` / `RegistrationRepository.findEventRoster` take a required `{ excludeStaff }`.

- [#2622](https://github.com/doctor-school/ds-platform/pull/2622) [`22c8d1e`](https://github.com/doctor-school/ds-platform/commit/22c8d1ef07a7ebf501389b75ae8b1309eb3e0de9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One event-time formatter (004 EARS-12 as amended): `formatEventTime` in `@ds/schemas` presents an online/hybrid event in the viewer's zone and an offline one in Moscow, with an explicit «МСК» / «GMT±N[:MM]» label and grouping keys of the shown time; `@ds/events-storefront` re-exports it and adds `useViewerZone()` (`./ui`); the design system adds the `min-w-zone-label` token. Every former Moscow-time copy (portal, admin, auth-flow, doctor feed, event page, mailer) now delegates to it pinned to Moscow — output unchanged.

- [#2572](https://github.com/doctor-school/ds-platform/pull/2572) [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One code step (003 EARS-42/41): sign-in by code and the post-registration confirmation draw the same step on both storefronts — «Проверьте почту» / «Проверьте телефон», the address exactly as typed (bold, wrapping inside the column), six letter-or-digit cells, «Подтвердить и войти», «← Изменить способ» / «← Изменить почту» beside the resend cooldown, and «Мы отправили новый код на …» after a resend; the sign-in method tabs are hidden on that step. Every code step — this one, the reset «Новый пароль» step and every resend note — names the email or phone exactly as the visitor typed it, never masked ([#2607](https://github.com/doctor-school/ds-platform/issues/2607)).

  The auth screens converge on the approved canvas (`design-source/auth.dc.html`) on both storefronts: «Создать аккаунт» / «Забыли пароль?» share one row under the sign-in card and its code step (`AuthCard` footer), the form column stands on the 16px mobile gutter (`AuthLayout`, the new `gutter-sm` spacing role), the return-context plate above a form bleeds by that same token so a 390 screen never scrolls sideways, and «Начать заново» on the reset code step sits on the content edge.

  The Academy sign-in and registration screens show the white «Doctor School» lockup on the dark page (the host states `darkSrc`, as the doctor host does); `dark:` now means the theme class in every app (`@custom-variant dark` in `@ds/design-system/globals.css`, the doctor app's local copy removed), so the swap follows the theme the page shows — the stored choice or the system scheme.

  Breaking (`@ds/design-system`): the 8-digit login code is gone — `LOGIN_OTP_LENGTH`, `EMAIL_CONFIRM_OTP_LENGTH` and every `otpLength` prop of `LoginCard` / `EmailConfirmCard` are removed (`CODE_STEP_LENGTH` = 6); `OtpFocusScreen` takes `backLabel` / `onBack` and no longer renders a title, a sent-to line, a length, a variant or a charset; `OtpField` drops the `plain` variant and its `variant` / `placeholder` props; `LoginCardCopy.otp.verifyTitle` / `codeLabel` are per channel and `resentTo` is new; `EmailConfirmCard` loses the co-equal sign-in / reset links (`links`, `renderLink`, the existing-account copy) and requires `onBack` and `resend`; `takePendingRegistration` is replaced by `peekPendingRegistration` over a `{ identifier, registration, form }` hold; `maskDestination` is removed and `LoginCard` / `PasswordRecoveryCard` render the destination unmasked ([#2607](https://github.com/doctor-school/ds-platform/issues/2607)).

  Breaking (`@ds/auth-flow`): the host config names its verify command in `api.verifyPath`; the code step submits the held registration values with the code to it and the accepted answer is the session — the post-verify password replay and the cold-step routing to `/login` are gone. A 021 access-condition refusal on the doctor verify reads as the registration door reads that condition.

- [#2756](https://github.com/doctor-school/ds-platform/pull/2756) [`dd00ae7`](https://github.com/doctor-school/ds-platform/commit/dd00ae77470dd7d0b0df08960c8dc3c1af4e402f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The admin, portal and doctor servers keep an idle connection open 125 s, longer than the proxy in front of them and the api hint they forward, so a request no longer lands on a connection the server is closing ([#2682](https://github.com/doctor-school/ds-platform/issues/2682)).

- [#2738](https://github.com/doctor-school/ds-platform/pull/2738) [`f19a617`](https://github.com/doctor-school/ds-platform/commit/f19a617861edc3fd47bd2e6eacf9aab3340bbff6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 participant card in the admin ([#2731](https://github.com/doctor-school/ds-platform/issues/2731)): the card is split into sections like the 046 submission card — the participant's name as the panel title with origin and registration time under it, the day marks first, then contacts, questionnaire, consent and letter; the per-day mark history is collapsed. Contacts (phone, email) read as plain one-line body text in both cards — an address is never broken across lines and is cut with an ellipsis only when it cannot fit, the full value in its title. Both cards share one layout module. Presentation only.

- [#2938](https://github.com/doctor-school/ds-platform/pull/2938) [`84976da`](https://github.com/doctor-school/ds-platform/commit/84976dadff5c3d1366366c0901d4260b2a1280c5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Admin sign-in ([#2781](https://github.com/doctor-school/ds-platform/issues/2781), [#2782](https://github.com/doctor-school/ds-platform/issues/2782)): the TOTP code field (challenge and enrollment) takes the caret as the step appears, and a completed sign-in — including after a session dropped mid-work — returns the operator to the admin page they came from, query included (validated same-origin admin path carried as `?to=`; anything else lands on `/events`).

- [#3083](https://github.com/doctor-school/ds-platform/pull/3083) [`da58550`](https://github.com/doctor-school/ds-platform/commit/da585506e07514d57ce6fd8083a1c28c8b543cb5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `NativeSelect` gains an opt-in `wrapValue` prop that shows the chosen option in full on a wrapping line (the real select stays native, laid transparently over it); `DataTable`'s below-`md` «Сортировка» select uses it, so the admin congress roster's sort value is no longer cut to «…» at 390 px ([#2838](https://github.com/doctor-school/ds-platform/issues/2838)).

- [#2921](https://github.com/doctor-school/ds-platform/pull/2921) [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `Button` gains `size="field"` — a button in one row with a text field takes the field control height (`h-11`, the same as `Input` / `NativeSelect` / `Combobox`) with the default horizontal padding, for every variant. The «Доступы» temporary-password row uses it, so «Скопировать» is no longer taller than the read-only password field.

- [#2970](https://github.com/doctor-school/ds-platform/pull/2970) [`0b36632`](https://github.com/doctor-school/ds-platform/commit/0b36632cdfb26bb7503be4c286bfe849e11cf1fd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Отозвать» confirmation: the consequence line now reads «Сотрудник сразу выйдет из админки.» — the old wording promised a sign-in with the remaining roles, which is wrong when the revoked role is the last one.

- [#3013](https://github.com/doctor-school/ds-platform/pull/3013) [`797c1bb`](https://github.com/doctor-school/ds-platform/commit/797c1bb80c0e5bb2e2bc5ba263d772807b8aba10) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Admin sign-in after a dropped session ([#2998](https://github.com/doctor-school/ds-platform/issues/2998)): a refused admin data read (401 or 403) is no longer retried by the query layer, and the 401 path signs out itself instead of through Refine's logout hook — whose auth-store invalidation remounted the still-open page and re-sent the refused read several times — so the sign-in screen follows the first refusal. The return target carries a Cyrillic path in its readable form, so `/mfa/challenge?to=` encodes it once (no `%25D0…`) and the sign-in lands on the same page.

- [#3106](https://github.com/doctor-school/ds-platform/pull/3106) [`5f229f1`](https://github.com/doctor-school/ds-platform/commit/5f229f1c9e60d44db92f13ec5de9e154add54e59) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Staff with several admin screens (a registrar who also sits on the programme committee, or a committee member bound to several events) now land on their first screen after sign-in — the roster first — instead of the event-list refusal ([#3098](https://github.com/doctor-school/ds-platform/issues/3098)).

- [#5208](https://github.com/doctor-school/ds-platform/pull/5208) [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 020 EARS-17 ([#4310](https://github.com/doctor-school/ds-platform/issues/4310)): on both storefronts a signed-in user sees the «Партнёры» block with the partners' logos at the end of the event page, in place of the text plate; a partner without a logo, or whose logo does not load, is shown by name. On the Academy a tile leads to the partner page where there is one. The admin hint of «Копировать» says that a copy keeps the partners.

  `@ds/design-system` gains `EventPartnersSection`; `EventSectionHeading` takes `headingId` and is then the section's `h2`. The `name` tone of `Link`, which only the plate used, is gone.

- [#4552](https://github.com/doctor-school/ds-platform/pull/4552) [`d806053`](https://github.com/doctor-school/ds-platform/commit/d80605336c46c946e043d3fe2cd94cf5123a16bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4549](https://github.com/doctor-school/ds-platform/issues/4549): the admin cancel confirm and the «Отменено» step of the lifecycle graph now say what a cancellation actually does — a cancelled published event stays in «Будущие» and «Мои события» marked «Отменено» until its start, its page stays open with the notice, registrants get a letter, and a cancelled draft appears nowhere (007 EARS-18 spec text corrected the same way). The read-only cancellation panel labels the public text «Текст для зрителей» without «(необязательно)». The plain-text part of the cancellation letter sets the organisers' message apart from the closing sentence with a blank line.

- [#4752](https://github.com/doctor-school/ds-platform/pull/4752) [`fb96566`](https://github.com/doctor-school/ds-platform/commit/fb9656649f7498b1b2554cca78ff8a1d3eea2e61) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A refused save on the registry cards and forms of the admin ([#4718](https://github.com/doctor-school/ds-platform/issues/4718); the learning editors follow in [#4753](https://github.com/doctor-school/ds-platform/issues/4753)) scrolls its reason into view and moves the focus to it, so the operator who pressed «Сохранить» at the bottom of a long form sees why nothing was saved. The same holds for a refusal the browser makes itself: an empty picker or a file of the wrong type.

- [#4878](https://github.com/doctor-school/ds-platform/pull/4878) [`807ef52`](https://github.com/doctor-school/ds-platform/commit/807ef5262ccca61160eb97770819f3491f5a098e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4753](https://github.com/doctor-school/ds-platform/issues/4753): after a refused save the staff learning editors (school, course, lesson, rules, presets) and the admin link panels (experts, directions, projects, partners, recordings) bring the reason into view and focus it, every time. `SaveRefusal`, `SaveRefusalLine` and `reveal` now live in `@ds/design-system`; `Dialog` and `AlertDialog` leave the focus on a refusal shown while they close, and return it to the trigger otherwise.

- [#2631](https://github.com/doctor-school/ds-platform/pull/2631) [`21d8e25`](https://github.com/doctor-school/ds-platform/commit/21d8e252b7c145dd2a0b1aea9f7d644402540566) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Admin «Публичная ссылка» on a project, partner and expert ([#2619](https://github.com/doctor-school/ds-platform/issues/2619)) is built from
  the configured Academy origin instead of a hardcoded production URL, so a stage
  slot links to its own `academy-<slot>.…` host. New REQUIRED admin key
  `ACADEMY_PUBLIC_ORIGIN`, read at request time (the admin refuses to render
  without it): production `/etc/ds-platform/api.env` needs the line
  `ACADEMY_PUBLIC_ORIGIN=https://academy.doctor.school` BEFORE this ships; a local
  `apps/admin/.env.local` needs `ACADEMY_PUBLIC_ORIGIN=http://localhost:3001`
  (see `apps/admin/.env.example`). Stage slots get it from `tools/staging/slot.mjs`.

- [#3776](https://github.com/doctor-school/ds-platform/pull/3776) [`bba90f1`](https://github.com/doctor-school/ds-platform/commit/bba90f178a96489e1dedeaf6099f2b48c733b4ed) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A staff member opening an admin section outside their role now reads «У этой учётной записи нет доступа к этому разделу.» instead of the sign-in refusal «нет прав администратора».

- [#2399](https://github.com/doctor-school/ds-platform/pull/2399) [`5dd751f`](https://github.com/doctor-school/ds-platform/commit/5dd751fae545e980a4ddc50c79c1fd601b64fb8d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A registrar refused by the event binding (044 EARS-38 — no binding, a withdrawn
  or re-pointed one, another or an unknown event) now gets the stable
  `403 EVENT_BINDING_REQUIRED` problem code instead of a codeless 403. The admin
  desk side panel shows it as the «нет прав» refusal, never a retry; a desk answer that
  arrives after the side panel was closed no longer leaves a stale line on the next
  open. Across the admin, only a 401 signs the operator out: a 403 keeps the
  session and the screen shows its refusal (ADR-0001 A1).

- [#5320](https://github.com/doctor-school/ds-platform/pull/5320) [`10b79df`](https://github.com/doctor-school/ds-platform/commit/10b79df97b15616247eb2999b49359c1d6889cda) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Include the visible text in the accessible names of expert, project and organisation links, the month picker, the room wordmark, profile chips, file picker, roster controls, submission rows, course outline links, paired answers, series choices, lesson event controls and links to original posts. The six browser scanner consumers now use axe 4.14.1.
- Updated dependencies [[`2182895`](https://github.com/doctor-school/ds-platform/commit/21828953c57df005af31ac9ebc41f8dfa45330fa), [`2182895`](https://github.com/doctor-school/ds-platform/commit/21828953c57df005af31ac9ebc41f8dfa45330fa), [`83ff066`](https://github.com/doctor-school/ds-platform/commit/83ff066c62000b5879586f393996766e79b0b85b), [`e0efb4a`](https://github.com/doctor-school/ds-platform/commit/e0efb4a5a2f684f68595dbc68eed8b9429982745), [`b7b2f39`](https://github.com/doctor-school/ds-platform/commit/b7b2f3979a63ec6f923b09811473916cba2728b9), [`3e5d784`](https://github.com/doctor-school/ds-platform/commit/3e5d7841bb990d843bea6bc868f6ac01d67557e5), [`3e39ff9`](https://github.com/doctor-school/ds-platform/commit/3e39ff99fe82497cee17e47f47e24777d04982e3), [`7c69aa0`](https://github.com/doctor-school/ds-platform/commit/7c69aa082318b3513ec5b711ff16bda37b747137), [`b023c1e`](https://github.com/doctor-school/ds-platform/commit/b023c1eac43a77fd9c59bbc457571bdf204718ad), [`edcf6f2`](https://github.com/doctor-school/ds-platform/commit/edcf6f2b661479fdf6678d423a0dd72af8f54d10), [`2c6b386`](https://github.com/doctor-school/ds-platform/commit/2c6b386ec31fe60f214ee05502cd6089acd292c9), [`24e940f`](https://github.com/doctor-school/ds-platform/commit/24e940f36a1ee46b00902dd3dfc011dc5395f701), [`3d9502c`](https://github.com/doctor-school/ds-platform/commit/3d9502c7511ecfc6be80f9bed831106eea990bd1), [`e782e24`](https://github.com/doctor-school/ds-platform/commit/e782e24b5ed9144c2c8139b35fccd42c04703339), [`cfb91e6`](https://github.com/doctor-school/ds-platform/commit/cfb91e68017cca109c9c119beae25af930ad9d91), [`a2c54eb`](https://github.com/doctor-school/ds-platform/commit/a2c54eba0a7581171811371aa90f5d9967962db4), [`c0b6da8`](https://github.com/doctor-school/ds-platform/commit/c0b6da853401d23d93117224ef81b339a95f3e15), [`492f37a`](https://github.com/doctor-school/ds-platform/commit/492f37ae4de5086a7b6366c9b6d40a6283b10d1a), [`bb3eab5`](https://github.com/doctor-school/ds-platform/commit/bb3eab599c5154a8730787fceb87ff3e6dd97d1e), [`9f76b15`](https://github.com/doctor-school/ds-platform/commit/9f76b15097b18af1b86cb8e04ae3c96064049ba8), [`e38de39`](https://github.com/doctor-school/ds-platform/commit/e38de3977df1e2398bf49a125f6f170796f7ecb4), [`de75e02`](https://github.com/doctor-school/ds-platform/commit/de75e025388e442097f044877be389626b969aba), [`4349d38`](https://github.com/doctor-school/ds-platform/commit/4349d38b8190ef7f5807fc2c90779570549a1886), [`374a0c8`](https://github.com/doctor-school/ds-platform/commit/374a0c8d2e3f22ce85006da39f996901003502ef), [`40352e8`](https://github.com/doctor-school/ds-platform/commit/40352e8b68517e820c010f3e986af0039470cb06), [`ba10ac8`](https://github.com/doctor-school/ds-platform/commit/ba10ac8938b11a0a2bee7cf01e912056b749bf45), [`cd07013`](https://github.com/doctor-school/ds-platform/commit/cd07013b07dddeeef9a5c0ab1cf13e897ff8fcd2), [`e671d42`](https://github.com/doctor-school/ds-platform/commit/e671d42a3993cf4903b5e430a274a9b3c63c0661), [`014853a`](https://github.com/doctor-school/ds-platform/commit/014853a9bbcd231d855fbd9a9c53ac99ba0be27f), [`5edb1b3`](https://github.com/doctor-school/ds-platform/commit/5edb1b37eed552944a93e87120d6ba88c7a45322), [`112cd7f`](https://github.com/doctor-school/ds-platform/commit/112cd7fb12b2b6f2e797eeacd7b3b605e24975b0), [`a73620b`](https://github.com/doctor-school/ds-platform/commit/a73620bacba54ae59c5e1206578deb2f637544c2), [`7fdbb55`](https://github.com/doctor-school/ds-platform/commit/7fdbb550f2e221f5b1d70ea8b2a6d9ac214d9bef), [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98), [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98), [`a7f0966`](https://github.com/doctor-school/ds-platform/commit/a7f0966240c116ef078743fc831a8574d5395359), [`e636202`](https://github.com/doctor-school/ds-platform/commit/e6362020b49e979916276d889cd42229f5b7add4), [`76adeca`](https://github.com/doctor-school/ds-platform/commit/76adeca3ac5a1ab227f78a284e78c74e66f64f2e), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`ee00683`](https://github.com/doctor-school/ds-platform/commit/ee00683cc0059016117cb2fcd502ba143e26babd), [`752ae8f`](https://github.com/doctor-school/ds-platform/commit/752ae8f6292c7b92962be27872389b63a3e96f14), [`943edad`](https://github.com/doctor-school/ds-platform/commit/943edad731054e50928db9669219403756239e22), [`0d6c948`](https://github.com/doctor-school/ds-platform/commit/0d6c9483e85cac3b3f9870a5e02344bbd9c0d67b), [`33ddabf`](https://github.com/doctor-school/ds-platform/commit/33ddabf720e46b11c007a75f83515417fd9939a8), [`bc3cb0b`](https://github.com/doctor-school/ds-platform/commit/bc3cb0b8135a5e03dc50e4831dea24b31ef73c52), [`c7fc123`](https://github.com/doctor-school/ds-platform/commit/c7fc1234591c20ea4a3bb9b9445957bfc1f3a1bd), [`15b946b`](https://github.com/doctor-school/ds-platform/commit/15b946b28ad14f31e86cf4e6b247f18dda3579c0), [`20a4deb`](https://github.com/doctor-school/ds-platform/commit/20a4deb0cc326f980abd0d1cbc68d3a5d1af9c20), [`4b547e2`](https://github.com/doctor-school/ds-platform/commit/4b547e23a92079bd4881378b480efdf91a70844f), [`dbb6f0e`](https://github.com/doctor-school/ds-platform/commit/dbb6f0e82897f0c4bf1a7ab82a6da797bb10ec9f), [`62ef2e0`](https://github.com/doctor-school/ds-platform/commit/62ef2e0efaed1ca7b853a3fc99728a39cf570404), [`16577f6`](https://github.com/doctor-school/ds-platform/commit/16577f69d81c262b1375871ac13861d0bf350b57), [`e4a9c7e`](https://github.com/doctor-school/ds-platform/commit/e4a9c7e2d048fa1d727285fb35edf0216545aafa), [`0731e61`](https://github.com/doctor-school/ds-platform/commit/0731e61b027ae12c89aa9f0201a440b9fd41cb6f), [`442a170`](https://github.com/doctor-school/ds-platform/commit/442a1709749a067cca83b52f4d00a2f37a812c5d), [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af), [`5c15532`](https://github.com/doctor-school/ds-platform/commit/5c15532f4a520f3925465722d4852f9e30b28761), [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af), [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c), [`667fac3`](https://github.com/doctor-school/ds-platform/commit/667fac32b2f6746beb230cd65278f5d942444268), [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c), [`3e096ee`](https://github.com/doctor-school/ds-platform/commit/3e096ee48dff155248caa9cf2122f4db7d70bc8a), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd), [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd), [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643), [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c), [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c), [`76a7d69`](https://github.com/doctor-school/ds-platform/commit/76a7d694820ba6764341711aab83215395ec4770), [`0414416`](https://github.com/doctor-school/ds-platform/commit/04144165b50d7087a936735b16ec392db8260092), [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d), [`2afbe91`](https://github.com/doctor-school/ds-platform/commit/2afbe9163a349ed897b2ff7071de6801f8528ad3), [`4cbb0a6`](https://github.com/doctor-school/ds-platform/commit/4cbb0a6fe354186f588a3a24830fa1da41e592b1), [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d), [`a4ef875`](https://github.com/doctor-school/ds-platform/commit/a4ef875edfa5c30a77b4a4a65b47dbb1242212d4), [`09a5a9b`](https://github.com/doctor-school/ds-platform/commit/09a5a9b4e82677e928345451a76115da096e61ae), [`1007607`](https://github.com/doctor-school/ds-platform/commit/100760758ea20b96c818a680730ad278372839bb), [`af1d32a`](https://github.com/doctor-school/ds-platform/commit/af1d32a7653fb42c07a7952e092f83ccc293a401), [`48cfb4f`](https://github.com/doctor-school/ds-platform/commit/48cfb4f9a16ceafb757770b56a164883fa9b14b7), [`c092e97`](https://github.com/doctor-school/ds-platform/commit/c092e976573859a4f038cecba5e536d9c280805f), [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e), [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e), [`18a00a2`](https://github.com/doctor-school/ds-platform/commit/18a00a2a7c2df9b6e08cc4b77763395586953305), [`337781d`](https://github.com/doctor-school/ds-platform/commit/337781deec3fa39a22bf0c7e56fbc273b65e3378), [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611), [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611), [`b8c6527`](https://github.com/doctor-school/ds-platform/commit/b8c6527a85019e0ce83e2bceccf81d035dad23c8), [`94e86cd`](https://github.com/doctor-school/ds-platform/commit/94e86cd43a44d16a9941d5eb8ce084d2462873ca), [`ef1a51a`](https://github.com/doctor-school/ds-platform/commit/ef1a51a8dcccd58df558c4faa5306176ed50761b), [`ef1a51a`](https://github.com/doctor-school/ds-platform/commit/ef1a51a8dcccd58df558c4faa5306176ed50761b), [`2757e35`](https://github.com/doctor-school/ds-platform/commit/2757e35e1be7eb30b9a268bf77e19b43c0e8edb1), [`ced3233`](https://github.com/doctor-school/ds-platform/commit/ced32333bb46d87eb82b5cb6b5a0f580072856af), [`cc7b085`](https://github.com/doctor-school/ds-platform/commit/cc7b085c00146833a6f7a638bdbe525fd961f56d), [`7c196df`](https://github.com/doctor-school/ds-platform/commit/7c196df34bf9d8b4299f1d6c8778f7e02eaae065), [`ffcbc8b`](https://github.com/doctor-school/ds-platform/commit/ffcbc8b953769a71c4cce16d6540730125f1cc31), [`fff3810`](https://github.com/doctor-school/ds-platform/commit/fff3810709b487013c63846fc454674fe4803d3d), [`b196077`](https://github.com/doctor-school/ds-platform/commit/b1960779456bd91bc0906788c356f822140fa855), [`b697504`](https://github.com/doctor-school/ds-platform/commit/b697504df84a2278ea4151847ea444f84fcff516), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`c9d821d`](https://github.com/doctor-school/ds-platform/commit/c9d821d314725927d7f20aacc04081f07f8629e7), [`5922a37`](https://github.com/doctor-school/ds-platform/commit/5922a373daa5fd617f2b3076cf7ea9be97f4c32b), [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336), [`ce4873c`](https://github.com/doctor-school/ds-platform/commit/ce4873c54d81d9677719abc2fc2a9fb74188be52), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e), [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e), [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77), [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77), [`d343086`](https://github.com/doctor-school/ds-platform/commit/d34308684b0abd775bd38a6d79f8535a19d3ca53), [`8350915`](https://github.com/doctor-school/ds-platform/commit/835091584a7a9f2e44a3e5dbbc70bd27e7b17495), [`3cbb163`](https://github.com/doctor-school/ds-platform/commit/3cbb16363e5cda884853b49278a30d373507c408), [`4f6fb18`](https://github.com/doctor-school/ds-platform/commit/4f6fb1869cbf13a68d7433c7aaf798fac21af4ab), [`6524fa1`](https://github.com/doctor-school/ds-platform/commit/6524fa149d6feb1586f316004bf435d00469491e), [`6afe6e3`](https://github.com/doctor-school/ds-platform/commit/6afe6e336b15e8a0eaa9c502e72a17c9a1f09a99), [`44902f9`](https://github.com/doctor-school/ds-platform/commit/44902f9e0b23af2eb8e3227ed78392f3afaa891d), [`cea32b7`](https://github.com/doctor-school/ds-platform/commit/cea32b79bc496b99220c03bca8d072dfbde76a1b), [`22c8d1e`](https://github.com/doctor-school/ds-platform/commit/22c8d1ef07a7ebf501389b75ae8b1309eb3e0de9), [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085), [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085), [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085), [`b00b042`](https://github.com/doctor-school/ds-platform/commit/b00b042452a1323b34e9580035a3ee014597cc82), [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb), [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb), [`8c72f43`](https://github.com/doctor-school/ds-platform/commit/8c72f43cd72f8fad78a7952e6e71309ab055b2b0), [`8b3abd4`](https://github.com/doctor-school/ds-platform/commit/8b3abd4e224326a56958b0e8fb3a49f8465b1f3d), [`d2f3d91`](https://github.com/doctor-school/ds-platform/commit/d2f3d91dcae0e6be16cb50c9c598dfd000f4a678), [`3f5fb3e`](https://github.com/doctor-school/ds-platform/commit/3f5fb3efc32cb9b49e61662a57e79157e52fc2eb), [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2), [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2), [`4016b60`](https://github.com/doctor-school/ds-platform/commit/4016b60050758927b682d76baae9cddbfd2d9330), [`a8eed16`](https://github.com/doctor-school/ds-platform/commit/a8eed16a5c10884386df93c1af1fd650296ef2d9), [`1a6572d`](https://github.com/doctor-school/ds-platform/commit/1a6572de022247474a1209c9ba4f0409ba1b51a4), [`c5b00a4`](https://github.com/doctor-school/ds-platform/commit/c5b00a46231c2505c378df27fc0856f07260483b), [`0b41632`](https://github.com/doctor-school/ds-platform/commit/0b41632eda3cdbbf574fe202624bbdf6b1e754e3), [`0d8d973`](https://github.com/doctor-school/ds-platform/commit/0d8d973b1e42c3ec60635d8856c1f65dc2085265), [`d2df276`](https://github.com/doctor-school/ds-platform/commit/d2df276fae7fa13cedbd6c3ba22a628908b7b1d0), [`f7405fb`](https://github.com/doctor-school/ds-platform/commit/f7405fb4e9b9a68f3fa353d469056d188229b415), [`afb9041`](https://github.com/doctor-school/ds-platform/commit/afb90416e89733c738cca23832c98a741077d1ec), [`0d4da1f`](https://github.com/doctor-school/ds-platform/commit/0d4da1f1f7cbdf106e09e1907dc2d07d5478591f), [`8c46e5a`](https://github.com/doctor-school/ds-platform/commit/8c46e5a7a9c912d43e9dbe69c46810cbbc2f5a1b), [`da58550`](https://github.com/doctor-school/ds-platform/commit/da585506e07514d57ce6fd8083a1c28c8b543cb5), [`65af6b1`](https://github.com/doctor-school/ds-platform/commit/65af6b1b8c7490cb0982233a3c41fa4bf0009da1), [`5c52004`](https://github.com/doctor-school/ds-platform/commit/5c52004c3403f167dd0d89a4544defd3a6a172c3), [`477fb14`](https://github.com/doctor-school/ds-platform/commit/477fb1436b9796becaf35b3f390576afc2e15bc0), [`d752f97`](https://github.com/doctor-school/ds-platform/commit/d752f970b3931bb6a5d2699800a1466254471145), [`59ba497`](https://github.com/doctor-school/ds-platform/commit/59ba49768494c1dd54cd8f3a86ca38e745dfb1e5), [`4fcb5c7`](https://github.com/doctor-school/ds-platform/commit/4fcb5c756b1b7fcb6cade20c32f1d4c96193ea2a), [`53e43e0`](https://github.com/doctor-school/ds-platform/commit/53e43e0d5ebdab6e93517e9b8cd149e487284a33), [`6d58229`](https://github.com/doctor-school/ds-platform/commit/6d58229bb05897b4e121b7e2f56a22dcf2f73de4), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`8735745`](https://github.com/doctor-school/ds-platform/commit/8735745144c3cee0815777dd4f72cce6d331e3e0), [`a96324a`](https://github.com/doctor-school/ds-platform/commit/a96324ad91d0598643e8dccedf71e41c7c6feed2), [`94e9c36`](https://github.com/doctor-school/ds-platform/commit/94e9c36ccdaa90005a9a9958279b6b521e5bbf8a), [`0614f2c`](https://github.com/doctor-school/ds-platform/commit/0614f2c6ac5c52fe7b7b107505c0fdcf2cd29d1b), [`6040122`](https://github.com/doctor-school/ds-platform/commit/6040122fdbe6d98643612e1a3ad851b0861257a0), [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6), [`e712be2`](https://github.com/doctor-school/ds-platform/commit/e712be27b7564e1a925532377002638c1164489b), [`0212f80`](https://github.com/doctor-school/ds-platform/commit/0212f80678da2fb087688192404cf0c5447f1521), [`d8ab3cf`](https://github.com/doctor-school/ds-platform/commit/d8ab3cfd6532eec4e41db63a5953a4d114c50d82), [`c8c05f2`](https://github.com/doctor-school/ds-platform/commit/c8c05f2845da1edaf3376eeda5a8c0fa103ad8b7), [`33bb5c4`](https://github.com/doctor-school/ds-platform/commit/33bb5c4db4266b22af15ab557e62c5a78f10e85d), [`ee5f0d5`](https://github.com/doctor-school/ds-platform/commit/ee5f0d5cc4b86a1e6dc45722ff88cc03cf690dd5), [`fb38777`](https://github.com/doctor-school/ds-platform/commit/fb387779501473a8c19f1aaf19272b4b4bc3962e), [`7ac7bd1`](https://github.com/doctor-school/ds-platform/commit/7ac7bd1567b47af7d321d87b94a68eb171e2598b), [`0d505a0`](https://github.com/doctor-school/ds-platform/commit/0d505a0452c2579719f4d106978ec4504e6f553f), [`7ce803d`](https://github.com/doctor-school/ds-platform/commit/7ce803d52e9f4dd7df9f71d19d0e912030205174), [`95f8ef7`](https://github.com/doctor-school/ds-platform/commit/95f8ef7a0c9d1a2be9e0d2f530b6c2ad3452e27e), [`d67683f`](https://github.com/doctor-school/ds-platform/commit/d67683f69b9df535d13e9735e2931c1647d18e7f), [`b8e3b43`](https://github.com/doctor-school/ds-platform/commit/b8e3b4300efab5408ebccc70f9b6affdfe6e2eca), [`7068f13`](https://github.com/doctor-school/ds-platform/commit/7068f138748ccdda57597777f439c73794803999), [`f2a95be`](https://github.com/doctor-school/ds-platform/commit/f2a95befe89346d10265b9cea0ceb4c4cfe2396d), [`b35d573`](https://github.com/doctor-school/ds-platform/commit/b35d573a0e9e15c315cf9f8e0c641c5917f9a29f), [`459a4d7`](https://github.com/doctor-school/ds-platform/commit/459a4d750fa1ead35e69f247dbd0c2d342cd76c4), [`c0c5ca6`](https://github.com/doctor-school/ds-platform/commit/c0c5ca67601210283e4ca28d6619e881196ddcd5), [`1d044ef`](https://github.com/doctor-school/ds-platform/commit/1d044eff367955f42e720b8daede06456f7edafe), [`b4ef887`](https://github.com/doctor-school/ds-platform/commit/b4ef8870accda653433603550d8d4c1a3ccc91d8), [`83a6ac3`](https://github.com/doctor-school/ds-platform/commit/83a6ac363ff91b430a20dcff73b7032f74c22e80), [`93def2c`](https://github.com/doctor-school/ds-platform/commit/93def2ccacfc1543efac5bfa68d4f173110f2754), [`46d306f`](https://github.com/doctor-school/ds-platform/commit/46d306fe67fe63de6527ce6aed9eae7f6545c491), [`826cc75`](https://github.com/doctor-school/ds-platform/commit/826cc75e7b75a785dcd8f88652baf77ccd209bcb), [`84f9123`](https://github.com/doctor-school/ds-platform/commit/84f9123b525232a3e028e0acaf2979adeb078c79), [`4e438b3`](https://github.com/doctor-school/ds-platform/commit/4e438b35bd1ab456f7e0a33dc16a139521ee2ce0), [`55054a8`](https://github.com/doctor-school/ds-platform/commit/55054a8ee23840025ee7bc75cd0bf5da0139df63), [`027b52d`](https://github.com/doctor-school/ds-platform/commit/027b52d85873c669fdaec1c04ccc3b374ad4ddd6), [`9843583`](https://github.com/doctor-school/ds-platform/commit/98435837f4af21a6a4bd8432e85fef8e2284fc00), [`b786f15`](https://github.com/doctor-school/ds-platform/commit/b786f1510cb9b47fb8c03593d0ce49b60da953b4), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`a130564`](https://github.com/doctor-school/ds-platform/commit/a1305649303530f120c97ab77f0589bce0b8ecad), [`4fcce7a`](https://github.com/doctor-school/ds-platform/commit/4fcce7aeae9a00b0ec02acd4e9d75b4857e9db8a), [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055), [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055), [`0387fbe`](https://github.com/doctor-school/ds-platform/commit/0387fbeb2e073e0eed2399531e046462ce0f6629), [`0165568`](https://github.com/doctor-school/ds-platform/commit/01655687edcec8436f0bfe39907d9f592da49c7a), [`d47dab4`](https://github.com/doctor-school/ds-platform/commit/d47dab4959aa16ccdb711e577707f24f933c7fe9), [`e029ee1`](https://github.com/doctor-school/ds-platform/commit/e029ee1295f9d27be72f4c4982d037b80e9f7e16), [`218bd42`](https://github.com/doctor-school/ds-platform/commit/218bd4271f37f675da6ff165dd96b81bbf6d9a40), [`a626964`](https://github.com/doctor-school/ds-platform/commit/a6269644e75601b6ec519d93fff60a3eb787216c), [`582571d`](https://github.com/doctor-school/ds-platform/commit/582571de2440d10bb4ec4a2d7bb65326e46daea9), [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d), [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d), [`cc92f0e`](https://github.com/doctor-school/ds-platform/commit/cc92f0ea2b9f0f10672a00a232413a33a2f027cf), [`c926824`](https://github.com/doctor-school/ds-platform/commit/c926824c5c7de6847ba23b47d9ce2f0ec70852ef), [`7ecb3ee`](https://github.com/doctor-school/ds-platform/commit/7ecb3ee8017672a1b4a8cdcc6f264c88a5896e9f), [`f056564`](https://github.com/doctor-school/ds-platform/commit/f0565641447e7d51af8818b167d616e874420df6), [`423ea8e`](https://github.com/doctor-school/ds-platform/commit/423ea8ed3459fa6c8f1e2f47ba5b7f6850a2f4e2), [`18010a5`](https://github.com/doctor-school/ds-platform/commit/18010a5c55d7463f7bc71918f6bc4438d1cc7967), [`88ef265`](https://github.com/doctor-school/ds-platform/commit/88ef26538a9091604744bd4f7006a7ffe92616bc), [`1414aa6`](https://github.com/doctor-school/ds-platform/commit/1414aa60bc31765a8ef3900653b65e8a3b2e4efb), [`a131d18`](https://github.com/doctor-school/ds-platform/commit/a131d18bd386f04e261cf7ae65f748578ce1ffe1), [`07c580f`](https://github.com/doctor-school/ds-platform/commit/07c580ffb677467a9e9cc3954a13524f55ff0c81), [`1ecd8d7`](https://github.com/doctor-school/ds-platform/commit/1ecd8d742da488cb36a8ee9ae6375ec2b961bc81), [`807ef52`](https://github.com/doctor-school/ds-platform/commit/807ef5262ccca61160eb97770819f3491f5a098e), [`a87b36f`](https://github.com/doctor-school/ds-platform/commit/a87b36f47dede4e9c7ebb2509d4a8a11a2e0c695), [`b5a8ead`](https://github.com/doctor-school/ds-platform/commit/b5a8eadc11e92de4c6ee048527173f8d8fb51d73), [`5989849`](https://github.com/doctor-school/ds-platform/commit/59898495b4092111a9f2b19f66b506fde7e154ce), [`fa9238d`](https://github.com/doctor-school/ds-platform/commit/fa9238df95f2a1917f49a3f88645c44a765374e2), [`6ee14be`](https://github.com/doctor-school/ds-platform/commit/6ee14be5fbb3dc90fed3535326d04b87b51b8487), [`91ddb8a`](https://github.com/doctor-school/ds-platform/commit/91ddb8a3af9123e7e2c4ed30465f62920f2a6013), [`35c640c`](https://github.com/doctor-school/ds-platform/commit/35c640c64547c9963608fa361514a5e15c1c1f35), [`eaf07a6`](https://github.com/doctor-school/ds-platform/commit/eaf07a6fbb742a2bcf3a446da59a1ccab8d96942), [`3c6335f`](https://github.com/doctor-school/ds-platform/commit/3c6335f0830d8ca0762028005697f765dd07fe06), [`45f2108`](https://github.com/doctor-school/ds-platform/commit/45f21089d9e5362dabc0f8543ce3cfa7ad7b2621), [`ba703cf`](https://github.com/doctor-school/ds-platform/commit/ba703cfbd495ad3b732f43a68ca87fc796ad64f4), [`2d53b9c`](https://github.com/doctor-school/ds-platform/commit/2d53b9ce24edcfdd5232b687f9a378bab8678fde), [`d40c57e`](https://github.com/doctor-school/ds-platform/commit/d40c57e7f298438b9faf80dcf67115e8d83abc2d), [`9525710`](https://github.com/doctor-school/ds-platform/commit/95257108d5d6824dd51880f44e310f2144620db8), [`3c48092`](https://github.com/doctor-school/ds-platform/commit/3c48092b9728e1bc5e1ef18c27d1f76c1ee50a4f), [`95a69d9`](https://github.com/doctor-school/ds-platform/commit/95a69d9992029d0b1fbae6e41888d733d11372c0), [`ca9a3e4`](https://github.com/doctor-school/ds-platform/commit/ca9a3e4a643428296f1e9dc5396f53e29881722f), [`ca9a3e4`](https://github.com/doctor-school/ds-platform/commit/ca9a3e4a643428296f1e9dc5396f53e29881722f), [`8ae9c15`](https://github.com/doctor-school/ds-platform/commit/8ae9c15f908d94e49a857121c70a4e9390f1ca14), [`247b352`](https://github.com/doctor-school/ds-platform/commit/247b3524c9addd7e7ebf83a19ac8615a79b3e306), [`c754a6d`](https://github.com/doctor-school/ds-platform/commit/c754a6d5a11e8d72ef26d7cc756cc26cafda3977), [`ed94b36`](https://github.com/doctor-school/ds-platform/commit/ed94b36260d4ef98d16a9d8f0f1e1bdbd33c8449), [`dbc5624`](https://github.com/doctor-school/ds-platform/commit/dbc5624ef3cacf00d7fb60119f5045248fe22299), [`87e7143`](https://github.com/doctor-school/ds-platform/commit/87e7143dd89b7d6d9942f7008f92c64899dd8431), [`1853c46`](https://github.com/doctor-school/ds-platform/commit/1853c46b619aa78d69e4da96c6d5e1a7a02d517d), [`b7e535c`](https://github.com/doctor-school/ds-platform/commit/b7e535c34ce4bbd750c5167f750c3e88dd7b381d), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`096f73f`](https://github.com/doctor-school/ds-platform/commit/096f73ff412db2ac636cd04cb624209e7613da93), [`b1e5396`](https://github.com/doctor-school/ds-platform/commit/b1e5396f7a3516895a1e1dcd10a7fd62090d9f61), [`a4c37d2`](https://github.com/doctor-school/ds-platform/commit/a4c37d24812727cbfad64cd969446b0ee234848a), [`e26551d`](https://github.com/doctor-school/ds-platform/commit/e26551d777b683079f7dbed7f68e9ab8475a4508), [`7bb7040`](https://github.com/doctor-school/ds-platform/commit/7bb7040046f9ee2f2f4f0b3c007918bc9d2cba84), [`3ae7607`](https://github.com/doctor-school/ds-platform/commit/3ae7607a52c1143dcd1fae78b854ce627cf94b6b), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`1d53550`](https://github.com/doctor-school/ds-platform/commit/1d535508dc5f0bcb0b82964b12ecc1f74d58b52a), [`62d2b68`](https://github.com/doctor-school/ds-platform/commit/62d2b6868967ac0c4494173da3481e3524c219a8), [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0), [`026327e`](https://github.com/doctor-school/ds-platform/commit/026327eb09f34c722b68a6a50e0e2b4a3018003c), [`e33baab`](https://github.com/doctor-school/ds-platform/commit/e33baab31e3f594a62470977270848e733a20fcc), [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd), [`b0d5750`](https://github.com/doctor-school/ds-platform/commit/b0d57504a82e638ebc4475fee62943e90bd85d40), [`0f0ad57`](https://github.com/doctor-school/ds-platform/commit/0f0ad57d1e3223ab7124ff38b1363be43eb579d2), [`2680028`](https://github.com/doctor-school/ds-platform/commit/26800282aa5c1ec2e30bc099b836f8aab06b9c18), [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd), [`103c74d`](https://github.com/doctor-school/ds-platform/commit/103c74deb7f6e51c0467c520ebfd1813272000bb), [`bc6cc00`](https://github.com/doctor-school/ds-platform/commit/bc6cc0013ce4aeee6fe3b4e990030a7718a0703f), [`5912916`](https://github.com/doctor-school/ds-platform/commit/5912916deaab5efea847a94fada3f0ea232634b1), [`972ccca`](https://github.com/doctor-school/ds-platform/commit/972ccca5d12e9bbe83f2be7c0c4ca90aa9401e9e), [`82697f8`](https://github.com/doctor-school/ds-platform/commit/82697f8e81fdc31989757c83b93a96547eed06a9), [`10b79df`](https://github.com/doctor-school/ds-platform/commit/10b79df97b15616247eb2999b49359c1d6889cda), [`4053361`](https://github.com/doctor-school/ds-platform/commit/40533617334ba73a7d9e53b3bf6c6af38c56d744)]:
  - @ds/design-system@6.0.0
  - @ds/capabilities@0.2.0
  - @ds/schemas@7.0.0
  - @ds/api-client@3.0.0
  - @ds/learning@0.1.0
  - @ds/congress-submissions@0.2.0

## 3.0.0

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

- [#1891](https://github.com/doctor-school/ds-platform/pull/1891) [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-24 — the event form has one place to name speakers. The free-text
  «Спикеры» section is removed from `components/event-form.tsx` (and from the
  create page's defaults, the form schema, the field list and the update vars);
  the experts panel no longer renders the legacy match/unmatch affordances, and
  the `LEGACY_SPEAKER_CONFLICT` copy is retired from `messages/ru.json` along with
  the removed section's strings. The line-up is edited solely through the
  `event_experts` panel.

- [#1705](https://github.com/doctor-school/ds-platform/pull/1705) [`654f3ba`](https://github.com/doctor-school/ds-platform/commit/654f3baaf2dd8772de1820e2199baa982d539102) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007/014 — optimistic concurrency on admin event writes: `events.version` + `ETag` / `If-Match`

  The six admin state-changing commands (`publish`, `open`, `close`, `archive`, `mark-ended`, bare `transition`) now REQUIRE an `If-Match` validator. A request without one is refused `428 PRECONDITION_REQUIRED`; an unparseable or stale validator is refused `412 PRECONDITION_FAILED`. Every admin event read/write that returns a detail (`create`, `detail`, `PATCH`, `PUT :id/stream`, all six transitions) emits `ETag: W/"<version>"`, and the detail body carries `version`.

  Bump rationale (`repo-conventions.md` → Bump letter, "unsure → major"): `@ds/api` **major** — an existing successful call becomes a `428` for any client that does not send the header, and `412` is a new consumer-visible refusal on endpoints that previously had neither; that is a changed request contract, not an additive one. `@ds/schemas` **major** — `EventAdminDetailSchema` gains a required `version` field, so any producer of that shape must now supply it. `@ds/db` **minor** — `events.version integer not null default 1` is purely additive (migration `0031_events_version`), no existing column changed. `@ds/admin` **minor** — the lifecycle action bar now sends the rendered version as the validator, and the event detail surface follows the re-read a refusal triggers: the refusal alert clears itself once the state it describes has been replaced, and the edit + stream forms re-project from each refetched detail while keeping fields the operator has edited. Behaviour of the operator surface is unchanged when nobody else is editing.

- [#1849](https://github.com/doctor-school/ds-platform/pull/1849) [`27f3102`](https://github.com/doctor-school/ds-platform/commit/27f3102c3bc09d10b4ecda9a6d3d2ad9e58a004e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - create-event form gains «Это архивный эфир»: a legacy эфир is authored in the same form and born hidden with its recording

- [#1834](https://github.com/doctor-school/ds-platform/pull/1834) [`62a8433`](https://github.com/doctor-school/ds-platform/commit/62a8433e0bdeaba617a6ce20516ef08066a0ebfa) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - admin lifecycle bar drives the legacy broadcast machine: «Архивировать» / «Скрыть», state «Архивировано»

- [#1927](https://github.com/doctor-school/ds-platform/pull/1927) [`71f382c`](https://github.com/doctor-school/ds-platform/commit/71f382ce9b17e97ad947da94773143c378f9179e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-22: the admin «Записи» tab lists recordings through the shared instant list — server-backed search, status and kind facets, removable chips, one «Сбросить всё» and a server pager. The recordings admin collection read gains the 012 list query (`page`/`pageSize`/`q`/`status`/`kind`/`includeRetired`, retired rows excluded by default) and returns an unfiltered `slots` projection beside the filtered page, so a filter can never empty the operator's two named slots. `AdminDataList` gains two optional props (`headingLevel`, `includeRetiredLabel`), both defaulted to today's behaviour.

### Patch Changes

- [#1884](https://github.com/doctor-school/ds-platform/pull/1884) [`bd198c3`](https://github.com/doctor-school/ds-platform/commit/bd198c33d326750623b73ecea4e9cd6239abab32) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Admin expert / project / partner detail screens fit a 390px phone viewport: the heading and the status badge stack below `sm` (the [#1387](https://github.com/doctor-school/ds-platform/issues/1387)/[#1399](https://github.com/doctor-school/ds-platform/issues/1399) pattern) and the heading wraps instead of widening its flex line. The `FormDerivedNote` block breaks its derived value, so a long public link no longer pushes the page fold on a phone.
- Updated dependencies [[`4e48d2a`](https://github.com/doctor-school/ds-platform/commit/4e48d2a98cb2c288db9c589bc6fc96da43f00401), [`bd198c3`](https://github.com/doctor-school/ds-platform/commit/bd198c33d326750623b73ecea4e9cd6239abab32), [`7aba7ae`](https://github.com/doctor-school/ds-platform/commit/7aba7aef5843d34245b07b7fd52b021ff297eaa8), [`68f69b3`](https://github.com/doctor-school/ds-platform/commit/68f69b3bae1407c506891d046919583becc0ac63), [`98d9509`](https://github.com/doctor-school/ds-platform/commit/98d9509a65216edfd8d6c99a9074b82d011e4cd9), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`c120660`](https://github.com/doctor-school/ds-platform/commit/c1206608e95b365e77ff47563926452287243f32), [`f93d81c`](https://github.com/doctor-school/ds-platform/commit/f93d81c444ebf021f0562c18e8b76b3dc4354bd2), [`e926d75`](https://github.com/doctor-school/ds-platform/commit/e926d75c9c71037687fc25de37e41539a3ba3d6d), [`06209df`](https://github.com/doctor-school/ds-platform/commit/06209df8a40e21749ebfac76cc118e65934e2c84), [`6484a11`](https://github.com/doctor-school/ds-platform/commit/6484a11ff00db3e4ced30227c64ed5b251bf5c4d), [`654f3ba`](https://github.com/doctor-school/ds-platform/commit/654f3baaf2dd8772de1820e2199baa982d539102), [`a846acd`](https://github.com/doctor-school/ds-platform/commit/a846acd36863bcd6b6ad0c6aad5ba477e6f6c839), [`8c54c06`](https://github.com/doctor-school/ds-platform/commit/8c54c06f7f4ce452eb2665d4680d1ce80fe87ad1), [`ec001b1`](https://github.com/doctor-school/ds-platform/commit/ec001b1c6cce81169ef056c3c09dffec5df3460b), [`04fa58f`](https://github.com/doctor-school/ds-platform/commit/04fa58f9dcbbc0131e30bdb3cd0bb52413c05d9d), [`d565d04`](https://github.com/doctor-school/ds-platform/commit/d565d049c4597b7ab2e30d34ec673f110abcfaf7), [`d32a070`](https://github.com/doctor-school/ds-platform/commit/d32a07089ea8b9c36f8cb085cc610d238042a70e), [`e6f4eba`](https://github.com/doctor-school/ds-platform/commit/e6f4eba29b04faac067a62ad4ce9b7fcdb09cb32), [`9ea994f`](https://github.com/doctor-school/ds-platform/commit/9ea994fb52a731be7a183181f8753367386de3bf), [`57ef112`](https://github.com/doctor-school/ds-platform/commit/57ef11212e6cab3c3dde3029775688ff9cc74ed4), [`d04e10a`](https://github.com/doctor-school/ds-platform/commit/d04e10a0c24dce99c573cc33862e8ef8bc64e823), [`0e0f1cf`](https://github.com/doctor-school/ds-platform/commit/0e0f1cf895748b9185ab44e5055044ba36a37a57), [`bf0c6d8`](https://github.com/doctor-school/ds-platform/commit/bf0c6d8b2afebfe00ebe879da0aada0a1c631c3f), [`8f5ea39`](https://github.com/doctor-school/ds-platform/commit/8f5ea39ead9446fef812425d5f4e3ae9bd723495), [`71f382c`](https://github.com/doctor-school/ds-platform/commit/71f382ce9b17e97ad947da94773143c378f9179e), [`29aca1e`](https://github.com/doctor-school/ds-platform/commit/29aca1efe2e468cd5ab02ea87176e5e64ea2c3c6), [`6ac683b`](https://github.com/doctor-school/ds-platform/commit/6ac683b8bf94663a55cb6dbab542aa851220bba5), [`0e0f1cf`](https://github.com/doctor-school/ds-platform/commit/0e0f1cf895748b9185ab44e5055044ba36a37a57), [`b6f0fcd`](https://github.com/doctor-school/ds-platform/commit/b6f0fcde0872ac1c9517498cfb101cac3c42fd09), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`439e749`](https://github.com/doctor-school/ds-platform/commit/439e74902873f9c3bb0900e73ad393f7c192be1e), [`5a8e03f`](https://github.com/doctor-school/ds-platform/commit/5a8e03f0746ffcc3b8fb7260d906785f4b7b9a0e), [`cdd7b52`](https://github.com/doctor-school/ds-platform/commit/cdd7b52c9c64d27c976c08f4060b64f0c54830bd), [`dad13c3`](https://github.com/doctor-school/ds-platform/commit/dad13c3628625ef2ac5b67bcb4cc144b299ebb71), [`dfe3a50`](https://github.com/doctor-school/ds-platform/commit/dfe3a5098073a4d57d4656d21dd8e5b801748970), [`836cad8`](https://github.com/doctor-school/ds-platform/commit/836cad87fd5691ddfbcea3614cf1c3df4ca6b321), [`c734f7b`](https://github.com/doctor-school/ds-platform/commit/c734f7b8df04c6514550da38894ffd681f702f86), [`222667b`](https://github.com/doctor-school/ds-platform/commit/222667baccba9cfcf0b7671a582f68127db4c99c), [`68ba282`](https://github.com/doctor-school/ds-platform/commit/68ba2821bfede1afd2d10cef8e62974450e2c889)]:
  - @ds/design-system@5.4.0
  - @ds/schemas@6.0.0
  - @ds/api-client@2.0.0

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

### Minor Changes

- [#1679](https://github.com/doctor-school/ds-platform/pull/1679) [`69bbe50`](https://github.com/doctor-school/ds-platform/commit/69bbe50c16c5c7cd8a67a96603338a509369c345) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Publish completeness rules and the admin publish tab for projects, experts and partners (012 EARS-5).

### Patch Changes

- Updated dependencies [[`f8cb3f9`](https://github.com/doctor-school/ds-platform/commit/f8cb3f93c6c2512433a5840afcbdbbb0ef28a712), [`ea28861`](https://github.com/doctor-school/ds-platform/commit/ea2886168662925eb58ad522633e4a9f2bca40da), [`77d8a33`](https://github.com/doctor-school/ds-platform/commit/77d8a3369f6e5fb0cd4d8e6d2df692367d76c793), [`e987b7c`](https://github.com/doctor-school/ds-platform/commit/e987b7cb853b614bef9f901b9dba7adfd3db233b)]:
  - @ds/schemas@5.0.0
  - @ds/api-client@1.0.0
  - @ds/design-system@5.3.0

## 1.0.0

### Major Changes

- [#1622](https://github.com/doctor-school/ds-platform/pull/1622) [`e1b771f`](https://github.com/doctor-school/ds-platform/commit/e1b771fdeddc55990c67a5f903aba280d7d174b4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1606](https://github.com/doctor-school/ds-platform/issues/1606): replace free-form Expert name and editable slug authoring with structured
  family/given/patronymic fields, an optional closed selector for one eligible User,
  explicit unlink, and a server-derived public link with a copy action.

### Minor Changes

- [#1660](https://github.com/doctor-school/ds-platform/pull/1660) [`360db61`](https://github.com/doctor-school/ds-platform/commit/360db6192e658cd2f0bae47b3d616ce0463dbfa9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1297](https://github.com/doctor-school/ds-platform/issues/1297): migrate the admin project, expert and partner lists onto the approved
  `@ds/design-system` block tier — instant search and instant facets with no
  «Применить», removable chips for the applied set, one «Сбросить всё», and a
  pager that omits rather than disables a control it cannot act on; the bespoke
  list shell and the per-surface relationship search fields are removed in favour
  of one server-backed Combobox.

- [#1598](https://github.com/doctor-school/ds-platform/pull/1598) [`3833f11`](https://github.com/doctor-school/ds-platform/commit/3833f1177f9fc93d47cdc75469582069a0eb9a4b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Curated event↔topic relationships (012 EARS-11). An event is filed under topics the catalogue already holds — the new «Темы» tab on the event detail links, retires and restores them through the §3.1 preview→confirm gate, with no inline topic creation and no delete. The admin surface is served by `/v1/admin/event-topics` (list filtered by either endpoint, create, transition-specific lifecycle-impact/retire/restore) and the public reads by `/v1/public/events/:idOrSlug/topics` and `/v1/public/topics/:idOrSlug/events`. The event's own `specialties[]` free-text axis is left untouched by every one of these paths.

- [#1636](https://github.com/doctor-school/ds-platform/pull/1636) [`3a13d7c`](https://github.com/doctor-school/ds-platform/commit/3a13d7cca9ec57062a8c102ef811471a7eb86651) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1610](https://github.com/doctor-school/ds-platform/issues/1610): author all five taxonomy relationships from either endpoint with one retained command, bounded server search, and the canonical in-dropdown Combobox.

- [#1597](https://github.com/doctor-school/ds-platform/pull/1597) [`16dfd8b`](https://github.com/doctor-school/ds-platform/commit/16dfd8bb0388caff1a91032ee44d6c3ade0528ad) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-18 — `MarkEventEnded`: a `platform_admin` can move a published event straight to `ended` when the эфир happened off the platform, without opening a room. New `POST /v1/admin/events/:id/mark-ended` (Idempotency-Key required; refuses with `EVENT_NOT_PAST` when the scheduled end is still ahead and `INVALID_TRANSITION` from any other origin or once a room was ever opened), the `published → ended` edge in the `LIFECYCLE_TRANSITIONS` SSOT, and the admin action «Отметить завершённым (трансляция прошла вне платформы)» — offered only when the server's `validTransitions` carries the edge. The lifecycle action table is now keyed on the `(origin, target)` pair, so `live → ended` keeps firing `close` while `published → ended` fires the new command.

- [#1599](https://github.com/doctor-school/ds-platform/pull/1599) [`ba859b3`](https://github.com/doctor-school/ds-platform/commit/ba859b3d90fe7a9436dd677f92045ccbd79e8dbb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Project↔expert and project↔partner relationships (012 EARS-9 / EARS-10). A project now carries its people and its sponsors as first-class curated links: experts are listed with a `curator | member` role under an at-most-one-active-curator invariant (a published project is never committed with zero or two curators), and the curator seat is handed over by the atomic, version-checked `POST /v1/admin/projects/:id/replace-curator` rather than by a second create. Partners carry `isPrimary` as an ordinary row attribute — a second active primary is refused with 409 `RELATIONSHIP_CONFLICT` and zero mutation — and `PublicProjectSummary.primaryPartner` is now populated on every public route that emits it, through one shared builder instead of a copy per vertical. Admin surfaces: `/v1/admin/project-experts` and `/v1/admin/project-partners` (list filtered by either endpoint, create, patch, retire, restore); public reads: `/v1/public/projects/:idOrSlug/{experts,partners}`, `/v1/public/experts/:idOrSlug/projects`, `/v1/public/partners/:idOrSlug/projects`. Two new admin panels are embedded bidirectionally on the project, expert and partner detail pages.

- [#1575](https://github.com/doctor-school/ds-platform/pull/1575) [`9ee8b78`](https://github.com/doctor-school/ds-platform/commit/9ee8b78b7b3c575a5cf8ae425517040baaaf8cae) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1483](https://github.com/doctor-school/ds-platform/issues/1483) (ADR-0016 §5): the admin gains the two direction-relation sections, and the
  curated book is called what it is.

  - «Направления и специальности» — which Минздрав specialties a direction serves.
    The specialty end is a CLOSED book: it is chosen from the nomenclature, and the
    screen offers no way to author one.
  - «Смежность направлений» — which directions count as близкие, as a DIRECTED edge
    with a kind and a weight. The list says so in words, because an operator who
    reads the edge as symmetric would author half the graph they meant to. An
    authored edge's ends are locked; a retired one shows its kind/weight as text
    rather than an edit form the API would refuse.
  - The whole «Темы» vocabulary becomes «Направления» — nav, list, form and every
    RU sentence, including gender agreement. This is renamed product copy, not a
    mechanical key swap, and reads as copy.

### Patch Changes

- [#1661](https://github.com/doctor-school/ds-platform/pull/1661) [`8cfb36b`](https://github.com/doctor-school/ds-platform/commit/8cfb36bc70bb2a93d47e70cde8bf9817ed749d3a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fix the «Эксперты» panel white-screening on a failed read. The event↔expert panel
  checked presence against Refine's `result.data`, which substitutes a frozen `{}` when
  the query has no answer — the check read "loaded" for a failed read and the render then
  tripped over `list.data` / `list.total`. Presence now comes from the query itself
  (`query.data?.data`), so a failed collection read renders the existing RU error alert
  instead of a blank screen.

- [#1628](https://github.com/doctor-school/ds-platform/pull/1628) [`bd5e782`](https://github.com/doctor-school/ds-platform/commit/bd5e782a91bfadb27210220c1a8846c151e464ab) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1626](https://github.com/doctor-school/ds-platform/issues/1626): keep the Expert User selector settled on «Без учётной записи» when its
  already-empty server search closes, instead of leaving the control loading.

- [#1591](https://github.com/doctor-school/ds-platform/pull/1591) [`f5f07cf`](https://github.com/doctor-school/ds-platform/commit/f5f07cf87903eba3ba8f071e0076ca0f0e9d4682) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fix the «Записи» panel white-screening on a failed read. The panel checked presence
  against Refine's `result.data`, which substitutes a frozen `{}` when the query has no
  answer — the check read "loaded" for a failed read and the render then tripped over
  `list.eventState` / `list.data`. Presence now comes from the query itself
  (`query.data?.data`), so a failed collection read renders the existing RU error alert
  instead of a blank screen.
- Updated dependencies [[`de51447`](https://github.com/doctor-school/ds-platform/commit/de5144764860d6e3c009330d7ea4d667316be367), [`3833f11`](https://github.com/doctor-school/ds-platform/commit/3833f1177f9fc93d47cdc75469582069a0eb9a4b), [`1ec641e`](https://github.com/doctor-school/ds-platform/commit/1ec641e59b849a2e728c4bdbfdf7486a31fd6825), [`3a13d7c`](https://github.com/doctor-school/ds-platform/commit/3a13d7cca9ec57062a8c102ef811471a7eb86651), [`89e24a2`](https://github.com/doctor-school/ds-platform/commit/89e24a2b49f59887977271210b7ea5b333e339ad), [`e1b771f`](https://github.com/doctor-school/ds-platform/commit/e1b771fdeddc55990c67a5f903aba280d7d174b4), [`2d76e79`](https://github.com/doctor-school/ds-platform/commit/2d76e794ab7ef5d6ea937f2755d9819ef833042e), [`16dfd8b`](https://github.com/doctor-school/ds-platform/commit/16dfd8bb0388caff1a91032ee44d6c3ade0528ad), [`2883a90`](https://github.com/doctor-school/ds-platform/commit/2883a90d978fe1aa51edcb409ef9984fabdc585e), [`f9b61ce`](https://github.com/doctor-school/ds-platform/commit/f9b61ce678f906c31abcba507f3eff8e639e2c54), [`ba859b3`](https://github.com/doctor-school/ds-platform/commit/ba859b3d90fe7a9436dd677f92045ccbd79e8dbb), [`9ee8b78`](https://github.com/doctor-school/ds-platform/commit/9ee8b78b7b3c575a5cf8ae425517040baaaf8cae), [`dc0fcf9`](https://github.com/doctor-school/ds-platform/commit/dc0fcf9f5c7ef1569003552b244be654229c9f06), [`b1533e3`](https://github.com/doctor-school/ds-platform/commit/b1533e318780e09c96689bb7de54283bf09c0e69)]:
  - @ds/design-system@5.2.0
  - @ds/schemas@4.0.0
  - @ds/api-client@0.1.0

## 0.9.2

### Patch Changes

- Updated dependencies [[`efb730f`](https://github.com/doctor-school/ds-platform/commit/efb730f3fce255c9cbd9eee0de7cfd4ac4791d13), [`d2237c2`](https://github.com/doctor-school/ds-platform/commit/d2237c2f75e308574a7e6f1b01f8b3c1fa265a5c)]:
  - @ds/schemas@3.4.0
  - @ds/design-system@5.1.3

## 0.9.1

### Patch Changes

- Updated dependencies [[`f1a6062`](https://github.com/doctor-school/ds-platform/commit/f1a606231c5c3c5ead47465023db479fb4d3b416)]:
  - @ds/schemas@3.3.0
  - @ds/design-system@5.1.2

## 0.9.0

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

- Updated dependencies [[`f81468d`](https://github.com/doctor-school/ds-platform/commit/f81468d52165898f8c7b1f0de553917f4d0ed18b), [`2226016`](https://github.com/doctor-school/ds-platform/commit/222601672d17079eb06914a34dd894b6993dc4c3), [`d388a70`](https://github.com/doctor-school/ds-platform/commit/d388a70455b8c04eb9fe69fbb534da2765fe25a5)]:
  - @ds/schemas@3.2.0
  - @ds/design-system@5.1.1

## 0.8.0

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
  - @ds/schemas@3.1.0
  - @ds/design-system@5.1.0

## 0.7.0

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

### Patch Changes

- [#1387](https://github.com/doctor-school/ds-platform/pull/1387) [`b4a7821`](https://github.com/doctor-school/ds-platform/commit/b4a7821d2e3d191f406579be6eeeb95972b73cd3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Admin list surfaces stop clipping at phone widths. The admin chrome row (brand + nav + sign-out) now wraps below the `sm` breakpoint instead of forcing the page ~113px wider than a 390px viewport — which cut off «Выйти» and, because a horizontal swipe panned the whole page, made the events table's own scroll wrapper unreachable, so «Дата» / «Статус» / «Действия» read as clipped. The list headings on `/events` and on the shared taxonomy list shell also stack above their «Создать …» button at the same breakpoint, instead of the button overlapping the description text. Desktop rendering is unchanged.

- [#1400](https://github.com/doctor-school/ds-platform/pull/1400) [`bebf510`](https://github.com/doctor-school/ds-platform/commit/bebf510ff94062d74689cf386c847ce96a5c24ec) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The admin event screen at `/events/<id>` stops clipping at phone widths. Its header kept the pre-[#1387](https://github.com/doctor-school/ds-platform/issues/1387) single-row `justify-between`, so the event title block and the lifecycle state badge stayed side by side at every width and a realistic (long) title pushed the badge past a 390px viewport. The badge now stacks under the title below the `sm` breakpoint, matching the list surfaces. Desktop rendering is unchanged.

- [#1408](https://github.com/doctor-school/ds-platform/pull/1408) [`1c7c856`](https://github.com/doctor-school/ds-platform/commit/1c7c856a177f1592d3e781ba2a4390a5eec74e48) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Pin `next` to 16.3.0 in the portal and admin apps. Next 16.3.1 bumps its `@swc/helpers`
  dependency to 0.5.23, whose export map adds a `module-sync` condition that Node ≥22.10
  honours in `require()` — the runtime then resolves `@swc/helpers/_/*` to `esm/*.js`, while
  Next's output-file tracing still copies only the `cjs/*.cjs` variants into
  `.next/standalone`. The standalone production images therefore crash-loop at boot with
  `MODULE_NOT_FOUND` before serving a single request.
- Updated dependencies [[`74a1731`](https://github.com/doctor-school/ds-platform/commit/74a173134347ad1bafad8b54e3e16d62a4d8ec33), [`717921a`](https://github.com/doctor-school/ds-platform/commit/717921ab7da5745cff5f833bbbc049736b6a96d3)]:
  - @ds/schemas@3.0.0
  - @ds/design-system@5.0.0

## 0.6.0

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
  - @ds/schemas@2.3.0
  - @ds/design-system@4.2.0

## 0.5.1

### Patch Changes

- Updated dependencies [[`e556fbf`](https://github.com/doctor-school/ds-platform/commit/e556fbfd119d19f5940a5f4dc83aec0501359cd7)]:
  - @ds/design-system@4.1.0

## 0.5.0

### Minor Changes

- [#1220](https://github.com/doctor-school/ds-platform/pull/1220) [`15c586a`](https://github.com/doctor-school/ds-platform/commit/15c586aa0184d17a3d581e65b4acf09b2c0d1c05) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The admin login screen now tells an operator the truth when the identity service is
  down. A 503 from `POST /v1/admin/auth/login` renders a warning alert («Сервис входа
  временно недоступен…») instead of the wrong-credentials verdict, keeps the typed
  email and password (they were never checked) and leaves the submit button active.
  The uniform 401 refusal and the 429 throttling message are unchanged.

- [#1215](https://github.com/doctor-school/ds-platform/pull/1215) [`dd4868e`](https://github.com/doctor-school/ds-platform/commit/dd4868e4acf90eed9e52d7719384f8372942a3b8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Admin MFA screens now tell an operator the truth when the IdP is down. A 503 from
  `mfa/enroll/start`, `mfa/enroll/verify` or `mfa/verify` renders a warning alert
  («Сервис проверки кода временно недоступен…») instead of the wrong-code verdict,
  keeps the typed code and leaves the submit button active, and — on the enrollment
  offer — no longer bounces the operator to `/login`. The uniform 401 refusal and the
  429 throttling message are unchanged.

## 0.4.0

### Minor Changes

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

- Updated dependencies [[`823f0d3`](https://github.com/doctor-school/ds-platform/commit/823f0d319994754e6eb24092508ff5c76189cb88), [`d6b365f`](https://github.com/doctor-school/ds-platform/commit/d6b365fbeb28732c2b561f78b420ea060e96970b), [`40f50a8`](https://github.com/doctor-school/ds-platform/commit/40f50a8d316a17b00642d78de8bc64439ab0464d), [`2114512`](https://github.com/doctor-school/ds-platform/commit/2114512b17822587280804a012b875e1512d4343)]:
  - @ds/schemas@2.2.0
  - @ds/design-system@4.0.2

## 0.3.0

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

### Patch Changes

- Updated dependencies [[`88bc412`](https://github.com/doctor-school/ds-platform/commit/88bc412cb3620e83202979c9026e8505d3a696d1), [`7355ade`](https://github.com/doctor-school/ds-platform/commit/7355adea6c7d76b471deecdee774f339ce049750)]:
  - @ds/schemas@2.1.0
  - @ds/design-system@4.0.1

## 0.2.10

### Patch Changes

- Updated dependencies [[`326df3c`](https://github.com/doctor-school/ds-platform/commit/326df3cce477af6792d9f282e594888784cab69a), [`807887e`](https://github.com/doctor-school/ds-platform/commit/807887e60668264b467e943f61d2e7e30ebbb335)]:
  - @ds/schemas@2.0.0
  - @ds/design-system@4.0.0

## 0.2.9

### Patch Changes

- Updated dependencies [[`f09fecd`](https://github.com/doctor-school/ds-platform/commit/f09fecd905942d611f80717fdf69c465d4efa244)]:
  - @ds/design-system@3.1.0

## 0.2.8

### Patch Changes

- Updated dependencies [[`62892f6`](https://github.com/doctor-school/ds-platform/commit/62892f683c34885bb02b760480f4fb68b0283c7e), [`c717a70`](https://github.com/doctor-school/ds-platform/commit/c717a70e3c587ffbec36239bc030d64dc724f765)]:
  - @ds/design-system@3.0.0

## 0.2.7

### Patch Changes

- Updated dependencies [[`6e69dca`](https://github.com/doctor-school/ds-platform/commit/6e69dca014cddd58fe3d3fb3948dfe1b24143540), [`5b725d7`](https://github.com/doctor-school/ds-platform/commit/5b725d733f653a6d45cc8c2bffaba85764aaad26), [`4e09ff2`](https://github.com/doctor-school/ds-platform/commit/4e09ff212b6fb808f4e0c7b70cf72f1b84cc3f8c), [`6b6b36f`](https://github.com/doctor-school/ds-platform/commit/6b6b36f4267a96bb696a98acdf53024a7037d3cd), [`2ff3a77`](https://github.com/doctor-school/ds-platform/commit/2ff3a77344b9f691603f8f433a57d4a7a3adbaf3), [`77931ba`](https://github.com/doctor-school/ds-platform/commit/77931bae0b435ae6af9238a9d195c95b8ab5638e)]:
  - @ds/design-system@2.0.0

## 0.2.6

### Patch Changes

- Updated dependencies [[`036ad36`](https://github.com/doctor-school/ds-platform/commit/036ad361041800f28509077c53c5f2abc4fb0651), [`3f9cca7`](https://github.com/doctor-school/ds-platform/commit/3f9cca7cead1783cf956f9d6fa6249e9246d52e4), [`952645b`](https://github.com/doctor-school/ds-platform/commit/952645b4ea780989996d4a1e00a18ec8e0718fde), [`0cbe990`](https://github.com/doctor-school/ds-platform/commit/0cbe9904884bcf6d6b2e4801e3f85726be549cc7)]:
  - @ds/design-system@1.3.0
  - @ds/schemas@1.4.0

## 0.2.5

### Patch Changes

- Updated dependencies [[`0a49a96`](https://github.com/doctor-school/ds-platform/commit/0a49a9678325f66e56b5ea4c35c28d8a2d5a9344)]:
  - @ds/schemas@1.3.0
  - @ds/design-system@1.2.1

## 0.2.4

### Patch Changes

- Updated dependencies [[`33f2156`](https://github.com/doctor-school/ds-platform/commit/33f2156dfb2da61cfd5e7657d7a158eaa25122eb), [`325fef7`](https://github.com/doctor-school/ds-platform/commit/325fef762d4f36db282d2d6d07905145584673f8)]:
  - @ds/schemas@1.2.0
  - @ds/design-system@1.2.0

## 0.2.3

### Patch Changes

- Updated dependencies [[`3dd3039`](https://github.com/doctor-school/ds-platform/commit/3dd303994ae9f7b439bd85282938940fbde36ab4)]:
  - @ds/design-system@1.1.0

## 0.2.2

### Patch Changes

- Updated dependencies [[`29ae731`](https://github.com/doctor-school/ds-platform/commit/29ae731096a929745d64800e97d059bded702605), [`54e425d`](https://github.com/doctor-school/ds-platform/commit/54e425dda80c41de342e87c3b405bc7c1606197f)]:
  - @ds/schemas@1.1.0
  - @ds/design-system@1.0.0

## 0.2.1

### Patch Changes

- [#697](https://github.com/doctor-school/ds-platform/pull/697) [`2e8e20c`](https://github.com/doctor-school/ds-platform/commit/2e8e20c5c4c2f9d490d814d40adae679179b1b08) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(auth): redirect authenticated sessions away from auth surfaces to their destination ([#675](https://github.com/doctor-school/ds-platform/issues/675))

  An already-authenticated visitor could still open the portal auth surfaces
  (`/login`, `/register`, `/reset`, `/verify`) and the admin `/login`, and re-walk
  the whole register→verify→login flow. Now an authenticated visitor hitting any of
  those surfaces is redirected to their destination (portal → `/account`, admin →
  the `events` root) with no auth form rendered: the portal wires a single session
  guard into the shared `<AuthShell>`, and the admin wraps its login form in Refine's
  `<Authenticated>`.

## 0.2.0

### Minor Changes

- [#660](https://github.com/doctor-school/ds-platform/pull/660) [`651fe53`](https://github.com/doctor-school/ds-platform/commit/651fe530c89d4197f9924cf3e01065b237cb93f9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(admin): 007 admin integration + full-arc browser E2E ([#595](https://github.com/doctor-school/ds-platform/issues/595))

  The `apps/admin` app (Next.js 16 + **Refine** CSR shell, ADR-0004 §3/§5) now
  carries the **feature 007** event-admin surface end-to-end — the operator/director
  tooling that authors the webinar aggregate the rest of the epic reads. This is the
  `user-facing` vertical-slice deliverable no single EARS handler owns (requirements
  Verification `all` row): the Refine admin↔API wiring plus the browser run of the
  full arc.

  - **Refine wiring** — a custom REST **data provider** over `/v1/admin/events`
    (list / detail / multipart create+edit with program-PDF upload / stream config /
    the named lifecycle transitions), an **auth provider** over the shipped 003 BFF
    (`/v1/auth/*`, same-origin `__Host-ds_session` proxy — 007 adds no auth
    primitive), and an **access-control provider** gating on `platform_admin`.
  - **Event surface** — a list (all states, lifecycle badge, air time in МСК), a
    create/edit form (full aggregate + ordered free-text speakers + replaceable
    program PDF), the stream config (closed enum `rutube | youtube` + embed ref), and
    a lifecycle action bar whose offered actions derive **only** from the
    server-supplied `validTransitions` (the UI offers only valid moves; the api guard
    is the authority — EARS-7).
  - **EARS-8** — the surface bounces a non-`platform_admin`; the api `AuthzGuard`
    refuses `doctor_guest`/public on every write regardless of the UI.
  - **EARS-9** — one source of truth asserted across every lifecycle state against
    the 004 read models (`apps/api/test/admin/state-single-source.e2e-spec.ts`): the
    state 007 writes is exactly what the public page + listing resolve; the aggregate
    carries one lifecycle field, no legacy boolean visibility scatter.
  - **EARS-10** — RU admin surface, no hardcoded user-facing string (the
    `no-hardcoded-display-string` ESLint gate now covers `apps/admin`); every absolute
    time renders in МСК from the canonical instant (asserted with a Playwright
    `timezoneId` override).
  - **EARS-11** — stock Refine + `@ds/design-system` (adopt-before-bespoke recorded;
    no admin canvas exists — Stage-A gap), token-lint green.
  - **Browser E2E** — `apps/admin/e2e/` translates `007-scenarios.feature` via
    **playwright-bdd**: the full arc (create → publish → configure stream → open →
    close → archive) plus invalid-transition / closed-provider-enum / МСК-no-drift /
    non-admin refusal, on the live dev stand (real Postgres + Zitadel + MinIO). A
    manual, dev-stand-gated gate (not CI), mirroring the portal e2e tier.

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

### Patch Changes

- [#669](https://github.com/doctor-school/ds-platform/pull/669) [`af1aa1e`](https://github.com/doctor-school/ds-platform/commit/af1aa1e7d6a110f97b9cdbc1eb786b50f9c25ef5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add a one-click «← К списку мероприятий» back-to-list affordance to every inner
  admin screen (create + edit), so the operator is never stuck in a navigation
  dead-end from the event page (Stage-B feedback on [#660](https://github.com/doctor-school/ds-platform/issues/660)). Adopts the owned
  `@ds/design-system` `Link` primitive (token-only, blue.700), copy via the RU
  catalog.
- Updated dependencies [[`774f018`](https://github.com/doctor-school/ds-platform/commit/774f01864032e0f95d5f11d56ec7e784ebc8d70a), [`70f5e3e`](https://github.com/doctor-school/ds-platform/commit/70f5e3e80c90a1738096c2909165a682dd6ee9c7), [`67b3da5`](https://github.com/doctor-school/ds-platform/commit/67b3da505dcfc35fac2b7ba7dd13e6d8d0bcec1e), [`ce4b05d`](https://github.com/doctor-school/ds-platform/commit/ce4b05dd06d5d0c2ed39e04b87f7cca2d396185b), [`1547fa4`](https://github.com/doctor-school/ds-platform/commit/1547fa4afa1ffcf84290e28a9b2eef368743763c), [`31b97f2`](https://github.com/doctor-school/ds-platform/commit/31b97f246adfad18d56c336a6559234b1a26c26a), [`e3ce9eb`](https://github.com/doctor-school/ds-platform/commit/e3ce9eb7780d283d52e32321e1fc145ec1720981), [`59bbc2e`](https://github.com/doctor-school/ds-platform/commit/59bbc2ed5ff990402c97f755b230a03696c84ff3), [`f20f1da`](https://github.com/doctor-school/ds-platform/commit/f20f1da596fce75b03c6696b968e52f95566934c), [`b46b15a`](https://github.com/doctor-school/ds-platform/commit/b46b15ad2e7b37d0129db0461240979544438c10), [`2993933`](https://github.com/doctor-school/ds-platform/commit/29939330ee4c3e904842e699e512fe632d8deb9f), [`1b80b39`](https://github.com/doctor-school/ds-platform/commit/1b80b39a7e69c490425d96fd0eedab1bb63d24e7), [`c99ba53`](https://github.com/doctor-school/ds-platform/commit/c99ba534eb7b7e3b1816b43baa7b645edec98550), [`074d2e7`](https://github.com/doctor-school/ds-platform/commit/074d2e78c828fe86687c31038ed61e7285e681d9), [`ae1465d`](https://github.com/doctor-school/ds-platform/commit/ae1465d24c3aa4e9cabe13e8f5036bebb3852180), [`bac9f1e`](https://github.com/doctor-school/ds-platform/commit/bac9f1eaceca4fb20da17b4e1bdba5fe8effdd66), [`05f0964`](https://github.com/doctor-school/ds-platform/commit/05f0964d92f288ba58e05364e82ae01076afb9e2), [`da579b0`](https://github.com/doctor-school/ds-platform/commit/da579b0450b90ea48e40c37f5c7051b3e32e6f75), [`6bdb1c3`](https://github.com/doctor-school/ds-platform/commit/6bdb1c308506b5a5394cfa38fb6c7fd600a4e87a), [`c959008`](https://github.com/doctor-school/ds-platform/commit/c9590083f62c08b274311dbfe101ba914425d873), [`9d5fc7c`](https://github.com/doctor-school/ds-platform/commit/9d5fc7c14cc44a0e4db071329e8581ddc3d5a211)]:
  - @ds/design-system@0.8.0
  - @ds/schemas@1.0.0
