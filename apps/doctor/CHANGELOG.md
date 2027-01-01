# @ds/doctor

## 1.0.0

### Major Changes

- [#2711](https://github.com/doctor-school/ds-platform/pull/2711) [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Events storefront wave 2 ([#2028](https://github.com/doctor-school/ds-platform/issues/2028)), PR 2.4: both storefronts render the one events feed view of `@ds/events-storefront` per the events-feed canvas — the head with the «Прошедшие | Будущие» tense tabs, «Идёт сейчас» (at most two strips, bounded refresh, its own error and retry), the signed-in reader's three nearest «Мои события», and the day feed whose «Показать ещё N из M» (N the events the next step adds, M all that remain) widens the horizon in the URL («Будущие» forward, «Прошедшие» back) on every URL, the bare `/webinars` and `/webinars?tense=past` included. Cards show the kind and the format, «Коллег записались: N» on upcoming and live cards, «N Pul» only when Pul is required, «НМО» / city / seats when present; a past card reads «Запись · <длительность>» with «Смотреть запись» when a recording is published and «Без записи» otherwise; online and hybrid times follow the viewer zone. A legacy Academy listing URL (`tab`, `cursor`, `cursorTrail`, `page`) permanently redirects to its canonical feed URL. The doctor feed's own composition, live block and resume scroll are removed; the guest account band and the card action leave the feed (a card is one link to its event page).

  **Breaking (`@ds/events-storefront`):** `MAX_CURSOR_TRAIL`, `fetchEventListing`, `fetchEventListingWithCursorFallback`, `InvalidEventCursorError` and `EventListingInput` are removed (the feed reads the horizon, never a cursor trail); the `./adapters` page model requires `nextBatch`, and an Academy listing page without its horizon is refused as a failed read. **Breaking (`@ds/portal`, `@ds/doctor`):** the Academy `/webinars` cursor paging and the doctor feed's own composition are replaced by the shared feed view.

### Minor Changes

- [#5316](https://github.com/doctor-school/ds-platform/pull/5316) [`83ff066`](https://github.com/doctor-school/ds-platform/commit/83ff066c62000b5879586f393996766e79b0b85b) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 004 EARS-12 ([#5311](https://github.com/doctor-school/ds-platform/issues/5311)): every full date of an event carries its year, the current year included — the day headings and the cards of the lists, the day agenda of the month, «Мои события», the lists of an expert and a partner, the event card at the sign-in, the calendar leaf and the link name of an event in a course path, and the reschedule and cancellation letters. `formatEventTime` returns it as `fullDate` («16 июля 2026») and `dayLabel` («16 июля 2026, четверг»), without «г.». A month cell and a heading that already names the year do not change.

- [#5218](https://github.com/doctor-school/ds-platform/pull/5218) [`e0efb4a`](https://github.com/doctor-school/ds-platform/commit/e0efb4a5a2f684f68595dbc68eed8b9429982745) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 004 EARS-12 ([#5206](https://github.com/doctor-school/ds-platform/issues/5206)): the zone label beside every event time counts from Moscow time — «МСК», «МСК+7», «МСК−1» (the minus sign U+2212), «МСК+2:30» — and replaces «GMT±N» on both storefronts, in the sign-in card and in the room. `formatEventTime` takes the difference between the shown zone and Moscow at the start of the event, so a zone with daylight saving can read differently in July and in January. Which zone an event is shown in does not change.

- [#5249](https://github.com/doctor-school/ds-platform/pull/5249) [`3e39ff9`](https://github.com/doctor-school/ds-platform/commit/3e39ff99fe82497cee17e47f47e24777d04982e3) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 006 EARS-20, EARS-22…EARS-24, EARS-26 ([#5233](https://github.com/doctor-school/ds-platform/issues/5233)): the live room of both storefronts plays a Kinescope broadcast. `GET /v1/events/:idOrSlug/room` carries `stream.viewerToken` (`{ value, expiresInSec }`) for `kinescope` and `null` for every other provider or without a signing key; only a registered doctor in a `live` event gets it. Before the studio's signal and after a long loss of it the room shows a waiting state and brings the picture up by itself, with no reload; a failure keeps its two automatic retries and «Перезапустить плеер», and a minute of playback gives the retries back. The end of a stream, which the Kinescope player reports only as a pause, is read from its HLS playlist. A recording at the same link is never shown. A broadcast longer than its token goes on: the room reads its grant again before the next player. Attendance minutes and the other four providers are unchanged. Before the scheduled start the phone eyebrow «Эфир не начался» is muted.

- [#4711](https://github.com/doctor-school/ds-platform/pull/4711) [`492f37a`](https://github.com/doctor-school/ds-platform/commit/492f37ae4de5086a7b6366c9b6d40a6283b10d1a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 018 EARS-5 ([#1500](https://github.com/doctor-school/ds-platform/issues/1500)): `GET /v1/storefront/feed/{specialty}/schools` answers `FeedSchools` — every open school of the specialty's own directions in read order (`kind: "school"`, 023's course and lesson counts), the first followed by at most `FEED_SCHOOL_COURSES_LIMIT` (1, the block's depth in the read contract — LD-3; a later school's courses are on its school screen) of its published courses (`kind: "course"`, `lessonCount` = its published lessons, 023 D13, the signed-in doctor's 023 course `state`, null for a guest), and the published schools with no published course in `preparing` («Готовится», with the school's own `soonNote`). Public, `private, no-store`; an unknown specialty is the feed's 404 as on the sibling reads; no project, project id or price is a field. A course carries `partner`, the 023 EARS-22 public partner name its 024 partner mark shows, plus `document` and `nextLessonNumber`, the 023 school-read card fields, so the one course card of `@ds/learning/ui` (`courseCard`, shared with the 023 school screen) draws a course alike on the feed and on its school screen. The design-system `FeedCard` content variant gains `featured`, the canvas large size of a block's lead card. `LearningDoctorService.schoolsOfDirections` reads every school of the feed in one batch (a fixed number of queries) over the same course-read core and school status as the 023 school read, so publication, the `open`/`soon` rule and per-doctor states stay 023's. `schools` joins `SpecialtyFeed.blocks` between events and «Зачем это мне», and the doctor sees the «Школы и курсы» block in the specialty feed: every open school and the read's course as content cards in read order, drawn as the read answers with no host-side selection (the first school featured; 023 copy, «N уроков», the course document, the partner mark of a partner course), a preparing school as «Готовится» with its note, an empty block saying so in a dashed frame with «Смежные области ↓» and «Общие события платформы →» (`/events?specialty=all`), a skeleton while it loads and its own «Повторить» on a failed read.

- [#5019](https://github.com/doctor-school/ds-platform/pull/5019) [`bb3eab5`](https://github.com/doctor-school/ds-platform/commit/bb3eab599c5154a8730787fceb87ff3e6dd97d1e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 018 EARS-6 ([#1501](https://github.com/doctor-school/ds-platform/issues/1501)): `GET /v1/storefront/feed/{specialty}/lessons` answers `FeedLessons` — `{ lessonOfTheDay }`, one lesson per Moscow calendar day, the same for every reader of the specialty, or null when none qualifies. The candidates are the lessons of the published courses of the specialty's own directions that a doctor with no progress can start (not locked, not hidden, at least one step), in read order; the day's number picks one, with no storage and no job (`LearningDoctorService.lessonOfTheDay`, a fixed number of queries). The payload is the lesson's public metadata: title, length, course, school, the day it is chosen for and `href` to its first step (`doctorStepPath`); `state` is `gate` for a guest, `started` / `done` / null for a signed-in doctor. Public, `private, no-store`; an unknown specialty is the feed's 404 as on the sibling reads. `lessons` joins `SpecialtyFeed.blocks` between the schools and «Зачем это мне», and the doctor sees the «Уроки» block in the specialty feed: the lesson of the day as one featured content card with its school, course and length, leading to the lesson's first step; a started lesson says «Продолжить →», a done one carries its mark, a guest's card says «нужна регистрация» and leads to registration and back to the feed. Without a lesson the block says so; it has its own skeleton and its own «Повторить» on a failed read. The spec drops the mobile-application line until the application exists and the all-lessons link for good.

  018 EARS-11: the doctor storefront's auth flow admits a specialty feed (`/feed/<code>`, `routes.feed`) as a return target, so a guest who registers or signs in from the lesson card lands back on that specialty's feed. The Academy declares no feed and is unchanged.

- [#4837](https://github.com/doctor-school/ds-platform/pull/4837) [`e671d42`](https://github.com/doctor-school/ds-platform/commit/e671d42a3993cf4903b5e430a274a9b3c63c0661) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-2 / EARS-4 / EARS-10 / EARS-13 / EARS-16 / EARS-28 / EARS-31 ([#4013](https://github.com/doctor-school/ds-platform/issues/4013)): two step types of a lesson — `microlearning` (1…30 cards, each with an optional illustration) and `clinical-case` (1…20 stages, each with an optional question).

  Server. `POST` / `PATCH /v1/admin/learning/steps` take the two payloads; the ids of cards, stages and options are the server's. `PUT` / `DELETE /v1/admin/learning/steps/{id}/cards/{cardId}/image` store and release a card's illustration: an upload is refused before its body is read when the step cannot take it, and names the file as the refused field. The doctor's facts gain `card-viewed`, `case-answered` (the first answer stands) and `case-end` (refused while a question has no answer). Every step read carries `reader`, an opaque value of the person it was made for; a fact may send it back as the optional `reader` and is refused with `409 LEARNING_READER_CHANGED` when another person has signed in since. Publishing a lesson again keeps what a doctor had finished when a card or a question was added. The golden seed holds the course `golden-course-content-steps`.

  The doctor reads a card at a time, and walks a case a stage at a time and past a question only once the answer is stored. At the first report refused because another person has signed in or the session ended, the step of any type stops and reports nothing more, a playing Kinescope or Rutube video is paused, and one alert says which of the two happened and offers a reload; nothing is read for the new person before it, and the progress of the previous person is never counted for another. For that pause `RecordingPlayer` gains `controlRef` with `pause()` and `@ds/room` `providerPauseCommand`.

  Staff compose the two types on the admin lesson screen: they order cards and stages and upload an illustration. A refused save keeps what was typed, and a save over another window's change warns first.

- [#4884](https://github.com/doctor-school/ds-platform/pull/4884) [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-59/60/61 ([#4839](https://github.com/doctor-school/ds-platform/issues/4839)): the screens of the events in a lesson. The course path of the doctor storefront shows a lesson's events after its last step: a calendar leaf on a branch beside the line, the kind, weekday and time, the title in at most three lines and the state, or «Вы записаны». It links to the event page, carries no lock, and «Начать курс» / «Продолжить» still point at a step. Every step screen of such a lesson, a locked one and a guest's included, shows «Событие к уроку» / «События к уроку» with the card of the events feed, through the new `@ds/events-storefront/event-cards`. On the admin lesson screen staff add events through the event picker, whose options name the date and the state, put them in order and remove them, on a draft and on a published lesson alike; each event says whether doctors see it and why not, and a refused choice says why on the field until another is picked. `Link` of `@ds/design-system` gains the variant `title`: a title of at most three lines, underlined on each.

- [#4949](https://github.com/doctor-school/ds-platform/pull/4949) [`a7f0966`](https://github.com/doctor-school/ds-platform/commit/a7f0966240c116ef078743fc831a8574d5395359) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-62…EARS-65 ([#4880](https://github.com/doctor-school/ds-platform/issues/4880)): an event of a lesson can be required, and a course that has required events is done only when the doctor took part in each, in its replacement or in its substitute; lessons, steps and their unlocks do not depend on it. On the course path a required event stands on the line itself with «Участие обязательно», «Вы участвовали» or «Участие не отмечено»; the step screen says the same above the event's card, and when only required events are left the course says so. In the admin the lesson's event section sets the participation, names a substitute, marks a doctor by hand and shows which events need action. In the API staff set the participation and a substitute with `PATCH /v1/admin/learning/lesson-events/:id` (or on add), see how many doctors a change affects with `POST …/lessons/:id/events/preview` and choose whether earned completions stay, and record participation by the account's email with `POST …/lesson-events/:id/marks`. On a course that was ever published a change of requirements needs `learning_rules_editor`. The admin lesson read names the required events that need action and why. The course path and the lesson read carry `attendance`, `awaitingReplacement` and `hasSubstitute` on a required event, and the path carries `requiredEventsLeft` when only required events are left. A course completed earlier stays completed unless the staff member chose otherwise, also when the doctor finishes it while the change is being saved. A required event counts from the first publish of its lesson on, also while the lesson is unpublished for an edit: unpublishing and publishing it again completes no course for a doctor who did not take part, and while it is unpublished its requirements cannot be changed. The admin lesson read carries `requirementsInForce`. A change, a publish, an attendance mark or the end of an event that waits too long for another change answers `503 RESOURCE_BUSY` instead of a 500, and the admin says to repeat it. Migration `0102_4880_required_events` adds `learning_lesson_events.substitute_for_id`, `learning_lessons.first_published_at` (filled for the lessons published now), the subject of a rule change and an index on the replacement marks of `audit_ledger`.

- [#4581](https://github.com/doctor-school/ds-platform/pull/4581) [`752ae8f`](https://github.com/doctor-school/ds-platform/commit/752ae8f6292c7b92962be27872389b63a3e96f14) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-44…53 ([#4574](https://github.com/doctor-school/ds-platform/issues/4574)): lesson video on Kinescope. Staff upload a lesson video right on the lesson composition screen and in every series part: the browser sends the file in 16 MiB parts straight into the private DS bucket with its own uploaded share, the API completes the upload and hands the master to Kinescope, and the field shows `sending`, `processing`, `done` or `error` with its reason, with «Отправить заново» for a stored master; the source becomes `kinescope` only when Kinescope reports the video done, the earlier source playing until then, and a lesson whose video is not done is refused publish. Hand-typed provider pickers no longer offer `kinescope`. The API gains the Kinescope typed client, the handoff with its deterministic duplicate rule, the Basic-auth webhook, the reconciliation sweep, the `drmAuthToken` of the doctor's step read and the `drm-auth` callback (200/403, fail-closed). On the doctor storefront a `kinescope` video step or series part plays in the Kinescope IFrame API player with that token, its `TimeUpdate` and `DurationChange` feeding the step's watched share; a player error or stall shows the player failure state and a retry re-creates the player.

- [#4785](https://github.com/doctor-school/ds-platform/pull/4785) [`0d6c948`](https://github.com/doctor-school/ds-platform/commit/0d6c9483e85cac3b3f9870a5e02344bbd9c0d67b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-2 / EARS-16 / EARS-23 / EARS-28 ([#4013](https://github.com/doctor-school/ds-platform/issues/4013)): the partner of a download step, the lesson rating and the feedback on a partner's step, on the server. `POST` / `PATCH /v1/admin/learning/steps` take `partnerOrganisationId` (a live 032 organisation) on a `download` step and refuse it on any other type; the doctor step read carries `partner` (`{ name }`, the name `null` while the registry does not show it) and `lessonRating`, and its test body `everPassed` (the doctor has passed this test at any time; a submitted attempt now keeps whether it passed under the pass mark of its moment). `PUT /v1/me/learning/lessons/{lessonId}/rating` keeps one rating of one to five stars per doctor and lesson; `POST /v1/me/learning/steps/{stepId}/feedback` stores each feedback on a partner's step under its `Idempotency-Key` (a retry stores nothing new), answers `422 LEARNING_FEEDBACK_NOT_TAKEN` on any other step and `429 LEARNING_FEEDBACK_LIMIT_REACHED` past ten feedbacks of a doctor on a step within 24 hours. Staff read a lesson's feedback at `GET /v1/admin/learning/lessons/{id}/feedback`, newest first, without the doctor. `@ds/learning/client` gains `rateLesson` and `sendFeedback` and now reads a refusal's `errorCode`, so a test that cannot be started yet says so instead of showing the general failure. The golden seed holds partner downloads, ratings and feedback at volume.

  The admin lesson screen picks the partner of a download step (the course page's picker, now one shared field that names a saved partner outside its first page) and shows a refused organisation on that field; below the steps it lists the lesson's feedback a page at a time, without the doctor.

  The doctor's step screen marks a partner's material in its header («Партнёрский материал · <partner>», without the name while the registry does not show it) and asks «Как вам урок?» under a passed exit test, on the result and on a later visit, a later failed attempt included: one to five stars, the last pick wins even when made while an earlier one is being saved, a failed send restores the stored rating and says so. `@ds/design-system` gains the `StarRating` primitive (bespoke from the canvas: the `Button` variants carry an offset cast and 16 px icons), and `FEED_CARD_COPY.partner` takes a partner without a name.

  Under a partner's material the doctor opens «Оставить отзыв о материале» in place: the form says that Doctor.School staff read the feedback and the partner gets only an anonymised summary, refuses a blank text and names the 2000-character limit once it is passed, keeps the text when a send fails or the daily limit is reached, and gives way to the thanks when it is stored. A step without a partner offers none of it.

  The problem filter the 012, 024, 025, 033 and materials routes share no longer writes a failed query's parameters to the API log: it logs the error class, the SQLSTATE, the constraint, table and column names and the stack frames. The HTTP answers are unchanged.

- [#5084](https://github.com/doctor-school/ds-platform/pull/5084) [`4b547e2`](https://github.com/doctor-school/ds-platform/commit/4b547e23a92079bd4881378b480efdf91a70844f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-20 ([#4014](https://github.com/doctor-school/ds-platform/issues/4014)): the test-out of a lesson. A doctor who knows the material passes a later lesson by its own test: where only the order holds the lesson, the course path of the doctor storefront offers «Перейти сюда — сдать тест по пропущенному», and «Начать досрочную сдачу» opens the test on its own screen `/courses/{courseSlug}/test-outs/{lessonId}`. A pass credits the lesson and every skipped step before it, and the path goes on from the next lesson; a fail changes nothing on the path and names when the next attempt opens. A guest gets the registration gate with this address as the return target.

  Staff keep the test on the lesson's composition screen; it is no step and changes no step count, duration or completion rule. It is offered only where the rules allow it (`testOut.allowed`), with the pause of `testOut.pauseMin` after a fail. In the API: `PUT` / `DELETE /v1/admin/learning/lessons/{id}/test-out` under the lesson's version, `GET /v1/me/learning/test-outs/{lessonId}`, `POST …/attempts` and `POST …/attempts/{attemptId}/submit`; the path marks such a lesson `test-out-reachable` and carries `testOut` and `testedOut`. Migration `0115_4014_test_out_tests` lets a test belong to a lesson instead of a step.

- [#5068](https://github.com/doctor-school/ds-platform/pull/5068) [`667fac3`](https://github.com/doctor-school/ds-platform/commit/667fac32b2f6746beb230cd65278f5d942444268) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 031 EARS-5, EARS-7, EARS-9, EARS-16, EARS-20 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)): the expert page opens on doctor.school at `/experts/{slug}`. It is the page of the Academy, moved to `@ds/events-storefront/expert-page` and served by both sites from a host config; the Academy page looks and works as before. On doctor.school the names of an event's speakers, of a course author in the course header and in «Автор курса», and of a school's leading expert lead to it. There a broadcast for doctors opens on doctor.school, a broadcast for experts and a project on the Academy. The site has no experts catalogue, so `/experts` answers 404 and the page has no breadcrumb and no closing block.

  `GET /v1/storefront/doctor/events/{idOrSlug}` fills `links.speakerPages`, empty before, with the address of the expert page of each speaker. In `@ds/design-system/blocks`, `ExpertProjects` requires `projectPage`, the base of the project pages.

- [#5112](https://github.com/doctor-school/ds-platform/pull/5112) [`ef1a51a`](https://github.com/doctor-school/ds-platform/commit/ef1a51a8dcccd58df558c4faa5306176ed50761b) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 052 EARS-7, EARS-9 and EARS-10 ([#5027](https://github.com/doctor-school/ds-platform/issues/5027)), room part: a viewer who voted sees the results change without a reload. A room that lost its connection or its live channel catches up with the poll by itself, and without a live channel polls work by reads. A vote that got no answer is repeated once by the room when the poll closes or the broadcast ends; beside the end card a line says «Голос принят», «Эфир завершён, голос не принят» or, still without an answer, offers «Повторить». `WebinarRoomLayout` takes `playerNotice`, a line under the player. Polls stay switched off in production.

- [#5080](https://github.com/doctor-school/ds-platform/pull/5080) [`2757e35`](https://github.com/doctor-school/ds-platform/commit/2757e35e1be7eb30b9a268bf77e19b43c0e8edb1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 052 EARS-5, EARS-6, EARS-8 and EARS-11 ([#5026](https://github.com/doctor-school/ds-platform/issues/5026)), room part: the poll in the broadcast room of both storefronts. An open poll gets a tab beside the chat (three tabs on a phone), a dot on that tab and a line that calls to it; it never opens by itself, covers the player or takes the focus from the chat. The viewer chooses, votes once and sees the results in percent with the own choice marked; the vote is there after a reload. A closed poll stays with its results until the next one opens or the broadcast ends. The opening, the outcome of a vote and the closing are announced politely to assistive technology. A viewer who votes with the keyboard keeps the focus on the button while the vote is sent and repeated, and then goes on from the question. In the dark theme a closed tab of the room is `#AED4FB`, as on the canvas. `Button` takes `focusableWhenDisabled`. Polls stay switched off in production.

- [#3603](https://github.com/doctor-school/ds-platform/pull/3603) [`8b00db3`](https://github.com/doctor-school/ds-platform/commit/8b00db3c60da19c898605d39adaf403d51788b6b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The home nearest events (017 EARS-9, [#1485](https://github.com/doctor-school/ds-platform/issues/1485)) are the events page's own day feed block, capped: `@ds/events-storefront/feed` adds `EventsFeed`, which mounts `FeedSection` over the same upcoming feed read with a `limit` — the first N cards in the feed's own form, one «Все события» link to the listing in place of «Показать ещё», the feed's skeleton, empty and error renders, and the events page's block retry carrying the cap so a recovered block stays capped. The doctor home mounts it with `DOCTOR_HOME_FEED_LIMIT` (3) under «Ближайшие события».

- [#3678](https://github.com/doctor-school/ds-platform/pull/3678) [`ffcbc8b`](https://github.com/doctor-school/ds-platform/commit/ffcbc8b953769a71c4cce16d6540730125f1cc31) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The specialty feed (018 EARS-1, EARS-4, [#1496](https://github.com/doctor-school/ds-platform/issues/1496) / [#1499](https://github.com/doctor-school/ds-platform/issues/1499)): `GET /v1/storefront/feed/{specialty}` answers the `SpecialtyFeed` envelope (the specialty, the connected blocks in the F-018-1 order — release 1: events only — `order: "events-first"`, `viewer.loggedIn`; an unknown specialty is `SPECIALTY_FEED_NOT_FOUND`, 404) and `GET /v1/storefront/feed/{specialty}/events` the nearest three events of the specialty from 019's doctor events feed service. `@ds/events-storefront/feed` adds `SpecialtyEventsBlock`, which renders that read through the events feed's card list with the feed's own error copy, empty state and block retry. The doctor host serves `/feed/<specialty>` inside 017's shell: breadcrumbs, the specialty heading with «сменить специальность» re-opening the specialty catalog, then the nearest-events block with «Все события по специальности →» into the events feed for the specialty.

- [#3928](https://github.com/doctor-school/ds-platform/pull/3928) [`b196077`](https://github.com/doctor-school/ds-platform/commit/b1960779456bd91bc0906788c356f822140fa855) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Зачем это мне» on the specialty feed (018 EARS-7, [#1502](https://github.com/doctor-school/ds-platform/issues/1502)). Breaking for `@ds/schemas` and `@ds/api-client`: a `SpecialtyFeed` block is now a discriminated union on `kind` — read-backed kinds (`events`) keep `{ kind, read }`, the new `value` kind is `{ kind: "value", items: { title, body }[4] }` with no `read` — so a consumer narrows on `kind` before reading `read`; `specialtyFeedBlocks(code, { value })` now takes the value block's content, and `specialtyFeedBlockRead` accepts only read-backed kinds. The api's feed envelope carries the value block right after the events block, one editorial copy for every specialty (no new endpoint). The doctor feed renders it below the nearest events: the four items and nothing else — the canvas closing strip is not built, and the block makes no statement about money or who pays (LD-9).

- [#3945](https://github.com/doctor-school/ds-platform/pull/3945) [`b697504`](https://github.com/doctor-school/ds-platform/commit/b697504df84a2278ea4151847ea444f84fcff516) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Смежные области» on the specialty feed (018 EARS-8, [#1503](https://github.com/doctor-school/ds-platform/issues/1503)). Breaking for `@ds/schemas` and `@ds/api-client`: the `SpecialtyFeed` block union gains the read-backed `adjacent` kind (last in the F-018-1 order), so an exhaustive switch over `kind` needs a new case; new `AdjacentAreas` schema `{ items: { specialty, direction: { id, slug, title }, feedHref }[] }`. The api adds `GET /v1/storefront/feed/{specialty}/adjacent` (public): adjacent specialties reached only through the managed direction ↔ specialty links and the direction adjacency relation, one entry per specialty through its highest-weight edge, never the chosen specialty or «Другое». `@ds/design-system`: `Link` gains a `chip` variant (a bordered pill link). `@ds/events-storefront`: new `./block` export re-exporting `BlockError` and `BlockRetry`. The doctor feed renders the block last: one chip per adjacent specialty opening that specialty's feed, a statement when there are none, and its own error + «Повторить».

- [#5134](https://github.com/doctor-school/ds-platform/pull/5134) [`2eba497`](https://github.com/doctor-school/ds-platform/commit/2eba4974e2bb45c98c591b47c803807ecd4b5459) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - [#1652](https://github.com/doctor-school/ds-platform/issues/1652): a page of the Academy or of the doctor storefront that fails on the server shows the failed-page state of the platform's one error page («Нам самим нужна минута на осмотр» or «Сервер взял больничный», one of the two at random, with «Повторить» and «На главную») instead of the stock Next.js screen: inside the header and footer where they are alive, alone on the page in the live room and when the layout itself fails. The retry reads the server data again; the page is not indexed.

- [#2663](https://github.com/doctor-school/ds-platform/pull/2663) [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Мои события» on both storefronts ([#1972](https://github.com/doctor-school/ds-platform/issues/1972)): the page moves into `@ds/events-storefront` (`./my-events`, `MyEventsRoute`) with its row→card projection and copy, and both hosts mount it — the Academy at `/account/events` as before, the doctor storefront at its new `/account/events`, linked from the `/account` hub. Online and hybrid rows now show the viewer's time zone with an explicit label after hydration; offline rows stay МСК; the page-level «Часовой пояс · Москва · UTC+3» line is gone, each time carries its own zone. The guest door carry `withReturnTarget` moves into `@ds/schemas` (`@ds/auth-flow` uses it from there).

- [#3004](https://github.com/doctor-school/ds-platform/pull/3004) [`ce4873c`](https://github.com/doctor-school/ds-platform/commit/ce4873c54d81d9677719abc2fc2a9fb74188be52) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor storefront's event page `/events/[slug]` mounts `@ds/event-page` ([#2072](https://github.com/doctor-school/ds-platform/issues/2072), wave-3 PR 3.2), so it gains the Academy's ended-event recording badge, readiness plaque, guest sign-in gate, signed-in player and the room-guidance strip. On both hosts: the partners plate names the partners without a financing note; the guest gate's sub-line reads «Вход — по почте, две минуты.»; a failed page read shows an explicit error with «Повторить» and loading shows the page skeleton (`EventPageError` and `EventPageSkeleton` of `@ds/event-page`, the skeleton block in `@ds/design-system`); online and hybrid times are re-formatted into the viewer's zone after hydration while offline stays МСК. `fetchPublicEventPage` reads at the host's `contentSet` with its relay cookie and gives up after 10 seconds, so a hung api renders the error state its copy promises. The `@ds/design-system` `WebinarPageContent` primitive drops its `sponsorNote` prop (no financing note, D5).

- [#3053](https://github.com/doctor-school/ds-platform/pull/3053) [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Event page wave 3 ([#2072](https://github.com/doctor-school/ds-platform/issues/2072)), the format block, the seats statement, the social proof and the viewers count on both hosts at once. An offline event's format block states the remaining seats (no ticket, QR or venue lines); a hybrid event shows «Очно / Онлайн» tabs whose active tab is in the page URL (`?mode=offline|online`), survives reload and back, rides into the registration return target and defaults to the participation policy's half; a hybrid event with no seats left opens on «Онлайн» and says «Очных мест не осталось». The sign-up card's proof slot carries «Уже записались N коллег» and, separately, the adjacent specialties; an ended event's meta row states «Эфир прошёл» with the date and «Смотрели N коллег». An ended event's card no longer carries the «Участие · Бесплатно для врача» row, and «Комната эфира откроется за 10 минут до начала» renders only before the start.

  `@ds/design-system` (breaking): `eventFormatBlockProps` takes the participation CTA as its new second positional argument (`(view, cta?, copy?)` — an old `(view, copy)` call now passes the copy as the CTA) and returns an `EventFormatModel` instead of `EventFormatBlockProps`, and `EventPageCopy` gains required keys, so a caller-built copy object must add them. `EventFormatBlock` gains the `offline` and `hybrid` kinds and the `EventFormatRoomPanel` / `EventFormatSeatsPanel` panels; the format model is `null` for an ended or hidden event; new `eventSocialProof`, `eventAiredMeta` and `eventViewersMeta` projections; `eventPageTimeParts` also returns `dateWithYear`.

- [#5248](https://github.com/doctor-school/ds-platform/pull/5248) [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 004 EARS-12, EARS-24 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547)): an in-person event with a city shows its start in the time of that city, the same for every viewer, with a label that counts from Moscow («10:00 МСК+7»), and stands under the date of that city: on the event page, the card, the feed, the month, the day agenda, «Идёт сейчас», «Мои события», the expert and partner pages, the sign-in card and the room. The card and the page name the city. Without a city it stays in МСК. A day lists live events first and then goes by the time shown. A month cell always leaves room for the first letters of the title. A `Combobox` option can carry `keywords` it is found by and does not show; a word typed in full puts its option first.

- [#2641](https://github.com/doctor-school/ds-platform/pull/2641) [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress sign-in hand-off on `/login` (003 EARS-44): `/login?method=code&handoff=<ref>` on both storefronts redeems the reference once per page load and opens straight on the code step «Мы отправили код на <address>»; a refused reference falls back to «По коду» with an empty field, a throttled one shows the usual «Слишком много попыток» line; `handoff` leaves the address bar by history replace in every case, and `/login` is served with `Referrer-Policy: no-referrer`. The sign-in code step no longer shows «Мы отправили новый код» on its first open under React StrictMode.

- [#2656](https://github.com/doctor-school/ds-platform/pull/2656) [`4016b60`](https://github.com/doctor-school/ds-platform/commit/4016b60050758927b682d76baae9cddbfd2d9330) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Six-digit codes in every emailed/SMS code ([#2636](https://github.com/doctor-school/ds-platform/issues/2636)): the Zitadel generators converge to six digits, `VERIFY_CODE_PATTERN` is `^[0-9]{6}$` and the BFF refuses any other value before an IdP hop. Code cells (003 EARS-22/EARS-42, 021 EARS-11): `<OtpField charset="numeric">` takes the `design-source/auth.dc.html` code-cell attributes (`pattern="[0-9]*"`, `autocapitalize`/`autocorrect` off, no spellcheck) and keeps only the digits of every keystroke, paste and autofill — a letter never fills a cell; `<OtpFocusScreen>` and `<PasswordRecoveryCard>` take the numeric charset — the digit keypad and one-time-code autofill on every registration, sign-in and reset code step of both storefronts. `resolveVerificationCode` follows the six-digit `VERIFY_CODE_PATTERN`.

- [#2771](https://github.com/doctor-school/ds-platform/pull/2771) [`0b41632`](https://github.com/doctor-school/ds-platform/commit/0b41632eda3cdbbf574fe202624bbdf6b1e754e3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Прошедшие» on both storefronts pages by count, not by 14-day windows (019 «Amendment — 2026-10-12», [#2768](https://github.com/doctor-school/ds-platform/issues/2768)): the bare «Прошедшие» read of `GET /v1/public/events?timeframe=past` and `GET /v1/storefront/doctor/events?tense=past` opens on the 10 most recent past events that match the facets, however old, and every `nextFrom` takes in the next 10 older ones (the last step the remainder), in whole МСК days; the control reads «Показать ещё 10 (осталось N)». «Будущие» keeps its day horizon and «Показать ещё N из M». The head subline «N эфиров · M школ» counts the open tab — on «Прошедшие» the past events and their schools — and is not rendered for a tab with no events. The month view on «Прошедшие» without an explicit month opens on the month of the latest past event under the facets.

  **Breaking:**

  - `@ds/schemas`: `PublicEventListingCountsSchema` requires `pastSchools`, the distinct schools among the past listing-eligible events; `DOCTOR_EVENTS_FEED_PAST_STEP_EVENTS` (10) is the «Прошедшие» step.

- [#2815](https://github.com/doctor-school/ds-platform/pull/2815) [`f7405fb`](https://github.com/doctor-school/ds-platform/commit/f7405fb4e9b9a68f3fa353d469056d188229b415) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The phone row in /account can be filled in and confirmed on both storefronts ([#2776](https://github.com/doctor-school/ds-platform/issues/2776), 003 EARS-47…51, 59). A doctor adds or changes a number, receives a 6-digit SMS code, and the row shows the confirmed number with its badge. A number from the doctor's congress application is offered as «Из заявки на конгресс». A wrong code, and a number already confirmed on another account, get the same generic «Неверный код». `@ds/auth-flow/client` gains `requestPhoneCode` / `confirmPhone` and the shared `accountPhoneActions` adapter.

  BREAKING (`@ds/design-system`): `AccountProfileCard` takes a **required** `phoneActions` prop and a `copy.phone` block (`AccountPhoneCopy`). Every host must wire the phone transport, so no surface can render a phone row that does nothing.

- [#2890](https://github.com/doctor-school/ds-platform/pull/2890) [`4fcb5c7`](https://github.com/doctor-school/ds-platform/commit/4fcb5c756b1b7fcb6cade20c32f1d4c96193ea2a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Будущие» on both storefronts pages by count, not by a 14-day horizon (019 «Amendment — 2026-10-12», [#2884](https://github.com/doctor-school/ds-platform/issues/2884)): the bare «Будущие» read of `GET /v1/public/events` and `GET /v1/storefront/doctor/events` opens on the 10 nearest upcoming events that match the facets, however far ahead, and every `nextTo` takes in the next 10 later ones (the last step the remainder), in whole МСК days — a day the tenth event shares with later ones is served whole. With 10 or fewer matching events the whole tense is served and no «Показать ещё» renders. Both tenses now read «Показать ещё N (осталось M)». A day picked in the month view beyond the current «Будущие» extent widens it to take that day in.

  **Breaking:**

  - `@ds/schemas`: `DOCTOR_EVENTS_FEED_HORIZON_DAYS`, `DOCTOR_EVENTS_FEED_HORIZON_STEP_DAYS` and `DOCTOR_EVENTS_FEED_MAX_HORIZON_DAYS` are removed; `DOCTOR_EVENTS_FEED_PAST_STEP_EVENTS` is renamed `DOCTOR_EVENTS_FEED_STEP_EVENTS` (10), the step of both tenses.
  - `@ds/events-storefront`: `FEED_COPY.feed.showMorePast` is removed — `showMoreOf` is the one «Показать ещё N (осталось M)» label of both tenses.

- [#2912](https://github.com/doctor-school/ds-platform/pull/2912) [`94e9c36`](https://github.com/doctor-school/ds-platform/commit/94e9c36ccdaa90005a9a9958279b6b521e5bbf8a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Будущие» steps add exactly 10 events on both storefronts (019 LD-2, [#2908](https://github.com/doctor-school/ds-platform/issues/2908)): «Показать ещё N (осталось M)» names what the step actually adds — 10, or every remaining event when 11 or fewer remain, so there is never a one-event tail — instead of growing the step to the 10th event's whole day. A day the 10th event shares with later ones continues on the next step. The «Будущие» extent is now `from` plus a `count` cursor that «Показать ещё» grows; a stated `to` stays a whole-day extent (a month-view day click on the extent's last day takes the whole day in). With 11 or fewer matching events the default screen shows them all.

  **Breaking:**

  - `@ds/schemas`: the doctor feed and the Academy horizon page replace `nextTo` with `nextCount` (the `count` «Показать ещё» writes into the URL); `DoctorEventsFeedQuerySchema`, `PublicEventListingQuerySchema` and the events-page codec gain `count` (`DoctorEventsFeedCountSchema`).
  - `@ds/events-storefront`: `EventsFeedHorizon.nextTo` is replaced by `nextCount`.

- [#3265](https://github.com/doctor-school/ds-platform/pull/3265) [`d8ab3cf`](https://github.com/doctor-school/ds-platform/commit/d8ab3cfd6532eec4e41db63a5953a4d114c50d82) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Войти», registration and password reset on both storefronts now run on the shared sign-in page, and the person comes back signed in on the page they started from. Signing out on a storefront also ends the shared sign-in, so the next «Войти» asks for the password again.

- [#3449](https://github.com/doctor-school/ds-platform/pull/3449) [`c8c05f2`](https://github.com/doctor-school/ds-platform/commit/c8c05f2845da1edaf3376eeda5a8c0fa103ad8b7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A doctor signed in on one storefront now opens pages on the other storefront already signed in, with no second «Войти» and no signed-out page shown first. Without a shared sign-in the page is the usual guest page.

- [#3510](https://github.com/doctor-school/ds-platform/pull/3510) [`9e32b66`](https://github.com/doctor-school/ds-platform/commit/9e32b66fb30afe88e56afb74b3a5cdbf37e2f57d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A refused sign-in entry (too many attempts from one address, or the service not answering) now opens a refusal page instead of a bare server error on the storefronts and a lone error banner on the sign-in site: a light-hearted heading and text, a retry button that counts down the wait when the service names one, and a way back to the эфир, the home page or the two storefronts (003 EARS-72).

  Breaking for `@ds/auth-flow`: `storefrontEntry` returns a typed refusal (`{ refused }`) instead of throwing, the storefront doors are answered by `storefrontDoorGate` from each storefront's gate, and `SIGN_IN_HOST_UNAVAILABLE_HEADER` / `readSignInHostUnavailable` / `SignInHostUnavailable` are replaced by `ENTRY_REFUSAL_HEADER` / `readEntryRefusal` / `EntryRefusal`.

- [#3696](https://github.com/doctor-school/ds-platform/pull/3696) [`75cd103`](https://github.com/doctor-school/ds-platform/commit/75cd103965f30efdb845bff8e26a01517c9aabf3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Entry into the specialty feed (018 entry, 017 EARS-1 / EARS-6 / EARS-7, 021 LD-4, [#3674](https://github.com/doctor-school/ds-platform/issues/3674)): a direct arrival with a remembered specialty lands on that specialty's feed `/feed/<code>` (the doctor host's `landing.specialtyFeed` is now the route template `/feed/:code`), and the home when nothing is chosen. Choosing a specialty in the home catalog opens its feed. The doctor header gains «Моя лента» → `/feed`, a server redirect to the remembered specialty's feed, or to the home specialty catalog (`/#specialties`) when none is chosen. `@ds/e2e`'s navigation model lets an item declare the pages its href redirects to (`landing.redirectsTo`), and the derived walk accepts only those, each with its own evidence (`landingEvidenceAt`, replacing `landingEvidence`).

- [#4052](https://github.com/doctor-school/ds-platform/pull/4052) [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4011](https://github.com/doctor-school/ds-platform/issues/4011): the doctor's course path and step screens (024). `apps/doctor` mounts `/courses/[courseSlug]` (the path of steps with done / «Вы здесь» / open / locked-with-reason states, the node summary card or Sheet, breadcrumb and course author) and `/courses/[courseSlug]/steps/[stepId]` (video through the 014 recording player, download, exit test with the result against the threshold). `@ds/learning` adds `./client` and `./ui`; the recording player reports the provider's own playback clock (`onClock`; parsing for YouTube, Rutube and VK in `@ds/room/player-signals`; cdnvideo has no clock, [#4055](https://github.com/doctor-school/ds-platform/issues/4055)).

- [#4164](https://github.com/doctor-school/ds-platform/pull/4164) [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 ([#4017](https://github.com/doctor-school/ds-platform/issues/4017)): the doctor storefront's school screen `/schools/{slug}` — poster header, «О школе», the school's courses as the doctor content card (`FeedCard` variant Б) and the guest gate returning to the school — and the course header over the course path (school breadcrumb, academic hours, document, the rules summary of what opens when, what counts as done and that the certificate needs the whole course, the partner mark); a one-module course shows no module level.

- [#5124](https://github.com/doctor-school/ds-platform/pull/5124) [`0165568`](https://github.com/doctor-school/ds-platform/commit/01655687edcec8436f0bfe39907d9f592da49c7a) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 023 EARS-18 / EARS-19 / EARS-20 ([#4021](https://github.com/doctor-school/ds-platform/issues/4021)): graduate reviews. A doctor who has done a course of a school rates and reviews it in a form open on the school page, sees the review's state and may change it; staff publish or reject it in «Обучение → Отзывы выпускников», and may take a published one down; everyone reads the published reviews with the average, the author's specialty and city, never the name. New endpoints: `GET /v1/learning/schools/{slug}/reviews`, `GET /v1/me/learning/schools/{id}/reviews`, `PUT /v1/me/learning/courses/{id}/review`, `GET /v1/admin/learning/reviews`, `POST …/reviews/{id}/publish|reject`. New table `learning_reviews` (migration 0118).

  `@ds/design-system`: `StarRating` takes `invalid` and `describedBy`; `StarScore` shows a given rating; `Badge` has the `danger` variant; the body of `Alert` fills its width; `Textarea` over its limit reads invalid whatever the caller passes, and `countedText` names the text its budget counts.

- [#5180](https://github.com/doctor-school/ds-platform/pull/5180) [`d47dab4`](https://github.com/doctor-school/ds-platform/commit/d47dab4959aa16ccdb711e577707f24f933c7fe9) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 023 EARS-15 / EARS-16 / EARS-17 ([#4022](https://github.com/doctor-school/ds-platform/issues/4022)): the school page goes on beyond lessons. «Вебинары-разборы» shows the club events of the school's modules through the events feed block, whatever the doctor's specialty; a school without clubs shows no event of the general feed. «Наставничество и стажировка» shows the school's offers and lets a doctor who meets `school.mentoringEligibility` (`course-done` by default, `any-doctor`) send one request, confirmed on the page; «Сообщество школы» links to its community. The school editor sets who may ask and lists the requests with the doctor's current name and email. New endpoints: `POST /v1/me/learning/schools/{id}/mentoring-requests`, `GET /v1/admin/learning/schools/{id}/mentoring-requests`; `GET /v1/storefront/doctor/events` takes `clubs`; the school read adds `mentoring` and `clubEventIds`. New table `learning_mentoring_requests` (migration 0120).

  `@ds/events-storefront`: `EventsFeed` and its block retry take `clubs`.

  A rule change that touches only `school.mentoringEligibility` or `module.reward` is always saved as «keep» and its dialog asks nothing: neither decides completion, so it can no longer take a completed course away.

- [#5208](https://github.com/doctor-school/ds-platform/pull/5208) [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 020 EARS-17 ([#4310](https://github.com/doctor-school/ds-platform/issues/4310)): on both storefronts a signed-in user sees the «Партнёры» block with the partners' logos at the end of the event page, in place of the text plate; a partner without a logo, or whose logo does not load, is shown by name. On the Academy a tile leads to the partner page where there is one. The admin hint of «Копировать» says that a copy keeps the partners.

  `@ds/design-system` gains `EventPartnersSection`; `EventSectionHeading` takes `headingId` and is then the section's `h2`. The `name` tone of `Link`, which only the plate used, is gone.

- [#4758](https://github.com/doctor-school/ds-platform/pull/4758) [`a87b36f`](https://github.com/doctor-school/ds-platform/commit/a87b36f47dede4e9c7ebb2509d4a8a11a2e0c695) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 EARS-1, EARS-5, EARS-10, EARS-11, EARS-13 ([#4755](https://github.com/doctor-school/ds-platform/issues/4755)): a course can lead to no document. The document kind gains `none` («Без документа» in the admin course form; the default stays `certificate`; migration 0094 only adds the enum value). For such a course the course card, the course header, the rules summary, the path and its outline name no certificate, НМО or document; the path read answers `document: null`. Courses of the two existing kinds read and render as before.

- [#5332](https://github.com/doctor-school/ds-platform/pull/5332) [`3c6335f`](https://github.com/doctor-school/ds-platform/commit/3c6335f0830d8ca0762028005697f765dd07fe06) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - The events pages of both sites run on the shared list module (050 EARS-10, EARS-23). The Academy page `/webinars` gets «Поиск по названию», which narrows the feed, the month, the month counts and «Идёт сейчас»; one wrong value in a link no longer changes the rest of it. The doctor reads ignore `city` until a read offers one, and a search no longer takes a kind out of the «Вид события» filter. On a desktop a result shorter than the filter panel stays in view beside it. The month grids stand under their toolbars at the distance of the canvas. `GET /v1/public/events`, `/month-counts` and `/live` take `q` and ignore a facet value that names no public record; the events reads answer `total` and the option names `value` / `label` beside the shipped fields, and refuse a search over 160 characters. `@ds/listing` gains `ListPanel`, `ListPanelSheet`, `HorizonMore` and `ListNavigationScope`. `@ds/design-system` no longer exports `EventsFilter` and its helpers: compose the fields of `./facet-fields` through `@ds/listing`.

- [#5296](https://github.com/doctor-school/ds-platform/pull/5296) [`ca9a3e4`](https://github.com/doctor-school/ds-platform/commit/ca9a3e4a643428296f1e9dc5396f53e29881722f) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 006 EARS-25 ([#5236](https://github.com/doctor-school/ds-platform/issues/5236)): when staff change the stream during a broadcast, every open room of both storefronts replaces its player by itself, without a page reload. The new player asks its provider to start playing at once. A room that missed the message follows with its next heartbeat, a hidden tab when it becomes visible. The same config saved again does not restart a playing video.

- [#2474](https://github.com/doctor-school/ds-platform/pull/2474) [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Мои заявки на Конгресс» on the doctor storefront (046 EARS-4…13, 16, 17, [#2433](https://github.com/doctor-school/ds-platform/issues/2433)):
  the new shared `@ds/congress-submissions` section at `/account/congress` — the
  list with status labels and filter, the revision deadline with its countdown,
  the kind choice (every kind with its own intake line; poster and abstracts not
  yet startable), the oral talk
  form with the authors editor and autosave, the send panel with the error summary,
  consent and confirmation, «Забрать на исправление», «Отозвать» and draft deletion.
  Change, send and withdrawal times and the
  autosave stamp are in the viewer's time zone; intake and revision dates stay in
  МСК. A guest is sent to the login and lands back on the section. The account page
  shows the row «Мои заявки на Конгресс» for an account registered for the
  congress. `@ds/design-system`: the account card takes an optional `congressHref`
  row, and `Link` gains the `muted` and `danger` tones, the `caption` size and the
  `semibold` weight (the canvas quiet action, 13px/600); `cn()` keeps the
  `text-lead` size beside a text colour instead of dropping it.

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

- [#2198](https://github.com/doctor-school/ds-platform/pull/2198) [`bc6cc00`](https://github.com/doctor-school/ds-platform/commit/bc6cc0013ce4aeee6fe3b4e990030a7718a0703f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One shared storefront shell for both storefronts ([#2180](https://github.com/doctor-school/ds-platform/issues/2180)). The topbar, header,
  footer and theme control now live in `@ds/storefront-shell`, built from the
  owner-approved `design-source/ds-shell.dc.html` canvas, and each host supplies
  values only: a `lib/shell-config.ts` config object and an `auth: ShellAuthState`
  DATA prop it maps its own session onto — the cluster's markup, geometry and press
  chain are the package's, so neither host can draw its own chip. The Doctor showcase mounts the pair from its `(storefront)` layout; the
  Academy mounts the header through its three `@chrome` slots and the footer —
  new to that host, 008 EARS-14 — from the root layout. The six host twins
  (`app-shell-header`, `header-user-cluster`, `storefront-header`,
  `storefront-footer`, and both `theme-toggle` copies) are deleted, closing the
  2026-09-03 duplicated-theme-toggle debt line.

  `minor` on all four: `@ds/storefront-shell` is net-new to `main` (additive),
  both apps gain shell surface rather than losing a capability, and
  `@ds/design-system` gains five additive tokens for the canvas-exact chrome —
  `--font-size-topbar` / `--font-letter-spacing-topbar` (the 9px / .22em BBM
  micro-band), `--container-search` (the 440px desktop search cap) and
  `--font-size-chip` / `--spacing-chip-x` (the 13.5px / 22px header-chip geometry).
  The `on-primary` Button variant IS that chip now: it absorbs the deleted
  `HEADER_CHIP_BASE` constant, loses its `border-2` (the canvas paints none) and
  gains the `chip` and `avatar` sizes, so the chip changes in ONE place for both
  storefronts. Every other `on-primary` call site loses the border with it. Three
  visible deltas ride along — the storefront footer appears on every non-auth,
  non-room Academy route; the guest control is the ONE «Войти / Регистрация»
  chip of the canvas on BOTH hosts (the Academy label was «Войти», the Doctor
  showcase drew a «Войти» + «Регистрация» pair), one cluster at every width
  instead of a separate entry inside the mobile `≡` menu (017 EARS-1 forbids a
  second cluster in the DOM); the Doctor header search stops at the canvas cap
  instead of spanning the bar; and the BBM topbar's micro type moves onto the band
  itself, so its text is centred in the band rather than riding the body's
  line-height strut.

  The BBM topbar keeps the contrast the canvas paints; that is an owner-accepted
  a11y exception recorded as Issue [#2189](https://github.com/doctor-school/ds-platform/issues/2189) and carried in the e2e axe scans as a
  single leaf-scoped node exclusion.

  The chrome's look lives in the primitives, not at the shell's call sites:
  `@ds/design-system` gains `Input variant="header"` (the navy-band search field),
  `Link` `tone="header-nav" | "neutral"`, `variant="wrapper" | "mobile-nav-row"`,
  `size="sm"` and `weight="strong"`, `Button tone="header"`, and a new
  `DisclosureSummary` primitive (the `≡` control as the on-header chip). Every
  value is the canvas value, moved — the rendered result is unchanged — and the
  four shell files are consequently NOT on the `local/no-primitive-style-override`
  legacy baseline, which now stands at 143 hits across 23 files.

### Patch Changes

- [#5260](https://github.com/doctor-school/ds-platform/pull/5260) [`ee00683`](https://github.com/doctor-school/ds-platform/commit/ee00683cc0059016117cb2fcd502ba143e26babd) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 018 ([#5256](https://github.com/doctor-school/ds-platform/issues/5256)): the school card of the specialty feed reads «18 уроков», not «18 уроков в программе».

- [#4900](https://github.com/doctor-school/ds-platform/pull/4900) [`9f76b15`](https://github.com/doctor-school/ds-platform/commit/9f76b15097b18af1b86cb8e04ae3c96064049ba8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-2 ([#4803](https://github.com/doctor-school/ds-platform/issues/4803)): in-person, online and hybrid events read apart on every event surface by an icon and a word.

  - `@ds/design-system`: new `EventFormatMark` (`plate` and `row` looks, muted for past and cancelled) and `EventFormatCalendarIcon`. `WebinarCard` takes `format` + `formatLabel` and renders the mark under the time, the `city` inside it; the kind kicker carries `kindLabel` alone, and the `venueLabel` prop and the separate city chip are removed. `MonthGridPill` takes `format` + `formatLabel` (an icon before the time, the word for screen readers), the month legend takes `offline` / `hybrid` labels, and `DayAgendaRow` takes `formatMark`.
  - `@ds/events-storefront`: one format vocabulary — «Онлайн» / «Очно» / «Очно и онлайн» — for the card, the agenda and «Мои события» rows, the month grid and legend and the «Формат» filter; the city hint reads «Только для очных событий».

- [#5313](https://github.com/doctor-school/ds-platform/pull/5313) [`e38de39`](https://github.com/doctor-school/ds-platform/commit/e38de3977df1e2398bf49a125f6f170796f7ecb4) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 020 EARS-2, 014 EARS-26 ([#5214](https://github.com/doctor-school/ds-platform/issues/5214)): the event page of both storefronts shows an old broadcast correctly. Without a description there is no «О чём событие» section. Every date of the page — the hero, the sign-up card, the cancelled notice and its replacement, the readiness day of a recording — states its year. An archived event has the rows of an ended one: «Эфир завершён», «Эфир прошёл», no sign-up count and no «Участие».

- [#5230](https://github.com/doctor-school/ds-platform/pull/5230) [`5edb1b3`](https://github.com/doctor-school/ds-platform/commit/5edb1b37eed552944a93e87120d6ba88c7a45322) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 024 ([#4094](https://github.com/doctor-school/ds-platform/issues/4094), [#4479](https://github.com/doctor-school/ds-platform/issues/4479), [#4478](https://github.com/doctor-school/ds-platform/issues/4478), [#4314](https://github.com/doctor-school/ds-platform/issues/4314), [#4477](https://github.com/doctor-school/ds-platform/issues/4477), [#4954](https://github.com/doctor-school/ds-platform/issues/4954)): the course path is laid out by CSS, so a phone gets the phone path from the first paint and never scrolls sideways. The line under «Путь курса» follows the resolved rules as the course header does; the header says all lessons are open at once also WHILE the order alone frees them, and says nothing of the opening WHILE no one rule is true of every lesson. The document's node says what the course needs, the club's what it is. The rules editor offers no change of a setting on a scope that may not hold it. `counts` of an exit test in the path and step reads follows `test.exitRequired`.

- [#5305](https://github.com/doctor-school/ds-platform/pull/5305) [`943edad`](https://github.com/doctor-school/ds-platform/commit/943edad731054e50928db9669219403756239e22) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 024 EARS-15, EARS-23, EARS-25 ([#5276](https://github.com/doctor-school/ds-platform/issues/5276)): the strip «Шаги урока» of a long lesson goes on in the next row, so every step of a lesson of 20 steps is seen and reached with no sideways scroll; steps that fit in one row look as before. A test passed before the lesson is done says «Шаг пройден», and only the last test of the lesson asks for the rating. The button after an entry test wraps on a narrow phone. On the path of a course with one lesson the line under «Путь курса» reads «Шаги открываются по порядку.»

- [#5285](https://github.com/doctor-school/ds-platform/pull/5285) [`33ddabf`](https://github.com/doctor-school/ds-platform/commit/33ddabf720e46b11c007a75f83515417fd9939a8) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 024 EARS-14, EARS-25, EARS-59 ([#5245](https://github.com/doctor-school/ds-platform/issues/5245)): on a phone the course path stands in the middle of the screen and each label takes the free side, opposite its node; a step's title shows whole, an event keeps its three lines, and the line goes round an optional event. Each row draws its own part of the line, so nothing is measured and nothing moves after the first paint. The desktop path from 1024 px is unchanged.

- [#4994](https://github.com/doctor-school/ds-platform/pull/4994) [`c7fc123`](https://github.com/doctor-school/ds-platform/commit/c7fc1234591c20ea4a3bb9b9445957bfc1f3a1bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-21 ([#4015](https://github.com/doctor-school/ds-platform/issues/4015)): the rule «repeat allowed» now takes effect. While it is off, a done step of a done lesson is offered as «Открыть» instead of «Повторить», its test has no start or retake, a fact that adds nothing to what the doctor already has is answered `not-recorded` with the stored progress, and an attempt is refused with `409 LEARNING_ATTEMPT_UNAVAILABLE`. The rest of a first pass — another opinion of a series, an unanswered case question, the unwatched part of a video — is recorded as usual. A step that is not done, or that the rule of an unfinished item still reads, takes facts and attempts as before. Path, lesson, step and attempt-result reads carry `repeatAllowed`. With the rule on, which is the default, no screen changes.

- [#5355](https://github.com/doctor-school/ds-platform/pull/5355) [`15b946b`](https://github.com/doctor-school/ds-platform/commit/15b946b28ad14f31e86cf4e6b247f18dda3579c0) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 024 EARS-18 ([#5307](https://github.com/doctor-school/ds-platform/issues/5307)): a required entry test holds only the steps that stand after it in the lesson. Before, it held every other step, so a lesson whose entry test was not its first step could not be started: the first step waited for the entry test and the entry test for the step before it. Now the steps before the entry test open in their usual order, the entry test opens by the rule of its own place, and the steps after it wait for its submission. A lesson that begins with its entry test is unchanged. The header of a one-lesson course names the order of the steps at any place of the entry test, and the hint at a test's kind in the admin says which steps wait.

- [#5083](https://github.com/doctor-school/ds-platform/pull/5083) [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 032 EARS-34 ([#5009](https://github.com/doctor-school/ds-platform/issues/5009)): on the Academy the name of a partner in the plate of the event page, which only a signed-in visitor sees, is a link to its partner page. An organization hidden from the partners catalogue has no page and stays plain text, and so does every name on doctor.school. The look of the plate at rest does not change.

  `EventPageHostConfig` has the required `partnerPages`: whether the host serves the partner pages. `Link` of `@ds/design-system` has the tone `name`: page ink at rest, the action colour on hover.

- [#3108](https://github.com/doctor-school/ds-platform/pull/3108) [`168d53e`](https://github.com/doctor-school/ds-platform/commit/168d53e80fabfdbe2a00af7754edf16d55f6dc0c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor storefront's `/account` mounts `@ds/account` ([#2073](https://github.com/doctor-school/ds-platform/issues/2073), wave-4 PR 4.2), the one account cabinet the Academy already mounts; its fork `components/account-screen.tsx` is deleted. On the doctor storefront the header now picks up a changed display name right after the save. On the Academy the `/account` browser tab reads «Личный кабинет — Doctor.School», the same title as on the doctor storefront.

- [#3134](https://github.com/doctor-school/ds-platform/pull/3134) [`f0b6b4c`](https://github.com/doctor-school/ds-platform/commit/f0b6b4c0d1746ffe86ea42038b5e43c375ae26d4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor storefront's live room `/events/:slug/room` mounts `@ds/room-page` ([#2073](https://github.com/doctor-school/ds-platform/issues/2073), wave-4 PR 4.4), the one room route the Academy already mounts; the doctor room glue is deleted. In the room header the initials chip now links to the personal account `/account`, and presence / unread counts of 1000 and more are written with a thousands space («1 000»).

- [#3941](https://github.com/doctor-school/ds-platform/pull/3941) [`cb37f3f`](https://github.com/doctor-school/ds-platform/commit/cb37f3f9a9a381b99026d5424b06b9159f7cacf5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2272](https://github.com/doctor-school/ds-platform/issues/2272): a doctor whose эфир no longer exists, landed on the default page after confirming the code or signing in, now reads a one-time line on that page saying the эфир is no longer available and what the page offers instead — on the doctor storefront's home and specialty feed and on the Academy listing. The line is shown once: the address loses its marker after the first render, so a reload does not repeat it.

- [#2709](https://github.com/doctor-school/ds-platform/pull/2709) [`c9f83ad`](https://github.com/doctor-school/ds-platform/commit/c9f83adaeb194a3d53f33a019c45a2e26ccdb489) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The event a visitor returns to beside `/login`, `/register` and `/verify` (both storefronts) now promises only the return — «После входа вы вернётесь сюда же.» / «После подтверждения почты вы вернётесь сюда же.» — with no seat promise ([#2468](https://github.com/doctor-school/ds-platform/issues/2468)), and the phone layout shows that line under the event card too, as the wide layout always did ([#2465](https://github.com/doctor-school/ds-platform/issues/2465)).

- [#2691](https://github.com/doctor-school/ds-platform/pull/2691) [`4f6fb18`](https://github.com/doctor-school/ds-platform/commit/4f6fb1869cbf13a68d7433c7aaf798fac21af4ab) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The registration code step on both storefronts (`/verify`) sends an accepted code once: from «Код принят — входим…» until the page moves on, «Подтвердить и войти» stays busy and inert, and a click, Enter or a re-typed or pasted code no longer posts the spent code again — so the visitor no longer sees a «code did not fit» error under the success row ([#2469](https://github.com/doctor-school/ds-platform/issues/2469)).

- [#2687](https://github.com/doctor-school/ds-platform/pull/2687) [`f4be8fc`](https://github.com/doctor-school/ds-platform/commit/f4be8fc90d07cd167141150a7c5bbcdf63426a0f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Auth tab titles on both storefronts ([#2470](https://github.com/doctor-school/ds-platform/issues/2470)): the Academy `/login`, `/verify` and `/reset` now name the screen in the browser tab («Вход — Doctor.School», «Подтверждение почты — Doctor.School», «Восстановление пароля — Doctor.School»), the same titles the doctor storefront shows. The four auth titles live once in `@ds/auth-flow/copy` (`AUTH_FLOW_PAGE_TITLES`) and both hosts project them.

- [#3735](https://github.com/doctor-school/ds-platform/pull/3735) [`6524fa1`](https://github.com/doctor-school/ds-platform/commit/6524fa149d6feb1586f316004bf435d00469491e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2478](https://github.com/doctor-school/ds-platform/issues/2478): unknown addresses on both storefronts now render the not-found state of the platform's one error page — in Russian, inside the storefront shell (signed-in header included), HTTP 404 — instead of Next.js's English default (the Academy) or a bare white page (the doctor storefront). The page body is a new `StatusPage` design-system block; the sign-in refusal page now renders on it unchanged.

- [#3931](https://github.com/doctor-school/ds-platform/pull/3931) [`cea32b7`](https://github.com/doctor-school/ds-platform/commit/cea32b79bc496b99220c03bca8d072dfbde76a1b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Product copy on both storefronts no longer says «бесплатно» or who pays for the education. The doctor home hero, the footer note, the registration screen and the partner-data consent, the Academy «Что такое Doctor.School» cards and the golden-seed event descriptions drop the phrase. A zero Pul cost shows nothing: the event page has no «Участие» row and the event card has no cost chip; a positive cost still reads «N Pul». The event-page partner plate is headed by the partner-material mark «Партнёрский материал» instead of «При поддержке».

  Breaking for `@ds/design-system`: `EVENT_PAGE_COPY.priceFree` / `EventPageCopy.priceFree`, the `WebinarCard` `freeLabel` prop and the `EventSignupCondition.tone` field are removed.

- [#2622](https://github.com/doctor-school/ds-platform/pull/2622) [`22c8d1e`](https://github.com/doctor-school/ds-platform/commit/22c8d1ef07a7ebf501389b75ae8b1309eb3e0de9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One event-time formatter (004 EARS-12 as amended): `formatEventTime` in `@ds/schemas` presents an online/hybrid event in the viewer's zone and an offline one in Moscow, with an explicit «МСК» / «GMT±N[:MM]» label and grouping keys of the shown time; `@ds/events-storefront` re-exports it and adds `useViewerZone()` (`./ui`); the design system adds the `min-w-zone-label` token. Every former Moscow-time copy (portal, admin, auth-flow, doctor feed, event page, mailer) now delegates to it pinned to Moscow — output unchanged.

- [#2572](https://github.com/doctor-school/ds-platform/pull/2572) [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One code step (003 EARS-42/41): sign-in by code and the post-registration confirmation draw the same step on both storefronts — «Проверьте почту» / «Проверьте телефон», the address exactly as typed (bold, wrapping inside the column), six letter-or-digit cells, «Подтвердить и войти», «← Изменить способ» / «← Изменить почту» beside the resend cooldown, and «Мы отправили новый код на …» after a resend; the sign-in method tabs are hidden on that step. Every code step — this one, the reset «Новый пароль» step and every resend note — names the email or phone exactly as the visitor typed it, never masked ([#2607](https://github.com/doctor-school/ds-platform/issues/2607)).

  The auth screens converge on the approved canvas (`design-source/auth.dc.html`) on both storefronts: «Создать аккаунт» / «Забыли пароль?» share one row under the sign-in card and its code step (`AuthCard` footer), the form column stands on the 16px mobile gutter (`AuthLayout`, the new `gutter-sm` spacing role), the return-context plate above a form bleeds by that same token so a 390 screen never scrolls sideways, and «Начать заново» on the reset code step sits on the content edge.

  The Academy sign-in and registration screens show the white «Doctor School» lockup on the dark page (the host states `darkSrc`, as the doctor host does); `dark:` now means the theme class in every app (`@custom-variant dark` in `@ds/design-system/globals.css`, the doctor app's local copy removed), so the swap follows the theme the page shows — the stored choice or the system scheme.

  Breaking (`@ds/design-system`): the 8-digit login code is gone — `LOGIN_OTP_LENGTH`, `EMAIL_CONFIRM_OTP_LENGTH` and every `otpLength` prop of `LoginCard` / `EmailConfirmCard` are removed (`CODE_STEP_LENGTH` = 6); `OtpFocusScreen` takes `backLabel` / `onBack` and no longer renders a title, a sent-to line, a length, a variant or a charset; `OtpField` drops the `plain` variant and its `variant` / `placeholder` props; `LoginCardCopy.otp.verifyTitle` / `codeLabel` are per channel and `resentTo` is new; `EmailConfirmCard` loses the co-equal sign-in / reset links (`links`, `renderLink`, the existing-account copy) and requires `onBack` and `resend`; `takePendingRegistration` is replaced by `peekPendingRegistration` over a `{ identifier, registration, form }` hold; `maskDestination` is removed and `LoginCard` / `PasswordRecoveryCard` render the destination unmasked ([#2607](https://github.com/doctor-school/ds-platform/issues/2607)).

  Breaking (`@ds/auth-flow`): the host config names its verify command in `api.verifyPath`; the code step submits the held registration values with the code to it and the accepted answer is the session — the post-verify password replay and the cold-step routing to `/login` are gone. A 021 access-condition refusal on the doctor verify reads as the registration door reads that condition.

- [#2632](https://github.com/doctor-school/ds-platform/pull/2632) [`3f5fb3e`](https://github.com/doctor-school/ds-platform/commit/3f5fb3efc32cb9b49e61662a57e79157e52fc2eb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `WebinarCard` renders the sign-up chip label first and the count after a colon («Коллег записались: 128»), so the wording needs no Russian plural agreement ([#2617](https://github.com/doctor-school/ds-platform/issues/2617)); the doctor feed passes the capitalised label. The golden seed no longer lists «Терапия» twice on an эфир whose own specialty is already «Терапия», which rendered the chip twice on the Academy listing ([#2618](https://github.com/doctor-school/ds-platform/issues/2618)).

- [#2676](https://github.com/doctor-school/ds-platform/pull/2676) [`1a6572d`](https://github.com/doctor-school/ds-platform/commit/1a6572de022247474a1209c9ba4f0409ba1b51a4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress cabinet: the list and an editable submission link to the congress site's filling guide «Как заполнить заявку ↗», opening in a new tab (046 EARS-36). The section host now takes `fillingGuideHref`.

- [#2756](https://github.com/doctor-school/ds-platform/pull/2756) [`dd00ae7`](https://github.com/doctor-school/ds-platform/commit/dd00ae77470dd7d0b0df08960c8dc3c1af4e402f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The admin, portal and doctor servers keep an idle connection open 125 s, longer than the proxy in front of them and the api hint they forward, so a request no longer lands on a connection the server is closing ([#2682](https://github.com/doctor-school/ds-platform/issues/2682)).

- [#2790](https://github.com/doctor-school/ds-platform/pull/2790) [`6472a7a`](https://github.com/doctor-school/ds-platform/commit/6472a7af3faafdcc698722ef0cd349b54db13254) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The empty state of the events page follows the canvas rule on both storefronts and in both views (019 EARS-9, [#2786](https://github.com/doctor-school/ds-platform/issues/2786)): it names the first applied filter whose removal finds events of the open tab — «Без этого фильтра найдётся N эфиров» (a picked specialty: «В вашей и смежных специальностях найдётся N событий») — counted by one feed read per filter, in the canvas order, stopping at the first that finds any; when no single removal helps it reads «По выбранным фильтрам … нет» with no widening. Every filtered empty state carries «Сбросить фильтры» beside the widening, which is the primary action; a picked specialty is named «Специальность: <name>»; only the storefront's own filters are counted. The month view names a filter by its title, not its URL slug.

- [#2792](https://github.com/doctor-school/ds-platform/pull/2792) [`bdb4cfd`](https://github.com/doctor-school/ds-platform/commit/bdb4cfdbb3202345b4eee3f01d0fd526f7b2c807) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Room chat on the doctor storefront now connects: production Centrifugo accepts the `https://new.doctor.school` browser origin alongside the Academy host, and a deploy-tools test keeps every storefront host in the allowlist ([#2791](https://github.com/doctor-school/ds-platform/issues/2791)).

- [#2883](https://github.com/doctor-school/ds-platform/pull/2883) [`f76edf9`](https://github.com/doctor-school/ds-platform/commit/f76edf94b1f71a40595be2c295eb631cc3dc56e5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Events page «Повторить» re-reads only the failed block (019 EARS-9, [#2832](https://github.com/doctor-school/ds-platform/issues/2832)): the month grid, the day feed and «Мои события» each retry through the host's block-retry server action (`@ds/events-storefront/retry`, `renderEventsBlock`), which re-runs that block's read alone and re-renders that block in place — no route refresh re-reading every block. `EventsListingPage` takes the action as its required `retry` prop; both hosts wire theirs.

- [#2898](https://github.com/doctor-school/ds-platform/pull/2898) [`59ba497`](https://github.com/doctor-school/ds-platform/commit/59ba49768494c1dd54cd8f3a86ca38e745dfb1e5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Auth screens on both storefronts ([#2882](https://github.com/doctor-school/ds-platform/issues/2882), canvas `design-source/auth.dc.html`): the password fields — sign-in, registration and the reset «Новый пароль» — show no placeholder. Under the six code cells every code step states how long the code lives: «Код действует 1 час.» for the registration confirmation and the reset code, «Код действует 5 минут.» for sign-in by code; a mailed code adds «Не видите письмо — проверьте папку «Спам».». The line is the code field's description, so a screen reader reads it with the field. «Эл. почта» keeps its two words on one line (no-break space) in the channel switch and the SMS hint.

  Breaking (`@ds/design-system`): `LoginCardCopy.password.passwordPlaceholder` and `RegisterCardCopy.passwordPlaceholder` are removed. New optional `OtpField.hint`, `OtpFocusScreen.codeHint`, `EmailConfirmCardCopy.codeHint`, `LoginCardCopy.otp.codeHint` (per channel) and `PasswordRecoveryCardCopy.complete.codeHint` (per held identifier).

  Breaking (`@ds/auth-flow`): the copy keys `login.password.passwordPlaceholder` and `register.passwordPlaceholder` are removed; `login.otp.codeLifetimeHint`, `verify.codeLifetimeHint` and `reset.codeLifetimeHint` are new.

- [#2995](https://github.com/doctor-school/ds-platform/pull/2995) [`acf0843`](https://github.com/doctor-school/ds-platform/commit/acf08437deb632da918cb1a07c25f123fa65d15d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Environment-agnostic storefront images ([#2981](https://github.com/doctor-school/ds-platform/issues/2981)): the SmartCaptcha site key is read from the runtime env `SMARTCAPTCHA_SITE_KEY` per request by the `@ds/auth-flow` server mounts instead of being baked as the `NEXT_PUBLIC_SMARTCAPTCHA_SITE_KEY` build arg, and `/__contour/app-paths-manifest.json` is served only when the runtime env sets `CONTOUR_MANIFEST=1`. `@ds/auth-flow` major: `AuthFlowHostConfig.botProtection` is now optional and resolved by the mounts — a host-stated value is replaced by the runtime one.

- [#3228](https://github.com/doctor-school/ds-platform/pull/3228) [`ede12bc`](https://github.com/doctor-school/ds-platform/commit/ede12bc93eeee678552e81aff9e11ccd818ad9dd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A dark or light theme the visitor chose on either storefront now carries over to the sign-in page, which renders it from the first paint.

- [#3534](https://github.com/doctor-school/ds-platform/pull/3534) [`b7e60a5`](https://github.com/doctor-school/ds-platform/commit/b7e60a50f125a4c0e587a073d979b3dd0aa7b01a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3174](https://github.com/doctor-school/ds-platform/issues/3174): one sign-out everywhere (003 EARS-10 amended, EARS-65). `POST /v1/auth/back-channel-logout` serves the storefront clients' provisioned OIDC Back-Channel Logout URI: a verified logout token revokes every storefront session linked to its `sid` on both storefronts; an invalid one revokes nothing. Refresh-token reuse on a linked session (a refresh Zitadel refuses as `invalid_grant`) now ends every linked session too; any other refused refresh — an IdP outage, a locked person — ends only the presenting session and records no theft. An IdP admin or console lock (failed passwords never lock) ends the person's sessions inside Zitadel, which refuses their refresh; the API adds no revocation of its own. Revocations record their ADR-0001 §7.3 reason: `logout`, `force` (back-channel logout, a refused refresh) or `theft_detected` (the reuse cascade). The storefront sign-out runs through its own `/auth/sign-out` route (`storefrontSignOut`, both storefronts), which calls the API sign-out and sets the signed guest marker so the next navigation runs no silent check.

- [#3666](https://github.com/doctor-school/ds-platform/pull/3666) [`e14c930`](https://github.com/doctor-school/ds-platform/commit/e14c930bcf16cf120b706a1757fedb9aa0c822bb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Silent check on the other storefront ([#3660](https://github.com/doctor-school/ds-platform/issues/3660), 003 EARS-63): a browser prerender or navigational prefetch of a checkable page (`Sec-Purpose: prefetch` / `prefetch;prerender`, e.g. Chrome's address bar, also when the legacy `Purpose: prefetch` is sent beside it) is now refused with `503`, so the browser discards it and the real navigation runs the check — a doctor signed in on the Academy who types the doctor storefront's address now arrives signed in instead of on an unchecked guest page. The storefront proxy logs one line per check decision and the sign-in-host entry one line per entry decision (the record it met and how the entry ended), with no identifiers.

- [#3753](https://github.com/doctor-school/ds-platform/pull/3753) [`86f736e`](https://github.com/doctor-school/ds-platform/commit/86f736efeb16a1eef590cd4576d867d043c6e2d6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3749](https://github.com/doctor-school/ds-platform/issues/3749) (003 EARS-73/74): a signed-in storefront tab that is returned to re-checks its session once (`GET /v1/auth/session`) and turns guest in place — or, on `/account/**`, takes that route's own guest bounce by document — when a sign-out on either storefront ended it; the profile chip and «Мои события» open the cabinet by a document request, so a revoked session no longer flashes an empty page before the sign-in host.

- [#3898](https://github.com/doctor-school/ds-platform/pull/3898) [`fdcb2c4`](https://github.com/doctor-school/ds-platform/commit/fdcb2c41cd358059e1c8b349e09673198a74fe4f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The home specialty catalog's collapsed «Показать весь список — N» control shows the canvas's «▾» again, as decorative text kept out of the control's accessible name ([#3770](https://github.com/doctor-school/ds-platform/issues/3770)).

- [#3963](https://github.com/doctor-school/ds-platform/pull/3963) [`dd1392f`](https://github.com/doctor-school/ds-platform/commit/dd1392f5d6f5cd0dc36ec520e9f1f953e6244644) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3956](https://github.com/doctor-school/ds-platform/issues/3956): a doctor whose эфир no longer exists and who has no remembered specialty now lands on the events feed `/events` instead of the home, so the one-time line saying the эфир is no longer available is on the first screen; with a remembered specialty the landing stays that specialty's feed. The home no longer shows the line.

- [#4418](https://github.com/doctor-school/ds-platform/pull/4418) [`0b5f860`](https://github.com/doctor-school/ds-platform/commit/0b5f8600b5a42537d70c54e938902b7092a81f29) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-9 / 029 EARS-7 ([#4411](https://github.com/doctor-school/ds-platform/issues/4411)): when no event is upcoming, the home's nearest-events block (Academy home and doctor home) shows the latest ended events of the same feed read in the past tense, newest first and capped to the host's limit, under the host's past-tense heading — «Последние эфиры» on the Academy home, «Последние события» on the doctor home. The empty state remains only when neither read finds an event; a failed read shows the error state with «Повторить», which re-runs the same reads and renames the heading by what it then shows.

- [#5357](https://github.com/doctor-school/ds-platform/pull/5357) [`7ecb3ee`](https://github.com/doctor-school/ds-platform/commit/7ecb3ee8017672a1b4a8cdcc6f264c88a5896e9f) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 004 EARS-6, 023 EARS-4 ([#4550](https://github.com/doctor-school/ds-platform/issues/4550)): the address of an event or a school that does not exist, or is not public, answers HTTP 404 instead of 200 on both storefronts, with the same not-found page as before. `EventPageGate` and `SchoolPageGate` answer it from the route's `layout.tsx`, above `loading.tsx`, so a real page keeps its skeleton.

- [#5135](https://github.com/doctor-school/ds-platform/pull/5135) [`f056564`](https://github.com/doctor-school/ds-platform/commit/f0565641447e7d51af8818b167d616e874420df6) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 020 EARS-30 / 004 EARS-12 ([#4560](https://github.com/doctor-school/ds-platform/issues/4560)): the page of a cancelled event states every time in one zone. The sentence of the notice and the start of the replacement event now follow the rule of the rest of the page: online and hybrid events in the viewer's zone with its label, offline events in МСК. The replacement follows its own format, which the public read now carries as `cancellation.replacement.format`.

- [#4783](https://github.com/doctor-school/ds-platform/pull/4783) [`5989849`](https://github.com/doctor-school/ds-platform/commit/59898495b4092111a9f2b19f66b506fde7e154ce) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 018 EARS-7 ([#4778](https://github.com/doctor-school/ds-platform/issues/4778)): «Зачем это мне» on the specialty feed carries three items — a new specialty, an international placement, mentorship with an expert. The «Документ по итогам курса» item is gone, since a course may lead to no document ([#4755](https://github.com/doctor-school/ds-platform/issues/4755)). `FEED_VALUE_ITEM_COUNT` is 3, and the items fill the desktop row in three equal columns.

- [#4851](https://github.com/doctor-school/ds-platform/pull/4851) [`eaf07a6`](https://github.com/doctor-school/ds-platform/commit/eaf07a6fbb742a2bcf3a446da59a1ccab8d96942) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 050 EARS-19 ([#4821](https://github.com/doctor-school/ds-platform/issues/4821)): `createPublicListContract` is the one contract of a public list — its read (`q`, facets, `limit`), its answer (`{ data, total, listTotal, facets }`) and its URL state. `GET /v1/public/experts` answers on it: search by name, the facet `project`, 24 experts by default and up to 1000; the cursor is gone. A bad value in a list link, the events pages' links included, is dropped alone instead of voiding the whole link.

  050 EARS-1…18, EARS-21 ([#4821](https://github.com/doctor-school/ds-platform/issues/4821)): `@ds/listing` is the one list module of both sites: the bar with search and facets, the removable chips, the count line, «Показать ещё» and the list states, with the URL as the only state. The fields stand in `@ds/design-system/facet-fields`; the events filter is composed of the same fields and looks as before.

- [#5041](https://github.com/doctor-school/ds-platform/pull/5041) [`d40c57e`](https://github.com/doctor-school/ds-platform/commit/d40c57e7f298438b9faf80dcf67115e8d83abc2d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-14 ([#5031](https://github.com/doctor-school/ds-platform/issues/5031)): the course page tells a doctor who has done every lesson that the course's lessons are done. The progress band, which used to disappear with the last step, now shows «Все уроки пройдены»; WHILE the course leads to a document, the band also carries «Документ по итогам», which selects the document node of the path and brings it into view. A course without a document names none. The band of a doctor in progress or not started, and a guest's page, are unchanged.

- [#2239](https://github.com/doctor-school/ds-platform/pull/2239) [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2027](https://github.com/doctor-school/ds-platform/issues/2027) — the account FAMILY is a legal return target on both storefronts. The
  shared return-target codec derives the family from the one `routes.account` each
  host already declares (a prefix with a segment boundary, so `/accounts` and
  `/account-evil` are still refused) and hands back the matched page rather than
  the cabinet root. The Academy's `/account` and `/account/events` guest bounces
  now carry their own page to the door, so a doctor who opened «Мои события» and
  signed in comes back to it instead of landing on the discovery listing.

- [#2239](https://github.com/doctor-school/ds-platform/pull/2239) [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2027](https://github.com/doctor-school/ds-platform/issues/2027) — the auth flow reads the same on both storefronts. Four rules are written
  down in the `@ds/auth-flow` README (S1 a guest on a closed page is turned around
  on the server, before any paint, carrying their own page; S2 a signed-in visitor
  is bounced off the auth forms the same way; S3 every hop between the entry
  screens carries the return target forward through the shared helper, never a
  bare route literal; S4 every landing honours the carried target through the
  host's one landing rule), and every deviation from them is fixed here.

  On doctor.school the confirmation screen's «Войти», the login screen's «Забыли
  пароль», the reset screen's «Войти», the cabinet's password link and the
  `/register` landing now all carry the target; on the Academy the same is true of
  the `/login` and `/verify` recovery links and of `/reset`, whose «Войти» link
  and post-completion landing learn about the carried target for the first time.
  A doctor who arrives at a closed page and wanders between entry, registration,
  confirmation and recovery comes back to the page they opened, whichever screen
  they finished on.

- [#2229](https://github.com/doctor-school/ds-platform/pull/2229) [`1e9079e`](https://github.com/doctor-school/ds-platform/commit/1e9079e249f094046a38edadc50ae9b8ec709d6e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One auth core for both storefronts ([#2027](https://github.com/doctor-school/ds-platform/issues/2027), epic [#2020](https://github.com/doctor-school/ds-platform/issues/2020) wave 1). The auth client,
  the error dictionary, the bot-protection composition and the field rules move
  out of `apps/portal/lib` and `apps/doctor/lib` into the new private package
  `@ds/auth-flow`, which each host mounts through a value file
  (`lib/auth-flow-config.ts`): the paths, the OTP channels, the captcha site key
  and every sentence a doctor reads stay the host's, the rules are the package's.

  One user-visible delta rides along, and it is the point of gate row 13 ([#2001](https://github.com/doctor-school/ds-platform/issues/2001)):
  on the doctor storefront a 429 from the confirmation step now renders
  «Слишком много попыток. Подождите пару минут и попробуйте снова.» instead of
  «Код не подошёл. Попробуйте ещё раз.» — the confirm-step `catch` routes through
  the same dictionary as every other auth failure, so the status decides the
  sentence. The Academy keeps its own wording and behaviour; its captcha token
  now travels in the `x-smartcaptcha-token` header instead of the request body
  (the api has always accepted both), which is the one transport contract the
  package owns.

- [#2324](https://github.com/doctor-school/ds-platform/pull/2324) [`5064784`](https://github.com/doctor-school/ds-platform/commit/506478497fa1b6879a8f26eb60c01db32d145113) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One sign-in door on both storefronts ([#2027](https://github.com/doctor-school/ds-platform/issues/2027), epic [#2020](https://github.com/doctor-school/ds-platform/issues/2020) wave 1). `@ds/auth-flow/login`
  owns the `/login` screen — the identifier and password fields, the method switch, the
  return-context card and the post-sign-in landing — and both hosts mount it from their
  own route file plus host config. The Academy door is now rendered by the package rather
  than by `apps/portal/app/login/page.tsx`, with no change a signed-in user can see.

  On the doctor storefront the door gains what only the Academy had: the submit button
  reports its in-flight state (`aria-busy`) instead of going quiet, the SmartCaptcha
  challenge is rendered where the api asks for a token, and the «passing the automated
  check» processing notice appears while that token is minted. The same notice now also
  shows on the doctor `/register` and `/reset` screens, which sit inside the shared
  `AuthShell` frame this PR moves into the package. Copy, field order and the steps
  themselves are unchanged on both storefronts.

- [#2482](https://github.com/doctor-school/ds-platform/pull/2482) [`7f0019a`](https://github.com/doctor-school/ds-platform/commit/7f0019a99e5aa438e65e8b2bbcd6eee4d144d9b6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Auth-flow mechanics are package constants, not host data ([#2443](https://github.com/doctor-school/ds-platform/issues/2443), owner
  2026-09-29: «механика работы auth-flow к этим различиям не относится»).

  `AuthFlowHostConfig` no longer accepts `channels` or `returnTo`, and
  `AuthFlowRoutes` no longer accepts `allowAuthenticated`. The package serves sign-in codes over
  `AUTH_FLOW_CHANNELS` (`["email", "sms"]`) on every storefront, and the signed-in
  guard derives its one exemption from the host's reset route
  (`authenticatedAllowedRoutes(routes)`, 003 EARS-28). `identifierFieldSchema()`,
  `loginIdentifierFormSchema()` and `otpIdentifierFormSchema(channel)` no longer
  take a host config. Both host configs drop the keys; those values are unchanged.

  Return-target parking (014 EARS-6) is one package mechanism on both
  storefronts: `RETURN_TARGET_PARKING` (`ds_return_to`, 900 s, host-only), written
  by `parkReturnTarget(request, response?)` and read by the client store with no
  host argument. The Academy middleware and the doctor proxy both park on
  `/login`, `/register` and `/verify`. Behaviour change on the doctor storefront:
  an auth hop that lost the `returnTo` query param now lands on the parked target
  there too, as it already did on the Academy; the query param still wins when
  present. `parkReturnTarget` parks for a guest only - a request carrying the session
  cookie parks nothing - so the post-sign-in router prefetch of
  `/register?returnTo=...` no longer re-parks a target the success handler has
  already consumed (fixes a stale landing on a later plain `/login`,
  pre-existing on the Academy).

  The package also exports `AUTH_FLOW_PRODUCT_DIFFERENCE_FIELDS` — the fields that
  may differ per storefront (`register.promoField`, `landing.specialtyAware`,
  `consents`), each naming the clauses of its row in 021's new «Differences between
  storefronts» table.

  `@ds/storefront-shell` exports `SHELL_PRODUCT_DIFFERENCE_FIELDS` — the header
  `search`, cited in 017's new «Differences between storefronts» table.

- [#2338](https://github.com/doctor-school/ds-platform/pull/2338) [`8ae9c15`](https://github.com/doctor-school/ds-platform/commit/8ae9c15f908d94e49a857121c70a4e9390f1ca14) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One sign-up door on both storefronts ([#2027](https://github.com/doctor-school/ds-platform/issues/2027), epic [#2020](https://github.com/doctor-school/ds-platform/issues/2020) wave 1).
  `@ds/auth-flow/register` owns the `/register` screen — the credential fields, the
  consent block, the bot-protection challenge and the post-registration confirmation
  step — and both hosts mount it from their own route file plus host config. The
  Academy door is now rendered by the package rather than by
  `apps/portal/app/register/page.tsx`, with no change a signed-in user can see.

  Both doors gain the already-registered visitor's way out, «Уже есть аккаунт?
  Войти» ([#2331](https://github.com/doctor-school/ds-platform/issues/2331)), which carries the return target forward like every other
  transition between auth screens; the shared error dictionary now answers a
  rate-limited (429) or failing (5xx) sign-up with the same sentence on both hosts;
  and a return target only rides along once the shared guards have revalidated it.

  Consent tiers, the medical-worker declaration and the partner-data item stay host
  DATA, so each storefront keeps asking exactly what it asked before. The doctor
  storefront's confirmation step is unchanged in what it does and says — it is now
  rendered by the package.

  `<RegisterCard>` draws ONE sign-up composition now. The three host-divergence
  knobs (`submitBlock`, `spacing`, `pendingAffordance`) are gone and the block
  follows the owner's canvas on both storefronts: no consent-withdrawal sentence
  stands on the door (the package default `managerNote` is gone; `consentNote`
  stays a generic slot no host fills), a hairline rule separates the conditions, the
  read-only «продолжая, вы соглашаетесь…» statement stands after that frame and
  above the challenge, and the optional opt-in below the submit carries no
  «необязательно» marker — its position says it. A new `partnerPlateSlot` renders
  the partner-link notice under the promo field. `<LoginCard>` moves the challenge
  from the head of the sign-in-code step to directly above the button it protects,
  as it already stood on the password method. The `Checkbox` box no longer shrinks
  when its label wraps onto several lines.

  Every auth sentence now has ONE source: the package copy defaults, taken from the
  owner's auth canvas. A host config states the SET of fields it renders, its routes,
  endpoints, channels and brand assets — no host words a field any more. The
  optional `copy` deep-partial override carries exactly one host statement: the
  Academy's brand panel (eyebrow «Академия Doctor.School», headline «Среда обитания
  экспертов здравоохранения», sub-copy «Эфиры, программы и сертификация от
  практикующих экспертов — в одном пространстве.», footer «© Doctor.School.»); the
  doctor storefront keeps the package brand copy. On the doctor storefront the
  return-context panel beside the door takes the brand panel's measures: the
  eyebrow at .14em in the panel's pale blue, the assurance line at 14px on the 1.6
  line in the same pale blue, capped at 44ch. `AuthFlowBrandCopy.subcopy` is
  `string | null`, and `<AuthShell>` renders no sub-copy node when its `copy.subcopy`
  is absent or null. The sign-in password field shows the same canvas `••••••••`
  placeholder as sign-up on both hosts (new optional
  `LoginCard` `copy.password.passwordPlaceholder`, package default in auth-flow).

  The sign-up button is LIVE in every state, as the owner's canvas draws it. The
  disabled submit and the reason line beside it are gone — with them the
  `RegisterCardProps.unmetPrecondition` prop and the `RegisterCardTestIds.submitReason`
  test id, both removed from the block's public surface (breaking for any consumer
  that set them; both storefronts are updated here). Pressing with an access
  condition still ungranted states it UNDER the row it belongs to — the same
  sentence as before, now tied to its own checkbox, which turns to the danger tone
  while the statement stands — and sends no command; granting one condition clears
  only its own statement, and the optional opt-in never states anything. A host
  that words a condition its read model carries no statement for says so in the
  card's error banner instead, so a misconfiguration fails at the door rather than
  silently at the server.

  The consent block is drawn from the canvas: the access-conditions frame loses its
  filled header bar for a quiet eyebrow inside a uniform padding, the two
  conditions are separated by a hairline rule, and every consent label — the
  marketing opt-in included — is bold in the ink tone above a small quiet help
  line. `Checkbox` therefore renders its label bold everywhere it is used, and
  paints its box in the danger tone while the control it wraps is `aria-invalid`.

  The auth card family now renders to the canvas measures on both storefronts: the
  logo, the card and the processing notice under it share a 440px column (new
  `--container-auth` token, `max-w-auth`); the title stands 10px above its
  sub-copy; the badge glyph is 26px and takes the tile's accent in dark mode too;
  the «Уже есть аккаунт? Войти» line sits 24px under the form instead of 36px; an
  error-free sign-up card no longer reserves an empty banner gap above the glyph;
  the invisible bot-protection mount no longer adds a second gap above the submit;
  the password hint hangs 7px under its field; the processing notice under the card
  is a left-aligned faint 12/18 line; and the sign-up password field shows the
  canvas `••••••••` placeholder (new `RegisterCardCopy.passwordPlaceholder`).

- [#2408](https://github.com/doctor-school/ds-platform/pull/2408) [`247b352`](https://github.com/doctor-school/ds-platform/commit/247b3524c9addd7e7ebf83a19ac8615a79b3e306) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One password-recovery flow on both storefronts ([#2027](https://github.com/doctor-school/ds-platform/issues/2027), epic [#2020](https://github.com/doctor-school/ds-platform/issues/2020) wave 1).
  `@ds/auth-flow/reset` owns both stages of «Сброс пароля» — the identifier step
  behind the invisible challenge, the code and new-password step with its reveal
  toggle, the resend with its neutral notice, «Начать заново» and the way back to
  sign-in — and both hosts mount it from their `/reset` route through
  `@ds/auth-flow/reset/route`. A signed-in doctor can still open `/reset` (the
  cabinet «Сменить пароль» entry), and a completed reset still lands signed in on
  this host's account page — or on the account or эфир page the visitor arrived
  carrying; any other carried page, an эфир room included, lands on the account
  page.

  What a visitor can notice: the words now follow the owner's canvas on both
  hosts — «Сброс пароля» / «Новый пароль», «Отправить код сброса», «Задать новый
  пароль», «← Вернуться ко входу» and the conditional «Если для … есть аккаунт, мы
  повторно отправили код.» (the doctor storefront used its own wording before);
  the card shows the canvas key glyph; the doctor storefront's new-password field
  gains the show-password toggle the Academy already had; and a reset that
  started from an эфир on the doctor storefront now completes that registration
  before landing, as sign-in does. The doctor storefront, which serves no SMS,
  accepts an email address in the identifier box. The code field is unchanged.
  A refused request, a refused code or password and a refused resend are now
  said in the one error plate above the key glyph, as on the other sign-in
  screens; asking for a new code withdraws a standing «Код не подошёл или пароль
  отклонён.».

- [#2239](https://github.com/doctor-school/ds-platform/pull/2239) [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One server auth read for both storefronts ([#2027](https://github.com/doctor-school/ds-platform/issues/2027), epic [#2020](https://github.com/doctor-school/ds-platform/issues/2020) wave 1). The
  session cookie, the authenticated SSR read with its ADR-0001 §6 fingerprint
  headers, the signed-in guard on the auth screens and the `returnTo` parking
  rule move out of `apps/portal/lib/{header-auth,return-to-origin,use-redirect-if-authenticated}.ts`
  and `apps/doctor/lib/{session,shell-auth}.ts` into `@ds/auth-flow/server`. Each
  host keeps only its own route values (`lib/auth-flow-routes.ts`): which paths
  are its auth screens, which of them a signed-in user may still complete, and —
  on the Academy — the cookie the middleware parks a return target in.
  `@ds/auth-flow/server` re-exports the session declaration that stays owned by
  `@ds/events-storefront/server`, so the cookie name and the fingerprint surface
  exist once in the repo and auth consumers read them from one address.

  Two user-visible deltas ride along. The doctor storefront's `/register` gains
  the signed-in guard it never had ([#675](https://github.com/doctor-school/ds-platform/issues/675) parity): a signed-in doctor opening it is
  sent on instead of being shown a registration form. And a doctor who is sent to
  `/login?returnTo=/account` now lands back on `/account` after signing in
  ([#1987](https://github.com/doctor-school/ds-platform/issues/1987)) instead of on the events landing — the Academy already did this; the
  `/account` landing shape now lives in the shared codec both hosts read.
  Everything else — the screens, their copy, the order of the steps — is
  unchanged on both storefronts.

- [#2388](https://github.com/doctor-school/ds-platform/pull/2388) [`c754a6d`](https://github.com/doctor-school/ds-platform/commit/c754a6d5a11e8d72ef26d7cc756cc26cafda3977) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One confirmation step on both storefronts ([#2027](https://github.com/doctor-school/ds-platform/issues/2027), epic [#2020](https://github.com/doctor-school/ds-platform/issues/2020) wave 1).
  `@ds/auth-flow/verify` owns the «Проверьте почту» step — the code field, the
  resend link with its notice line, the success banner and the «Уже
  регистрировались?» way out — and both hosts render it: the Academy mounts
  `@ds/auth-flow/verify/route` from `apps/portal/app/verify/page.tsx`, the doctor
  storefront renders the same body inline on its registration door. The Academy
  deep link from the verification mail (`/verify#email=…`) keeps working; a host
  opts into it with `verify.deepLinkEntry`.

  What a visitor can notice: every failure — a wrong code, a refused resend, a
  rate-limited (429) or failing (5xx) request — now appears as ONE banner above the
  title, worded by the shared error dictionary on both hosts; an incomplete code
  says «Введите код.»; the doctor storefront shows «Код принят — входим…» once the
  code is accepted and refreshes the page after landing, as the Academy did.
  The code stays six characters with a letter-capable keyboard.

  `<EmailConfirmCard>` follows the owner's canvas: canvas eyebrows and gaps, the
  hint and the resend notice at the 13px `caption` step, a hairline rule above the
  already-registered block, the two actions sharing one
  wrapping row, and the error plate above the title. New, additive: a `testIds`
  prop (defaults are the ids the block shipped with) and the exported
  `EMAIL_CONFIRM_TEST_IDS` / `EmailConfirmCardTestIds`.

- [#2239](https://github.com/doctor-school/ds-platform/pull/2239) [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2027](https://github.com/doctor-school/ds-platform/issues/2027) — a doctor who confirms their email is taken straight to what they came
  for. The confirmation screen used to hand over to a «Почта подтверждена» card
  with a «Вернуться к эфиру →» button and a secondary «в личный кабинет»: one more
  screen and one more click between the code and the эфир. That step is gone — the
  storefront now navigates to the honoured destination itself, exactly as the
  Academy has always done after `/verify`.

  Where it lands is unchanged and still decided by the server: the page the doctor
  came from when the carried target is still live, the nearest honest destination
  when it ended, filled up or was unpublished, and the events feed (or the
  storefront home) for a doctor who arrived with nothing to return to. The
  navigation replaces the spent code form rather than stacking on it, so Back does
  not lead to a dead code entry. A confirmation whose sign-in replay fails still
  verifies the email and still sends the doctor to the sign-in door carrying the
  target.

  The rule is now written down for both storefronts as standard S5 in the
  `@ds/auth-flow` README, and the 021 spec carries the owner's decision as its
  «Amendment — 2026-09-17».

- [#2418](https://github.com/doctor-school/ds-platform/pull/2418) [`b2aff14`](https://github.com/doctor-school/ds-platform/commit/b2aff149c351d8fb23b197d4816f1cb33289385d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-7 ([#2242](https://github.com/doctor-school/ds-platform/issues/2242)): a guest who opens a doctor-storefront room URL `/events/<slug>/room` is now redirected to this host's `/login?returnTo=%2Fevents%2F<slug>%2Froom` instead of the event page, and signing in lands them back in the room where the entry gate re-runs — the same door the Academy room uses. The `@ds/room` return codec now validates a room return against the host's own event-page shape (`/webinars/<slug>` or `/events/<slug>`), and the doctor auth-flow config states `room: "/events/:slug/room"`. The shared sign-in and sign-up mounts (`@ds/auth-flow` `LoginRoute` / `RegisterRoute`) now answer a room return from the host's `routes.room` as a landing in its own right, like the account family, so a host without a parking cookie no longer drops it on the default landing.

- [#2416](https://github.com/doctor-school/ds-platform/pull/2416) [`5734653`](https://github.com/doctor-school/ds-platform/commit/57346537ff53a3e42223da952d86f50f30eb592e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A doctor who signs in on the doctor storefront now lands where a doctor who was
  already signed in lands ([#2333](https://github.com/doctor-school/ds-platform/issues/2333), 021 EARS-3 / LD-4): the specialty feed when a
  specialty is remembered — including one kept on the PROFILE rather than in this
  browser's guest cookie — and the front page otherwise.

  The door's landing is decided at guest render, when no session exists and only
  the guest cookie can be read. The shared sign-in, sign-up and confirmation
  mounts now also hand their door a server action (`signedInLandingAction`, a
  package-internal module the mounts import directly — deliberately not exported
  from the `@ds/auth-flow/server` barrel, which also reaches client code) that runs the SAME `resolveArrivalLanding` rule again on
  the action's own request, which carries the new session cookie. The door awaits
  it after password sign-in, after code sign-in and after the post-confirmation
  sign-in, then completes the carried target over it exactly as before: a
  validated `returnTo` still wins, and a failed call keeps the guest-time landing.
  The action closes over the host's landing config (encrypted by Next), so the
  browser passes no argument. The Academy's landing is a constant, so it gets no
  action and behaves byte for byte as before.

- [#2236](https://github.com/doctor-school/ds-platform/pull/2236) [`37982db`](https://github.com/doctor-school/ds-platform/commit/37982dbaf703cfe17ce5f42e9035bec2dc1717f5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fit the giant footer wordmark to its box on both storefronts ([#2234](https://github.com/doctor-school/ds-platform/issues/2234)): the container-query coefficient each host carries is now derived from the measured glyph run of its own wordmark (`min(15.07cqw,240px)` for «Doctor.School», `min(8.76cqw,150px)` for «Academy.Doctor.School») instead of a hand-guessed one, so the run lands on the canvas's 96.5% of the footer box at every width. The old coefficients over-scaled the run by 2.4% (Doctor) and 5.7% (Academy) of the box — `overflow: hidden` clipped the tail of the word at EVERY viewport, which is what the owner hit on a 390px phone.

- [#4806](https://github.com/doctor-school/ds-platform/pull/4806) [`0f0ad57`](https://github.com/doctor-school/ds-platform/commit/0f0ad57d1e3223ab7124ff38b1363be43eb579d2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - On the doctor storefront the header «Войти / Регистрация» brings the visitor back
  to the course, step or school page they were on ([#4801](https://github.com/doctor-school/ds-platform/issues/4801)), after a sign-in and after
  «Создать аккаунт». Only the page's path is carried, so no interest in a school is
  recorded. Event pages, home, feeds, the room and the Academy behave as before.

- [#2222](https://github.com/doctor-school/ds-platform/pull/2222) [`5130f8a`](https://github.com/doctor-school/ds-platform/commit/5130f8a3eab111d3258d52deb93b76211f6f5860) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `/documents/<slug>` (privacy policy, photo/video consent) answers 200 again in the built image: the root `.dockerignore` no longer strips `packages/legal-content/documents/*.md` from the on-box build context, so `outputFileTracingIncludes` ships the texts into the standalone bundle. The `standalone-boot` CI check now probes `/documents` and `/documents/privacy-policy` per app and requires HTTP 200 ([#2012](https://github.com/doctor-school/ds-platform/issues/2012)).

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

- [#2492](https://github.com/doctor-school/ds-platform/pull/2492) [`1cb4407`](https://github.com/doctor-school/ds-platform/commit/1cb4407ad373d69480b4c8ebded47bb82161912a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One sign-out destination on both storefronts ([#2488](https://github.com/doctor-school/ds-platform/issues/2488)).

  - `@ds/auth-flow/host-config` exports `SIGN_OUT_DESTINATION` (`"/"`, 003
    EARS-10): where a visitor lands after signing out from `/account`. A package
    constant, not host data — the two storefronts cannot diverge on it.
  - The Academy account page now sends a signed-out visitor to the storefront home
    (`/`) instead of `/login`; doctor.school already did. Both account screens
    navigate to the package constant.

- [#2498](https://github.com/doctor-school/ds-platform/pull/2498) [`f497914`](https://github.com/doctor-school/ds-platform/commit/f4979144b471764dc32748ef614dcd4100dde15e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A registration intent lives only inside the sign-in flow that carried it
  ([#2495](https://github.com/doctor-school/ds-platform/issues/2495), 014 EARS-6 amendment 2026-09-30). The shared `parkReturnTarget` rule
  now drops the parked `ds_return_to` target when a guest opens an auth door
  (`/login`, `/register`, `/verify`, `/reset`) without a guard-clean `returnTo`,
  so pressing «Записаться», abandoning the sign-in and later signing in through
  the header no longer registers the visitor. Both storefronts wire the same four
  doors; the reset door joins the doctor proxy and the Academy middleware matcher.

- [#2436](https://github.com/doctor-school/ds-platform/pull/2436) [`0a7760d`](https://github.com/doctor-school/ds-platform/commit/0a7760d2c18da7fbc6feb9ac70bb1bc0a2e8569c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Both storefronts (Витрина and Академия) get a browser-tab icon: the brand mark
  cut out of the logo ([#2018](https://github.com/doctor-school/ds-platform/issues/2018)). `app/icon.svg` carries the logo's three mark paths
  byte for byte in a square viewBox, and `app/favicon.ico` is the same mark
  rasterised at 16/32/48 px for clients that request `/favicon.ico` directly, so
  that request now answers 200 instead of 404.

- [#2231](https://github.com/doctor-school/ds-platform/pull/2231) [`82697f8`](https://github.com/doctor-school/ds-platform/commit/82697f8e81fdc31989757c83b93a96547eed06a9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Pin the shared storefront footer to the viewport bottom on short pages of both storefronts ([#2228](https://github.com/doctor-school/ds-platform/issues/2228)): the Academy root layout becomes a min-full-height flex column with the route content growing, and the cabinet screens / profile block stop claiming a full viewport of their own so the footer follows the content instead of dropping a viewport below the fold.

- [#3196](https://github.com/doctor-school/ds-platform/pull/3196) [`1c38da8`](https://github.com/doctor-school/ds-platform/commit/1c38da8e126b799f2a8e439942aff81f533dc611) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The storefronts' footer crossing to the sibling storefront (017 EARS-12 / LD-4,
  [#3147](https://github.com/doctor-school/ds-platform/issues/3147)) is built from the configured origin instead of a hardcoded production
  URL, so a stage slot's doctor storefront links to its own `academy-<slot>.…`
  host and its Academy to its own `doctor-<slot>.…` host. Both are read at request
  time by one shared reader (`@ds/storefront-shell/sibling-origin`) and refuse to
  render without the value. The doctor container reads the EXISTING
  `ACADEMY_PUBLIC_ORIGIN` (already in production `/etc/ds-platform/api.env` for the
  admin, [#2619](https://github.com/doctor-school/ds-platform/issues/2619)). The portal needs a NEW REQUIRED key: production
  `/etc/ds-platform/api.env` needs the line `DOCTOR_PUBLIC_ORIGIN=https://doctor.school`
  BEFORE this ships; a local `apps/portal/.env.local` needs
  `DOCTOR_PUBLIC_ORIGIN=http://localhost:3004` and `apps/doctor/.env.local`
  `ACADEMY_PUBLIC_ORIGIN=http://localhost:3001` (see the apps' `.env.example`).
  Stage slots get both from `tools/staging/slot.mjs`.

- [#2447](https://github.com/doctor-school/ds-platform/pull/2447) [`4de16f8`](https://github.com/doctor-school/ds-platform/commit/4de16f878510fecfabc639ce66c63289594978f1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The storefront sign-in door serves codes over e-mail AND SMS again, exactly as the Academy does: the identifier box accepts an E.164 phone and the code step offers the SMS channel ([#2411](https://github.com/doctor-school/ds-platform/issues/2411)). Registration stays e-mail-only on both hosts.

- [#2057](https://github.com/doctor-school/ds-platform/pull/2057) [`5dc1a61`](https://github.com/doctor-school/ds-platform/commit/5dc1a617adcb66eb5716d498b4223a133e6947db) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Forward the client's `x-forwarded-for` on every SSR authed read ([#2054](https://github.com/doctor-school/ds-platform/issues/2054)).

  Since [#1655](https://github.com/doctor-school/ds-platform/issues/1655) the api runs behind `FastifyAdapter({ trustProxy })`, so `request.ip`
  is the real browser taken from the forwarded chain and the BFF session
  fingerprint (ADR-0001 §6) is bound to the BROWSER's IP/24. Every server-side read
  from the Next containers built its own header set and dropped the chain, so the
  api saw the container address (172.18.0.x), re-derived a different fingerprint and
  401'd valid sessions — signed-in doctors were bounced off «Мои события» and the
  event/room pages.

  `ForwardedSession` gains a required `forwardedFor`, and one canonical
  `forwardedSessionFrom` / `forwardedHeaders` pair in `@ds/events-storefront/server`
  now builds every hop's headers (`@ds/room` mirrors it as `roomForwardedHeaders`
  for its own structural `RoomSession`, which likewise gains the field). Both are
  required-field additions to an exported interface, i.e. breaking for consumers.

- Updated dependencies [[`2182895`](https://github.com/doctor-school/ds-platform/commit/21828953c57df005af31ac9ebc41f8dfa45330fa), [`2182895`](https://github.com/doctor-school/ds-platform/commit/21828953c57df005af31ac9ebc41f8dfa45330fa), [`83ff066`](https://github.com/doctor-school/ds-platform/commit/83ff066c62000b5879586f393996766e79b0b85b), [`e0efb4a`](https://github.com/doctor-school/ds-platform/commit/e0efb4a5a2f684f68595dbc68eed8b9429982745), [`b7b2f39`](https://github.com/doctor-school/ds-platform/commit/b7b2f3979a63ec6f923b09811473916cba2728b9), [`3e5d784`](https://github.com/doctor-school/ds-platform/commit/3e5d7841bb990d843bea6bc868f6ac01d67557e5), [`3e39ff9`](https://github.com/doctor-school/ds-platform/commit/3e39ff99fe82497cee17e47f47e24777d04982e3), [`7c69aa0`](https://github.com/doctor-school/ds-platform/commit/7c69aa082318b3513ec5b711ff16bda37b747137), [`b023c1e`](https://github.com/doctor-school/ds-platform/commit/b023c1eac43a77fd9c59bbc457571bdf204718ad), [`edcf6f2`](https://github.com/doctor-school/ds-platform/commit/edcf6f2b661479fdf6678d423a0dd72af8f54d10), [`2c6b386`](https://github.com/doctor-school/ds-platform/commit/2c6b386ec31fe60f214ee05502cd6089acd292c9), [`24e940f`](https://github.com/doctor-school/ds-platform/commit/24e940f36a1ee46b00902dd3dfc011dc5395f701), [`3d9502c`](https://github.com/doctor-school/ds-platform/commit/3d9502c7511ecfc6be80f9bed831106eea990bd1), [`e782e24`](https://github.com/doctor-school/ds-platform/commit/e782e24b5ed9144c2c8139b35fccd42c04703339), [`cfb91e6`](https://github.com/doctor-school/ds-platform/commit/cfb91e68017cca109c9c119beae25af930ad9d91), [`a2c54eb`](https://github.com/doctor-school/ds-platform/commit/a2c54eba0a7581171811371aa90f5d9967962db4), [`c0b6da8`](https://github.com/doctor-school/ds-platform/commit/c0b6da853401d23d93117224ef81b339a95f3e15), [`492f37a`](https://github.com/doctor-school/ds-platform/commit/492f37ae4de5086a7b6366c9b6d40a6283b10d1a), [`bb3eab5`](https://github.com/doctor-school/ds-platform/commit/bb3eab599c5154a8730787fceb87ff3e6dd97d1e), [`9f76b15`](https://github.com/doctor-school/ds-platform/commit/9f76b15097b18af1b86cb8e04ae3c96064049ba8), [`e38de39`](https://github.com/doctor-school/ds-platform/commit/e38de3977df1e2398bf49a125f6f170796f7ecb4), [`b899839`](https://github.com/doctor-school/ds-platform/commit/b89983936c3acb7da3f64ca5297ec8fce6bac3be), [`de75e02`](https://github.com/doctor-school/ds-platform/commit/de75e025388e442097f044877be389626b969aba), [`4349d38`](https://github.com/doctor-school/ds-platform/commit/4349d38b8190ef7f5807fc2c90779570549a1886), [`374a0c8`](https://github.com/doctor-school/ds-platform/commit/374a0c8d2e3f22ce85006da39f996901003502ef), [`40352e8`](https://github.com/doctor-school/ds-platform/commit/40352e8b68517e820c010f3e986af0039470cb06), [`ba10ac8`](https://github.com/doctor-school/ds-platform/commit/ba10ac8938b11a0a2bee7cf01e912056b749bf45), [`cd07013`](https://github.com/doctor-school/ds-platform/commit/cd07013b07dddeeef9a5c0ab1cf13e897ff8fcd2), [`e671d42`](https://github.com/doctor-school/ds-platform/commit/e671d42a3993cf4903b5e430a274a9b3c63c0661), [`014853a`](https://github.com/doctor-school/ds-platform/commit/014853a9bbcd231d855fbd9a9c53ac99ba0be27f), [`5edb1b3`](https://github.com/doctor-school/ds-platform/commit/5edb1b37eed552944a93e87120d6ba88c7a45322), [`112cd7f`](https://github.com/doctor-school/ds-platform/commit/112cd7fb12b2b6f2e797eeacd7b3b605e24975b0), [`a73620b`](https://github.com/doctor-school/ds-platform/commit/a73620bacba54ae59c5e1206578deb2f637544c2), [`7fdbb55`](https://github.com/doctor-school/ds-platform/commit/7fdbb550f2e221f5b1d70ea8b2a6d9ac214d9bef), [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98), [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98), [`a7f0966`](https://github.com/doctor-school/ds-platform/commit/a7f0966240c116ef078743fc831a8574d5395359), [`e636202`](https://github.com/doctor-school/ds-platform/commit/e6362020b49e979916276d889cd42229f5b7add4), [`76adeca`](https://github.com/doctor-school/ds-platform/commit/76adeca3ac5a1ab227f78a284e78c74e66f64f2e), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`ee00683`](https://github.com/doctor-school/ds-platform/commit/ee00683cc0059016117cb2fcd502ba143e26babd), [`752ae8f`](https://github.com/doctor-school/ds-platform/commit/752ae8f6292c7b92962be27872389b63a3e96f14), [`943edad`](https://github.com/doctor-school/ds-platform/commit/943edad731054e50928db9669219403756239e22), [`0d6c948`](https://github.com/doctor-school/ds-platform/commit/0d6c9483e85cac3b3f9870a5e02344bbd9c0d67b), [`33ddabf`](https://github.com/doctor-school/ds-platform/commit/33ddabf720e46b11c007a75f83515417fd9939a8), [`bc3cb0b`](https://github.com/doctor-school/ds-platform/commit/bc3cb0b8135a5e03dc50e4831dea24b31ef73c52), [`c7fc123`](https://github.com/doctor-school/ds-platform/commit/c7fc1234591c20ea4a3bb9b9445957bfc1f3a1bd), [`15b946b`](https://github.com/doctor-school/ds-platform/commit/15b946b28ad14f31e86cf4e6b247f18dda3579c0), [`20a4deb`](https://github.com/doctor-school/ds-platform/commit/20a4deb0cc326f980abd0d1cbc68d3a5d1af9c20), [`4b547e2`](https://github.com/doctor-school/ds-platform/commit/4b547e23a92079bd4881378b480efdf91a70844f), [`dbb6f0e`](https://github.com/doctor-school/ds-platform/commit/dbb6f0e82897f0c4bf1a7ab82a6da797bb10ec9f), [`62ef2e0`](https://github.com/doctor-school/ds-platform/commit/62ef2e0efaed1ca7b853a3fc99728a39cf570404), [`16577f6`](https://github.com/doctor-school/ds-platform/commit/16577f69d81c262b1375871ac13861d0bf350b57), [`e4a9c7e`](https://github.com/doctor-school/ds-platform/commit/e4a9c7e2d048fa1d727285fb35edf0216545aafa), [`0731e61`](https://github.com/doctor-school/ds-platform/commit/0731e61b027ae12c89aa9f0201a440b9fd41cb6f), [`442a170`](https://github.com/doctor-school/ds-platform/commit/442a1709749a067cca83b52f4d00a2f37a812c5d), [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af), [`5c15532`](https://github.com/doctor-school/ds-platform/commit/5c15532f4a520f3925465722d4852f9e30b28761), [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af), [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c), [`667fac3`](https://github.com/doctor-school/ds-platform/commit/667fac32b2f6746beb230cd65278f5d942444268), [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c), [`3e096ee`](https://github.com/doctor-school/ds-platform/commit/3e096ee48dff155248caa9cf2122f4db7d70bc8a), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd), [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd), [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643), [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c), [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c), [`76a7d69`](https://github.com/doctor-school/ds-platform/commit/76a7d694820ba6764341711aab83215395ec4770), [`0414416`](https://github.com/doctor-school/ds-platform/commit/04144165b50d7087a936735b16ec392db8260092), [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d), [`2afbe91`](https://github.com/doctor-school/ds-platform/commit/2afbe9163a349ed897b2ff7071de6801f8528ad3), [`4cbb0a6`](https://github.com/doctor-school/ds-platform/commit/4cbb0a6fe354186f588a3a24830fa1da41e592b1), [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d), [`b0f7a37`](https://github.com/doctor-school/ds-platform/commit/b0f7a37961a2b8d790105b225c3b4644e4db5ede), [`a4ef875`](https://github.com/doctor-school/ds-platform/commit/a4ef875edfa5c30a77b4a4a65b47dbb1242212d4), [`09a5a9b`](https://github.com/doctor-school/ds-platform/commit/09a5a9b4e82677e928345451a76115da096e61ae), [`1007607`](https://github.com/doctor-school/ds-platform/commit/100760758ea20b96c818a680730ad278372839bb), [`af1d32a`](https://github.com/doctor-school/ds-platform/commit/af1d32a7653fb42c07a7952e092f83ccc293a401), [`48cfb4f`](https://github.com/doctor-school/ds-platform/commit/48cfb4f9a16ceafb757770b56a164883fa9b14b7), [`c092e97`](https://github.com/doctor-school/ds-platform/commit/c092e976573859a4f038cecba5e536d9c280805f), [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e), [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e), [`18a00a2`](https://github.com/doctor-school/ds-platform/commit/18a00a2a7c2df9b6e08cc4b77763395586953305), [`337781d`](https://github.com/doctor-school/ds-platform/commit/337781deec3fa39a22bf0c7e56fbc273b65e3378), [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611), [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611), [`b8c6527`](https://github.com/doctor-school/ds-platform/commit/b8c6527a85019e0ce83e2bceccf81d035dad23c8), [`94e86cd`](https://github.com/doctor-school/ds-platform/commit/94e86cd43a44d16a9941d5eb8ce084d2462873ca), [`ef1a51a`](https://github.com/doctor-school/ds-platform/commit/ef1a51a8dcccd58df558c4faa5306176ed50761b), [`ef1a51a`](https://github.com/doctor-school/ds-platform/commit/ef1a51a8dcccd58df558c4faa5306176ed50761b), [`2757e35`](https://github.com/doctor-school/ds-platform/commit/2757e35e1be7eb30b9a268bf77e19b43c0e8edb1), [`ced3233`](https://github.com/doctor-school/ds-platform/commit/ced32333bb46d87eb82b5cb6b5a0f580072856af), [`cc7b085`](https://github.com/doctor-school/ds-platform/commit/cc7b085c00146833a6f7a638bdbe525fd961f56d), [`7c196df`](https://github.com/doctor-school/ds-platform/commit/7c196df34bf9d8b4299f1d6c8778f7e02eaae065), [`8b00db3`](https://github.com/doctor-school/ds-platform/commit/8b00db3c60da19c898605d39adaf403d51788b6b), [`ffcbc8b`](https://github.com/doctor-school/ds-platform/commit/ffcbc8b953769a71c4cce16d6540730125f1cc31), [`fff3810`](https://github.com/doctor-school/ds-platform/commit/fff3810709b487013c63846fc454674fe4803d3d), [`b196077`](https://github.com/doctor-school/ds-platform/commit/b1960779456bd91bc0906788c356f822140fa855), [`b697504`](https://github.com/doctor-school/ds-platform/commit/b697504df84a2278ea4151847ea444f84fcff516), [`2eba497`](https://github.com/doctor-school/ds-platform/commit/2eba4974e2bb45c98c591b47c803807ecd4b5459), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`ca26d35`](https://github.com/doctor-school/ds-platform/commit/ca26d355939be3305861d2124389e36aca298ba8), [`c9d821d`](https://github.com/doctor-school/ds-platform/commit/c9d821d314725927d7f20aacc04081f07f8629e7), [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336), [`5922a37`](https://github.com/doctor-school/ds-platform/commit/5922a373daa5fd617f2b3076cf7ea9be97f4c32b), [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336), [`ce4873c`](https://github.com/doctor-school/ds-platform/commit/ce4873c54d81d9677719abc2fc2a9fb74188be52), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`cb37f3f`](https://github.com/doctor-school/ds-platform/commit/cb37f3f9a9a381b99026d5424b06b9159f7cacf5), [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e), [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e), [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77), [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77), [`d343086`](https://github.com/doctor-school/ds-platform/commit/d34308684b0abd775bd38a6d79f8535a19d3ca53), [`8350915`](https://github.com/doctor-school/ds-platform/commit/835091584a7a9f2e44a3e5dbbc70bd27e7b17495), [`3cbb163`](https://github.com/doctor-school/ds-platform/commit/3cbb16363e5cda884853b49278a30d373507c408), [`c9f83ad`](https://github.com/doctor-school/ds-platform/commit/c9f83adaeb194a3d53f33a019c45a2e26ccdb489), [`4f6fb18`](https://github.com/doctor-school/ds-platform/commit/4f6fb1869cbf13a68d7433c7aaf798fac21af4ab), [`f4be8fc`](https://github.com/doctor-school/ds-platform/commit/f4be8fc90d07cd167141150a7c5bbcdf63426a0f), [`406ef0c`](https://github.com/doctor-school/ds-platform/commit/406ef0c73e1ceafe668f77422ad09cae2b3ad298), [`6524fa1`](https://github.com/doctor-school/ds-platform/commit/6524fa149d6feb1586f316004bf435d00469491e), [`6afe6e3`](https://github.com/doctor-school/ds-platform/commit/6afe6e336b15e8a0eaa9c502e72a17c9a1f09a99), [`44902f9`](https://github.com/doctor-school/ds-platform/commit/44902f9e0b23af2eb8e3227ed78392f3afaa891d), [`cea32b7`](https://github.com/doctor-school/ds-platform/commit/cea32b79bc496b99220c03bca8d072dfbde76a1b), [`22c8d1e`](https://github.com/doctor-school/ds-platform/commit/22c8d1ef07a7ebf501389b75ae8b1309eb3e0de9), [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085), [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085), [`b00b042`](https://github.com/doctor-school/ds-platform/commit/b00b042452a1323b34e9580035a3ee014597cc82), [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb), [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb), [`8c72f43`](https://github.com/doctor-school/ds-platform/commit/8c72f43cd72f8fad78a7952e6e71309ab055b2b0), [`8b3abd4`](https://github.com/doctor-school/ds-platform/commit/8b3abd4e224326a56958b0e8fb3a49f8465b1f3d), [`d2f3d91`](https://github.com/doctor-school/ds-platform/commit/d2f3d91dcae0e6be16cb50c9c598dfd000f4a678), [`3f5fb3e`](https://github.com/doctor-school/ds-platform/commit/3f5fb3efc32cb9b49e61662a57e79157e52fc2eb), [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2), [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2), [`4016b60`](https://github.com/doctor-school/ds-platform/commit/4016b60050758927b682d76baae9cddbfd2d9330), [`a8eed16`](https://github.com/doctor-school/ds-platform/commit/a8eed16a5c10884386df93c1af1fd650296ef2d9), [`1a6572d`](https://github.com/doctor-school/ds-platform/commit/1a6572de022247474a1209c9ba4f0409ba1b51a4), [`c5b00a4`](https://github.com/doctor-school/ds-platform/commit/c5b00a46231c2505c378df27fc0856f07260483b), [`0b41632`](https://github.com/doctor-school/ds-platform/commit/0b41632eda3cdbbf574fe202624bbdf6b1e754e3), [`0d8d973`](https://github.com/doctor-school/ds-platform/commit/0d8d973b1e42c3ec60635d8856c1f65dc2085265), [`d2df276`](https://github.com/doctor-school/ds-platform/commit/d2df276fae7fa13cedbd6c3ba22a628908b7b1d0), [`f7405fb`](https://github.com/doctor-school/ds-platform/commit/f7405fb4e9b9a68f3fa353d469056d188229b415), [`afb9041`](https://github.com/doctor-school/ds-platform/commit/afb90416e89733c738cca23832c98a741077d1ec), [`6472a7a`](https://github.com/doctor-school/ds-platform/commit/6472a7af3faafdcc698722ef0cd349b54db13254), [`6292dc0`](https://github.com/doctor-school/ds-platform/commit/6292dc0877aaf134d7161660330cb1602534b14d), [`0d4da1f`](https://github.com/doctor-school/ds-platform/commit/0d4da1f1f7cbdf106e09e1907dc2d07d5478591f), [`8c46e5a`](https://github.com/doctor-school/ds-platform/commit/8c46e5a7a9c912d43e9dbe69c46810cbbc2f5a1b), [`f76edf9`](https://github.com/doctor-school/ds-platform/commit/f76edf94b1f71a40595be2c295eb631cc3dc56e5), [`da58550`](https://github.com/doctor-school/ds-platform/commit/da585506e07514d57ce6fd8083a1c28c8b543cb5), [`65af6b1`](https://github.com/doctor-school/ds-platform/commit/65af6b1b8c7490cb0982233a3c41fa4bf0009da1), [`5c52004`](https://github.com/doctor-school/ds-platform/commit/5c52004c3403f167dd0d89a4544defd3a6a172c3), [`477fb14`](https://github.com/doctor-school/ds-platform/commit/477fb1436b9796becaf35b3f390576afc2e15bc0), [`d752f97`](https://github.com/doctor-school/ds-platform/commit/d752f970b3931bb6a5d2699800a1466254471145), [`59ba497`](https://github.com/doctor-school/ds-platform/commit/59ba49768494c1dd54cd8f3a86ca38e745dfb1e5), [`4fcb5c7`](https://github.com/doctor-school/ds-platform/commit/4fcb5c756b1b7fcb6cade20c32f1d4c96193ea2a), [`53e43e0`](https://github.com/doctor-school/ds-platform/commit/53e43e0d5ebdab6e93517e9b8cd149e487284a33), [`6d58229`](https://github.com/doctor-school/ds-platform/commit/6d58229bb05897b4e121b7e2f56a22dcf2f73de4), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`a96324a`](https://github.com/doctor-school/ds-platform/commit/a96324ad91d0598643e8dccedf71e41c7c6feed2), [`94e9c36`](https://github.com/doctor-school/ds-platform/commit/94e9c36ccdaa90005a9a9958279b6b521e5bbf8a), [`0614f2c`](https://github.com/doctor-school/ds-platform/commit/0614f2c6ac5c52fe7b7b107505c0fdcf2cd29d1b), [`0614f2c`](https://github.com/doctor-school/ds-platform/commit/0614f2c6ac5c52fe7b7b107505c0fdcf2cd29d1b), [`6040122`](https://github.com/doctor-school/ds-platform/commit/6040122fdbe6d98643612e1a3ad851b0861257a0), [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6), [`acf0843`](https://github.com/doctor-school/ds-platform/commit/acf08437deb632da918cb1a07c25f123fa65d15d), [`e712be2`](https://github.com/doctor-school/ds-platform/commit/e712be27b7564e1a925532377002638c1164489b), [`0212f80`](https://github.com/doctor-school/ds-platform/commit/0212f80678da2fb087688192404cf0c5447f1521), [`ede12bc`](https://github.com/doctor-school/ds-platform/commit/ede12bc93eeee678552e81aff9e11ccd818ad9dd), [`d8ab3cf`](https://github.com/doctor-school/ds-platform/commit/d8ab3cfd6532eec4e41db63a5953a4d114c50d82), [`c8c05f2`](https://github.com/doctor-school/ds-platform/commit/c8c05f2845da1edaf3376eeda5a8c0fa103ad8b7), [`b7e60a5`](https://github.com/doctor-school/ds-platform/commit/b7e60a50f125a4c0e587a073d979b3dd0aa7b01a), [`33bb5c4`](https://github.com/doctor-school/ds-platform/commit/33bb5c4db4266b22af15ab557e62c5a78f10e85d), [`efd124c`](https://github.com/doctor-school/ds-platform/commit/efd124c00c6194e5e965b4789b84acf017e74391), [`9e32b66`](https://github.com/doctor-school/ds-platform/commit/9e32b66fb30afe88e56afb74b3a5cdbf37e2f57d), [`6eb85b4`](https://github.com/doctor-school/ds-platform/commit/6eb85b467b431570d069a232582126bccefa24da), [`ee5f0d5`](https://github.com/doctor-school/ds-platform/commit/ee5f0d5cc4b86a1e6dc45722ff88cc03cf690dd5), [`fb38777`](https://github.com/doctor-school/ds-platform/commit/fb387779501473a8c19f1aaf19272b4b4bc3962e), [`7ac7bd1`](https://github.com/doctor-school/ds-platform/commit/7ac7bd1567b47af7d321d87b94a68eb171e2598b), [`0d505a0`](https://github.com/doctor-school/ds-platform/commit/0d505a0452c2579719f4d106978ec4504e6f553f), [`7ce803d`](https://github.com/doctor-school/ds-platform/commit/7ce803d52e9f4dd7df9f71d19d0e912030205174), [`95f8ef7`](https://github.com/doctor-school/ds-platform/commit/95f8ef7a0c9d1a2be9e0d2f530b6c2ad3452e27e), [`d67683f`](https://github.com/doctor-school/ds-platform/commit/d67683f69b9df535d13e9735e2931c1647d18e7f), [`b8e3b43`](https://github.com/doctor-school/ds-platform/commit/b8e3b4300efab5408ebccc70f9b6affdfe6e2eca), [`7068f13`](https://github.com/doctor-school/ds-platform/commit/7068f138748ccdda57597777f439c73794803999), [`f2a95be`](https://github.com/doctor-school/ds-platform/commit/f2a95befe89346d10265b9cea0ceb4c4cfe2396d), [`b35d573`](https://github.com/doctor-school/ds-platform/commit/b35d573a0e9e15c315cf9f8e0c641c5917f9a29f), [`459a4d7`](https://github.com/doctor-school/ds-platform/commit/459a4d750fa1ead35e69f247dbd0c2d342cd76c4), [`e14c930`](https://github.com/doctor-school/ds-platform/commit/e14c930bcf16cf120b706a1757fedb9aa0c822bb), [`75cd103`](https://github.com/doctor-school/ds-platform/commit/75cd103965f30efdb845bff8e26a01517c9aabf3), [`c0c5ca6`](https://github.com/doctor-school/ds-platform/commit/c0c5ca67601210283e4ca28d6619e881196ddcd5), [`1d044ef`](https://github.com/doctor-school/ds-platform/commit/1d044eff367955f42e720b8daede06456f7edafe), [`b4ef887`](https://github.com/doctor-school/ds-platform/commit/b4ef8870accda653433603550d8d4c1a3ccc91d8), [`83a6ac3`](https://github.com/doctor-school/ds-platform/commit/83a6ac363ff91b430a20dcff73b7032f74c22e80), [`93def2c`](https://github.com/doctor-school/ds-platform/commit/93def2ccacfc1543efac5bfa68d4f173110f2754), [`46d306f`](https://github.com/doctor-school/ds-platform/commit/46d306fe67fe63de6527ce6aed9eae7f6545c491), [`826cc75`](https://github.com/doctor-school/ds-platform/commit/826cc75e7b75a785dcd8f88652baf77ccd209bcb), [`84f9123`](https://github.com/doctor-school/ds-platform/commit/84f9123b525232a3e028e0acaf2979adeb078c79), [`4e438b3`](https://github.com/doctor-school/ds-platform/commit/4e438b35bd1ab456f7e0a33dc16a139521ee2ce0), [`55054a8`](https://github.com/doctor-school/ds-platform/commit/55054a8ee23840025ee7bc75cd0bf5da0139df63), [`027b52d`](https://github.com/doctor-school/ds-platform/commit/027b52d85873c669fdaec1c04ccc3b374ad4ddd6), [`dd1392f`](https://github.com/doctor-school/ds-platform/commit/dd1392f5d6f5cd0dc36ec520e9f1f953e6244644), [`9843583`](https://github.com/doctor-school/ds-platform/commit/98435837f4af21a6a4bd8432e85fef8e2284fc00), [`b786f15`](https://github.com/doctor-school/ds-platform/commit/b786f1510cb9b47fb8c03593d0ce49b60da953b4), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`a130564`](https://github.com/doctor-school/ds-platform/commit/a1305649303530f120c97ab77f0589bce0b8ecad), [`4fcce7a`](https://github.com/doctor-school/ds-platform/commit/4fcce7aeae9a00b0ec02acd4e9d75b4857e9db8a), [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055), [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055), [`0387fbe`](https://github.com/doctor-school/ds-platform/commit/0387fbeb2e073e0eed2399531e046462ce0f6629), [`0165568`](https://github.com/doctor-school/ds-platform/commit/01655687edcec8436f0bfe39907d9f592da49c7a), [`d47dab4`](https://github.com/doctor-school/ds-platform/commit/d47dab4959aa16ccdb711e577707f24f933c7fe9), [`e029ee1`](https://github.com/doctor-school/ds-platform/commit/e029ee1295f9d27be72f4c4982d037b80e9f7e16), [`4b40464`](https://github.com/doctor-school/ds-platform/commit/4b40464653dd5dcfec7ebc08be252670cd651c8f), [`218bd42`](https://github.com/doctor-school/ds-platform/commit/218bd4271f37f675da6ff165dd96b81bbf6d9a40), [`a626964`](https://github.com/doctor-school/ds-platform/commit/a6269644e75601b6ec519d93fff60a3eb787216c), [`e4a9c7e`](https://github.com/doctor-school/ds-platform/commit/e4a9c7e2d048fa1d727285fb35edf0216545aafa), [`582571d`](https://github.com/doctor-school/ds-platform/commit/582571de2440d10bb4ec4a2d7bb65326e46daea9), [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d), [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d), [`cc92f0e`](https://github.com/doctor-school/ds-platform/commit/cc92f0ea2b9f0f10672a00a232413a33a2f027cf), [`0b5f860`](https://github.com/doctor-school/ds-platform/commit/0b5f8600b5a42537d70c54e938902b7092a81f29), [`c926824`](https://github.com/doctor-school/ds-platform/commit/c926824c5c7de6847ba23b47d9ce2f0ec70852ef), [`7ecb3ee`](https://github.com/doctor-school/ds-platform/commit/7ecb3ee8017672a1b4a8cdcc6f264c88a5896e9f), [`f056564`](https://github.com/doctor-school/ds-platform/commit/f0565641447e7d51af8818b167d616e874420df6), [`423ea8e`](https://github.com/doctor-school/ds-platform/commit/423ea8ed3459fa6c8f1e2f47ba5b7f6850a2f4e2), [`18010a5`](https://github.com/doctor-school/ds-platform/commit/18010a5c55d7463f7bc71918f6bc4438d1cc7967), [`88ef265`](https://github.com/doctor-school/ds-platform/commit/88ef26538a9091604744bd4f7006a7ffe92616bc), [`1414aa6`](https://github.com/doctor-school/ds-platform/commit/1414aa60bc31765a8ef3900653b65e8a3b2e4efb), [`a131d18`](https://github.com/doctor-school/ds-platform/commit/a131d18bd386f04e261cf7ae65f748578ce1ffe1), [`07c580f`](https://github.com/doctor-school/ds-platform/commit/07c580ffb677467a9e9cc3954a13524f55ff0c81), [`1ecd8d7`](https://github.com/doctor-school/ds-platform/commit/1ecd8d742da488cb36a8ee9ae6375ec2b961bc81), [`611a7ad`](https://github.com/doctor-school/ds-platform/commit/611a7ad8d82896b4cec5595f9902e15248186251), [`26fc9e7`](https://github.com/doctor-school/ds-platform/commit/26fc9e7c312b3f5a2793fdf4c87f0d465acea284), [`807ef52`](https://github.com/doctor-school/ds-platform/commit/807ef5262ccca61160eb97770819f3491f5a098e), [`a87b36f`](https://github.com/doctor-school/ds-platform/commit/a87b36f47dede4e9c7ebb2509d4a8a11a2e0c695), [`b5a8ead`](https://github.com/doctor-school/ds-platform/commit/b5a8eadc11e92de4c6ee048527173f8d8fb51d73), [`5989849`](https://github.com/doctor-school/ds-platform/commit/59898495b4092111a9f2b19f66b506fde7e154ce), [`fa9238d`](https://github.com/doctor-school/ds-platform/commit/fa9238df95f2a1917f49a3f88645c44a765374e2), [`6ee14be`](https://github.com/doctor-school/ds-platform/commit/6ee14be5fbb3dc90fed3535326d04b87b51b8487), [`91ddb8a`](https://github.com/doctor-school/ds-platform/commit/91ddb8a3af9123e7e2c4ed30465f62920f2a6013), [`35c640c`](https://github.com/doctor-school/ds-platform/commit/35c640c64547c9963608fa361514a5e15c1c1f35), [`eaf07a6`](https://github.com/doctor-school/ds-platform/commit/eaf07a6fbb742a2bcf3a446da59a1ccab8d96942), [`3c6335f`](https://github.com/doctor-school/ds-platform/commit/3c6335f0830d8ca0762028005697f765dd07fe06), [`45f2108`](https://github.com/doctor-school/ds-platform/commit/45f21089d9e5362dabc0f8543ce3cfa7ad7b2621), [`80329fe`](https://github.com/doctor-school/ds-platform/commit/80329fe41681498c9833477200ed5719f0cca06b), [`ba703cf`](https://github.com/doctor-school/ds-platform/commit/ba703cfbd495ad3b732f43a68ca87fc796ad64f4), [`2d53b9c`](https://github.com/doctor-school/ds-platform/commit/2d53b9ce24edcfdd5232b687f9a378bab8678fde), [`d40c57e`](https://github.com/doctor-school/ds-platform/commit/d40c57e7f298438b9faf80dcf67115e8d83abc2d), [`9525710`](https://github.com/doctor-school/ds-platform/commit/95257108d5d6824dd51880f44e310f2144620db8), [`3c48092`](https://github.com/doctor-school/ds-platform/commit/3c48092b9728e1bc5e1ef18c27d1f76c1ee50a4f), [`95a69d9`](https://github.com/doctor-school/ds-platform/commit/95a69d9992029d0b1fbae6e41888d733d11372c0), [`ca9a3e4`](https://github.com/doctor-school/ds-platform/commit/ca9a3e4a643428296f1e9dc5396f53e29881722f), [`ca9a3e4`](https://github.com/doctor-school/ds-platform/commit/ca9a3e4a643428296f1e9dc5396f53e29881722f), [`5ef3dfe`](https://github.com/doctor-school/ds-platform/commit/5ef3dfe8f25ced62cf58270cc93f3a52341fc523), [`1d24fe5`](https://github.com/doctor-school/ds-platform/commit/1d24fe59329d5dcf968229901e64b577dbf0ca0c), [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0), [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0), [`1e9079e`](https://github.com/doctor-school/ds-platform/commit/1e9079e249f094046a38edadc50ae9b8ec709d6e), [`5064784`](https://github.com/doctor-school/ds-platform/commit/506478497fa1b6879a8f26eb60c01db32d145113), [`7f0019a`](https://github.com/doctor-school/ds-platform/commit/7f0019a99e5aa438e65e8b2bbcd6eee4d144d9b6), [`8ae9c15`](https://github.com/doctor-school/ds-platform/commit/8ae9c15f908d94e49a857121c70a4e9390f1ca14), [`247b352`](https://github.com/doctor-school/ds-platform/commit/247b3524c9addd7e7ebf83a19ac8615a79b3e306), [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0), [`c754a6d`](https://github.com/doctor-school/ds-platform/commit/c754a6d5a11e8d72ef26d7cc756cc26cafda3977), [`ed94b36`](https://github.com/doctor-school/ds-platform/commit/ed94b36260d4ef98d16a9d8f0f1e1bdbd33c8449), [`dbc5624`](https://github.com/doctor-school/ds-platform/commit/dbc5624ef3cacf00d7fb60119f5045248fe22299), [`87e7143`](https://github.com/doctor-school/ds-platform/commit/87e7143dd89b7d6d9942f7008f92c64899dd8431), [`1853c46`](https://github.com/doctor-school/ds-platform/commit/1853c46b619aa78d69e4da96c6d5e1a7a02d517d), [`b7e535c`](https://github.com/doctor-school/ds-platform/commit/b7e535c34ce4bbd750c5167f750c3e88dd7b381d), [`61543e5`](https://github.com/doctor-school/ds-platform/commit/61543e5e9ee265515f5eb49ec136d5fa948422f0), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`096f73f`](https://github.com/doctor-school/ds-platform/commit/096f73ff412db2ac636cd04cb624209e7613da93), [`b1e5396`](https://github.com/doctor-school/ds-platform/commit/b1e5396f7a3516895a1e1dcd10a7fd62090d9f61), [`a4c37d2`](https://github.com/doctor-school/ds-platform/commit/a4c37d24812727cbfad64cd969446b0ee234848a), [`e26551d`](https://github.com/doctor-school/ds-platform/commit/e26551d777b683079f7dbed7f68e9ab8475a4508), [`7bb7040`](https://github.com/doctor-school/ds-platform/commit/7bb7040046f9ee2f2f4f0b3c007918bc9d2cba84), [`3ae7607`](https://github.com/doctor-school/ds-platform/commit/3ae7607a52c1143dcd1fae78b854ce627cf94b6b), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`1d53550`](https://github.com/doctor-school/ds-platform/commit/1d535508dc5f0bcb0b82964b12ecc1f74d58b52a), [`62d2b68`](https://github.com/doctor-school/ds-platform/commit/62d2b6868967ac0c4494173da3481e3524c219a8), [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0), [`b2aff14`](https://github.com/doctor-school/ds-platform/commit/b2aff149c351d8fb23b197d4816f1cb33289385d), [`5734653`](https://github.com/doctor-school/ds-platform/commit/57346537ff53a3e42223da952d86f50f30eb592e), [`026327e`](https://github.com/doctor-school/ds-platform/commit/026327eb09f34c722b68a6a50e0e2b4a3018003c), [`e33baab`](https://github.com/doctor-school/ds-platform/commit/e33baab31e3f594a62470977270848e733a20fcc), [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd), [`b0d5750`](https://github.com/doctor-school/ds-platform/commit/b0d57504a82e638ebc4475fee62943e90bd85d40), [`37982db`](https://github.com/doctor-school/ds-platform/commit/37982dbaf703cfe17ce5f42e9035bec2dc1717f5), [`0f0ad57`](https://github.com/doctor-school/ds-platform/commit/0f0ad57d1e3223ab7124ff38b1363be43eb579d2), [`2680028`](https://github.com/doctor-school/ds-platform/commit/26800282aa5c1ec2e30bc099b836f8aab06b9c18), [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd), [`103c74d`](https://github.com/doctor-school/ds-platform/commit/103c74deb7f6e51c0467c520ebfd1813272000bb), [`1cb4407`](https://github.com/doctor-school/ds-platform/commit/1cb4407ad373d69480b4c8ebded47bb82161912a), [`bc6cc00`](https://github.com/doctor-school/ds-platform/commit/bc6cc0013ce4aeee6fe3b4e990030a7718a0703f), [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6), [`f497914`](https://github.com/doctor-school/ds-platform/commit/f4979144b471764dc32748ef614dcd4100dde15e), [`5912916`](https://github.com/doctor-school/ds-platform/commit/5912916deaab5efea847a94fada3f0ea232634b1), [`972ccca`](https://github.com/doctor-school/ds-platform/commit/972ccca5d12e9bbe83f2be7c0c4ca90aa9401e9e), [`070ffbb`](https://github.com/doctor-school/ds-platform/commit/070ffbb2c417d824f902b049e0dfcf7d7dcdb088), [`02891dd`](https://github.com/doctor-school/ds-platform/commit/02891ddabcc0dabe65c912e0a8c038cb90e66d9a), [`82697f8`](https://github.com/doctor-school/ds-platform/commit/82697f8e81fdc31989757c83b93a96547eed06a9), [`1c38da8`](https://github.com/doctor-school/ds-platform/commit/1c38da8e126b799f2a8e439942aff81f533dc611), [`5dc1a61`](https://github.com/doctor-school/ds-platform/commit/5dc1a617adcb66eb5716d498b4223a133e6947db), [`e07356d`](https://github.com/doctor-school/ds-platform/commit/e07356d418754d8886f35ad485465fde731907de), [`10b79df`](https://github.com/doctor-school/ds-platform/commit/10b79df97b15616247eb2999b49359c1d6889cda), [`4053361`](https://github.com/doctor-school/ds-platform/commit/40533617334ba73a7d9e53b3bf6c6af38c56d744)]:
  - @ds/auth-flow@1.0.0
  - @ds/design-system@6.0.0
  - @ds/schemas@7.0.0
  - @ds/events-storefront@1.0.0
  - @ds/event-page@0.2.0
  - @ds/room@1.0.0
  - @ds/room-page@0.2.0
  - @ds/learning@0.1.0
  - @ds/listing@0.2.0
  - @ds/storefront-shell@1.0.0
  - @ds/legal-content@0.2.0
  - @ds/congress-submissions@0.2.0
  - @ds/account@0.1.1

## 0.4.0

### Minor Changes

- [#1946](https://github.com/doctor-school/ds-platform/pull/1946) [`68f69b3`](https://github.com/doctor-school/ds-platform/commit/68f69b3bae1407c506891d046919583becc0ac63) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Bot protection is one implementation for both storefronts (021 EARS-19). The
  SmartCaptcha adapter, the resume-one-action orchestration and the error
  predicates move out of `apps/portal/components/bot-protection/` into
  `@ds/design-system/blocks`, app-agnostic: the site key is a prop, the failure
  copy is the host's, and the predicates read the stable `@ds/schemas` code off
  any error shape instead of a portal-local class. The Academy pages become thin
  projections with no behaviour change.

  The doctor registration door is wired: the submit runs the invisible challenge
  and sends the real `RegisterDoctor` command with the minted token on the
  `x-smartcaptcha-token` header, so the «Защита от ботов подключается» reason is
  gone and the button is live once both access conditions are granted. A
  challenge failure is stated at form level, never on a field. A successful
  submission opens the shared `EmailConfirmCard` confirmation state, whose code
  confirm and captcha-protected resend run against the shipped 003 routes.

- [#1739](https://github.com/doctor-school/ds-platform/pull/1739) [`98d9509`](https://github.com/doctor-school/ds-platform/commit/98d9509a65216edfd8d6c99a9074b82d011e4cd9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-3 — the day-grouped, specialty-targeted doctor events feed.

  Additive across the chain and breaking nowhere. `@ds/schemas` gains the
  `doctor-events-feed` contract plus the ONE query codec both hosts decode with;
  `@ds/api` serves `GET /v1/storefront/doctor/events` and `@ds/api-client`
  regenerates against it; `@ds/design-system`'s `EventList` widens with the
  optional `tenseControl` / `paginationMode: "none"` / `footer` props a host
  reading a single tense over a bounded horizon needs (every existing caller
  keeps its current behaviour); `@ds/doctor` gains the `/events` route.

- [#1964](https://github.com/doctor-school/ds-platform/pull/1964) [`c120660`](https://github.com/doctor-school/ds-platform/commit/c1206608e95b365e77ff47563926452287243f32) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Doctor storefront `/account`: the shell's signed-in «Личный кабинет» action now
  resolves to a real route instead of a 404. The account-profile composition (003
  EARS-27/28) is lifted out of the Academy page into the shared
  `@ds/design-system/blocks` `<AccountProfileCard>`, and both storefronts mount that
  one block — the Academy keeps its `next-intl` copy and routes, the doctor host
  passes RU literals, its own `/v1` transport and a storefront landing on sign-out.
  A `null` href hides its row, so no host renders a link it cannot serve. The
  showcase catalogues the new block; the Academy surface itself is unchanged.

- [#1939](https://github.com/doctor-school/ds-platform/pull/1939) [`ddb66b7`](https://github.com/doctor-school/ds-platform/commit/ddb66b7b842650eee4fe3e3ed7b9973cabdc9fe1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Doctor storefront `/login`: the shell's guest «Войти» action now resolves to a real
  route instead of a 404. The route projects the shared `@ds/design-system/blocks`
  `<LoginCard>` inside the doctor `(auth)` chromeless frame — password and one-time-code
  sign-in, RU copy, the validated `returnTo` carried onward into `/register`, and a
  server-decided post-login landing.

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

- [#1909](https://github.com/doctor-school/ds-platform/pull/1909) [`2cb756f`](https://github.com/doctor-school/ds-platform/commit/2cb756f48e7ebd1f1ed1fe3d226e93dcc7363111) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-3 — direct arrival on the doctor registration door: no return context is rendered when the doctor came on their own, and the LD-4 landing (019 events feed when a specialty is remembered, storefront home otherwise, never the account page) is resolved on the server and published on the form.

- [#1982](https://github.com/doctor-school/ds-platform/pull/1982) [`0e0f1cf`](https://github.com/doctor-school/ds-platform/commit/0e0f1cf895748b9185ab44e5055044ba36a37a57) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-11 — the doctor registration fields declare their rules once. `@ds/schemas` gains `DOCTOR_REGISTER_FIELD_SPECS` (a `FieldSpec` per `email` / `password` / `promoCode` / `code`, each carrying its rule, mask, hint and error slot) plus the `PROMO_CODE_MAX_LENGTH`, `VERIFY_CODE_LENGTH` and `VERIFY_CODE_PATTERN` constants. `apps/doctor` derives its react-hook-form rules, its RU messages and its confirmation-code resolver from that single source, so no bound is a literal in the registration screen any more. The confirmation code is typed for the real code: alphanumeric, fixed length, accepted case-insensitively on the client because the 003 engine normalizes server-side.

- [#1990](https://github.com/doctor-school/ds-platform/pull/1990) [`b6f0fcd`](https://github.com/doctor-school/ds-platform/commit/b6f0fcde0872ac1c9517498cfb101cac3c42fd09) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-10 — a confirmed doctor lands on the return target they came from, with the personal cabinet as the secondary action.

  New shared block `RegistrationSuccessCard` (`@ds/design-system/blocks`, composed only from `AuthCard` / `Button` / `Alert`): the post-confirmation success screen with a promise/fact points line, an optional profile-motivation line, an optional degraded-landing reason row (`role="status"`) and a ranked primary/secondary action pair.

  `apps/doctor` submits the emailed code to the single storefront command `POST /v1/storefront/doctor/confirm` (which verifies the code and decides the landing in one round trip) instead of the generic `/v1/auth/verify`, and replaces the confirm card with that block. The primary action is the server's `primaryAction.href` when the carried return target is still live or was degraded to the nearest honest destination (`ended` / `full` / `unpublished` / `missing`, each stated in RU above the actions); with nothing carried it is the LD-4 landing the register page computed from the specialty read. `/account` is always secondary, never the default. While the API returns `credited: null` the points line reads as the pending promise it is — no amount, no ledger link — and the profile-motivation line is absent until `profileCompletion` carries a string.

- [#1832](https://github.com/doctor-school/ds-platform/pull/1832) [`439e749`](https://github.com/doctor-school/ds-platform/commit/439e74902873f9c3bb0900e73ad393f7c192be1e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-1: one shared event page on both storefronts (doctor `/events/[slug]`, academy `/webinars/[slug]`)

- [#2009](https://github.com/doctor-school/ds-platform/pull/2009) [`90a8ffb`](https://github.com/doctor-school/ds-platform/commit/90a8ffbdba93a71b13eaa381321220b1851fcbd7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 028 EARS-1,3,4,5,6 ([#1967](https://github.com/doctor-school/ds-platform/issues/1967)) — the doctor storefront gains «Документы и контакты»:
  `/documents` (the published-documents list, support contacts and the operator's
  requisites) and `/documents/:slug` (one document inside the storefront shell,
  rendered by the shared `@ds/design-system` legal-document block). The footer
  links now point at real routes instead of forward-referencing anchors.

  Also fixes the packaging of `@ds/legal-content`: its published texts are read at
  runtime with `fs`, so Next's module tracer left them out of the standalone output
  the production image ships — the list would have been empty and every document
  URL a 404 in production. `outputFileTracingIncludes` now carries them.

- [#1761](https://github.com/doctor-school/ds-platform/pull/1761) [`e254c92`](https://github.com/doctor-school/ds-platform/commit/e254c925b93e451edc4a05c3083f58c3b56151c5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-4 — the month calendar now stands beside the day feed on `/events` at the desktop breakpoint, acting as navigation over the same targeted read: «сегодня» and live days are marked, and selecting a day writes it into the URL and moves the feed body without reloading the shell.

- [#1737](https://github.com/doctor-school/ds-platform/pull/1737) [`222667b`](https://github.com/doctor-school/ds-platform/commit/222667baccba9cfcf0b7671a582f68127db4c99c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-2 — the registration surface shows the doctor what they will return to.

  A doctor who arrives from a content gate (`/register?from=<event>`) now sees that эфир in the left half of the auth split, rendered through the one shared `WebinarCard` unit, and as the background plate above the form on a phone. The card carries no control that navigates back out of the form: `WebinarCard` gains a `navigable` prop whose `false` reading renders the card as a pure context plate — plain title, no CTA, no link or button anywhere in its subtree. With no resolvable return context nothing is rendered in its place.

### Patch Changes

- [#2010](https://github.com/doctor-school/ds-platform/pull/2010) [`4e48d2a`](https://github.com/doctor-school/ds-platform/commit/4e48d2a98cb2c288db9c589bc6fc96da43f00401) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-15 — the doctor storefront signs the doctor in after email confirmation.

  The in-flight held-password slot moves out of `apps/portal/lib/` into
  `@ds/design-system/blocks` (`pending-registration.ts`), so both storefronts run
  ONE post-confirmation sign-in mechanism (003 EARS-39). The doctor host holds the
  password after `registerDoctor` succeeds and replays the real 003 EARS-5 login
  after `confirmDoctorEmail` succeeds. The Academy's rule is copied whole, not
  half: the success state exists ONLY for a doctor who is signed in, and a
  confirmation with no held credential or a replay the login refuses routes to
  `/login?returnTo=…` carrying the return context instead. The Academy behaviour
  is unchanged and only its import path moved.

- [#2034](https://github.com/doctor-school/ds-platform/pull/2034) [`09bd1d8`](https://github.com/doctor-school/ds-platform/commit/09bd1d88842c7faf45db3fc5aae189fd05144c2c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 005 EARS-1/2/3/4 on doctor.school — one-tap эфир registration, as ONE shared
  control on both storefronts.

  The Academy one-tap registration and its completion-on-return rule move out of
  `apps/portal/{app/webinars/[slug],lib}` into the new `@ds/events-storefront`
  package (tech spec `2026-09-07-one-code-two-storefronts-plan-en.md` §4 Stage 0):
  the `RegisterOneTap` control (`./ui`), the browser transport (`./client`), the
  session-bound registration read and the server action (`./server`), and the
  `completeReturnTarget` decision rule (`.`). Each host supplies only its own
  projection — which return shapes are its own, where nothing lands, its own copy
  and its own event path.

  The doctor storefront now reads the per-viewer registration state on
  `/events/<slug>` and renders that control for a signed-in doctor who is not yet
  registered, so the card flips to «Вы записаны» in place. Both of its auth doors
  complete a carried эфир intent once the session exists: `/login` after sign-in,
  and `/register` after the held-password replay that follows email confirmation
  (003 EARS-39). A guest still goes through `/register?returnTo=…` and arrives
  registered. Academy behaviour is unchanged — only the code moved.

- [#2032](https://github.com/doctor-school/ds-platform/pull/2032) [`0dce9d6`](https://github.com/doctor-school/ds-platform/commit/0dce9d6357e208fe88ea029f072d9d605976c562) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-2 / EARS-14 — the storefront home hero heading fits the phone viewport.

  Below the `layout` breakpoint the headline «Doctor.School — бесплатное
  образование для врачей» renders at the `text-3xl` token instead of `text-4xl`:
  the brand token has no break opportunity inside it and at 3.5rem it overran the
  358px content box of a 390px phone by 19px, which propagated to `html` and made
  the whole home page scroll sideways. The desktop `layout:text-6xl` render is
  unchanged.

- [#1914](https://github.com/doctor-school/ds-platform/pull/1914) [`7aba7ae`](https://github.com/doctor-school/ds-platform/commit/7aba7aef5843d34245b07b7fd52b021ff297eaa8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Shared `AuthShell` block: the canvas auth frame (brand panel over `AuthLayout`) is one canonical implementation both storefronts project

  `apps/portal` and `apps/doctor` each carried their own copy of the same three-zone brand panel, and the two had drifted apart on headline scale and on the panel mark's alignment. The frame now lives once in `@ds/design-system/blocks` as `<AuthShell>`, built from the canvas (`design-source/auth.dc.html`): the mark pinned top-left, the value prop centred in the remaining space, the panel's footer line, and the 021 return-context swap that also widens the split. Both apps keep a thin projection holding only what the package refuses to hold — brand assets, localized copy, and app policy (the portal's authenticated-redirect guard and its SmartCaptcha disclosure). Academy's auth panel converges onto the canvas typography and mark alignment; behaviour is unchanged on both sides.

- [#1962](https://github.com/doctor-school/ds-platform/pull/1962) [`543fe6b`](https://github.com/doctor-school/ds-platform/commit/543fe6bf170ddddcbba10898449bd45a0154c110) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor sign-in door now speaks for itself: the return-context panel promises the return happens on sign-in (not after an email confirmation, which is the registration door's step), the wordmark follows the chosen theme instead of vanishing into the dark page, and a doctor who already holds a session is sent to their landing instead of being shown a password box.

- [#1942](https://github.com/doctor-school/ds-platform/pull/1942) [`f93d81c`](https://github.com/doctor-school/ds-platform/commit/f93d81c444ebf021f0562c18e8b76b3dc4354bd2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-6 — the «Идёт сейчас» block above the doctor events feed, server-resolved and self-clearing

  A running эфир no longer hides below the feed horizon: `GET /v1/storefront/doctor/events/live` answers the one targeted live event (earliest `startsAt` when several run at once) or `null`, and the doctor storefront renders the strip above the feed. Liveness and entry policy stay where they already live — 006's lifecycle state through `RoomService`, registration through `ParticipationService` — so a registered doctor's action opens the room and everyone else's opens the event page; the client never derives liveness from a start time. The strip itself is a shared block, `@ds/design-system/blocks` `LiveEventStrip`, built from the canvas, and it clears itself on a bounded 30-second refresh (`DOCTOR_EVENTS_LIVE_REFRESH_SECONDS`) rather than on a reload, while a failed poll keeps the last known strip.

- [#1991](https://github.com/doctor-school/ds-platform/pull/1991) [`496ab85`](https://github.com/doctor-school/ds-platform/commit/496ab85bb1d7cad97dc79627dbe98cdcffb031e4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 — the doctor host owns password recovery. `/reset` is a host route that
  projects the shared `PasswordRecoveryCard` (request → code → new password →
  auto-login → `/account`), so «Забыли пароль» on `/login` and «Сменить пароль»
  on `/account` no longer send the doctor to the Academy: both links stay on the
  storefront.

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

- [#2026](https://github.com/doctor-school/ds-platform/pull/2026) [`5282b16`](https://github.com/doctor-school/ds-platform/commit/5282b16d8862d60945f995f1dc6ea5779c66b7d5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - documents contacts: ВКонтакте and RuTube channel chips on both hosts

- [#1983](https://github.com/doctor-school/ds-platform/pull/1983) [`6ac683b`](https://github.com/doctor-school/ds-platform/commit/6ac683b8bf94663a55cb6dbab542aa851220bba5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `<RegisterCard>` — the ONE canonical registration composition both storefronts mount (021 EARS-5/12, 003 EARS-16/17). The block owns the structure the Academy `/register` and the doctor storefront door must not drift apart on: the two consent tiers told apart by their rendering (F-021-1 «вариант Б» — access conditions framed above the submit, the optional marketing opt-in outside that frame below it), the stated reason beside a disabled submit, and the challenge and command statements held apart at form level. Copy, the consent read model, validation messages and transport stay host-side.

  Both registration screens are now thin projections over that block instead of screen-local compositions. The Academy `/register` render is unchanged — its consent statement keeps its shipped position under the credentials (`belowFieldsSlot`), its submit group keeps the challenge → statement → button order (`submitBlock="error-first"`) and its row rhythm (`spacing="sm"`). One deliberate render delta on the doctor side: the two form-level statements move from screen-local styling to the canonical `<FormError>` (`role="alert"` and both testids kept).

  The block also carries the 003 EARS-38 show-password labels down to `<PasswordField>` (`copy.passwordRevealLabels`), so the reveal control [#1663](https://github.com/doctor-school/ds-platform/issues/1663) shipped reaches both doors through the shared field rather than a per-host copy.

- [#1938](https://github.com/doctor-school/ds-platform/pull/1938) [`21eaccf`](https://github.com/doctor-school/ds-platform/commit/21eaccf91069eb31d1c5904dda3b76441d3408d9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 006 EARS-7 — an already-open room degrades to an ended state instead of keeping
  a dead live stream on screen. `RoomApiError` now carries the lifecycle `state`
  parsed from a refusal body; the presence heartbeat promotes a `409` refusal
  whose state is present and not `live` to a one-way `onRoomClosed` latch and
  stops beating. The room shell lifts that phase, so the player slot is replaced
  by the «Эфир завершён» end card (no iframe, no live badge, no restart button),
  the header pill goes neutral without a duration, and the chat composer is
  replaced by a truthful status strip while the message ledger stays readable.
  Both hosts map the four new RU copy keys.

- [#1850](https://github.com/doctor-school/ds-platform/pull/1850) [`dad13c3`](https://github.com/doctor-school/ds-platform/commit/dad13c3628625ef2ac5b67bcb4cc144b299ebb71) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-2 slice 1 — the registration-free decision set. The public event read
  now carries `links: AroundEvent` (school / speaker pages / community), resolved
  per host by one shared resolver from a route table each storefront owns; a
  destination that does not exist has no key at all, so the page renders plain
  text rather than a dead link. The «Программа» section now always renders — the
  PDF download when one is attached, and otherwise an honest lifecycle-specific
  statement instead of an omitted block. «О чём событие», «Программа» and the hero
  kicker move out of the two host routes into shared `@ds/design-system` blocks.

- [#1954](https://github.com/doctor-school/ds-platform/pull/1954) [`b8043c9`](https://github.com/doctor-school/ds-platform/commit/b8043c9166c0541ced22b6d6686f49e27e64794a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 [#1945](https://github.com/doctor-school/ds-platform/issues/1945) — a validated `/webinars/<slug>` return target now lands on the doctor storefront's own `/events/<slug>` route after sign-in or registration, instead of the academy path this host does not serve (which answered 404).

- [#1758](https://github.com/doctor-school/ds-platform/pull/1758) [`68ba282`](https://github.com/doctor-school/ds-platform/commit/68ba2821bfede1afd2d10cef8e62974450e2c889) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-8 ([#1523](https://github.com/doctor-school/ds-platform/issues/1523)): extract the portable event-listing query codec to `packages/schemas/src/events/event-listing-query.schema.ts`. The wire grammar (repeatable-parameter and boolean spelling, drop-unknown, deterministic key order) and the encode/decode round-trip now live in one shared unit; `doctor-events-feed.schema.ts` mounts it with the doctor vocabulary and defaults, and `apps/doctor/lib/events-feed.ts` keeps only the one-line `URLSearchParams` host adapter. `showMoreHref` now widens the horizon THROUGH the codec, so the «показать ещё» link is emitted in field-table order even when the incoming URL carried no `from`/`to` (it previously appended the horizon keys last). No rendered pixel changes — the same URLs decode and re-encode identically.
- Updated dependencies [[`4e48d2a`](https://github.com/doctor-school/ds-platform/commit/4e48d2a98cb2c288db9c589bc6fc96da43f00401), [`09bd1d8`](https://github.com/doctor-school/ds-platform/commit/09bd1d88842c7faf45db3fc5aae189fd05144c2c), [`bd198c3`](https://github.com/doctor-school/ds-platform/commit/bd198c33d326750623b73ecea4e9cd6239abab32), [`7aba7ae`](https://github.com/doctor-school/ds-platform/commit/7aba7aef5843d34245b07b7fd52b021ff297eaa8), [`68f69b3`](https://github.com/doctor-school/ds-platform/commit/68f69b3bae1407c506891d046919583becc0ac63), [`034671c`](https://github.com/doctor-school/ds-platform/commit/034671c37e60bfd8193e9b8fb1288ed2b7afdf2d), [`98d9509`](https://github.com/doctor-school/ds-platform/commit/98d9509a65216edfd8d6c99a9074b82d011e4cd9), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`c120660`](https://github.com/doctor-school/ds-platform/commit/c1206608e95b365e77ff47563926452287243f32), [`f93d81c`](https://github.com/doctor-school/ds-platform/commit/f93d81c444ebf021f0562c18e8b76b3dc4354bd2), [`e926d75`](https://github.com/doctor-school/ds-platform/commit/e926d75c9c71037687fc25de37e41539a3ba3d6d), [`06209df`](https://github.com/doctor-school/ds-platform/commit/06209df8a40e21749ebfac76cc118e65934e2c84), [`6484a11`](https://github.com/doctor-school/ds-platform/commit/6484a11ff00db3e4ced30227c64ed5b251bf5c4d), [`654f3ba`](https://github.com/doctor-school/ds-platform/commit/654f3baaf2dd8772de1820e2199baa982d539102), [`a846acd`](https://github.com/doctor-school/ds-platform/commit/a846acd36863bcd6b6ad0c6aad5ba477e6f6c839), [`8c54c06`](https://github.com/doctor-school/ds-platform/commit/8c54c06f7f4ce452eb2665d4680d1ce80fe87ad1), [`f3ad99f`](https://github.com/doctor-school/ds-platform/commit/f3ad99fdf399cf7cfec87292ca2d0ed22fb34cfc), [`ec001b1`](https://github.com/doctor-school/ds-platform/commit/ec001b1c6cce81169ef056c3c09dffec5df3460b), [`04fa58f`](https://github.com/doctor-school/ds-platform/commit/04fa58f9dcbbc0131e30bdb3cd0bb52413c05d9d), [`d565d04`](https://github.com/doctor-school/ds-platform/commit/d565d049c4597b7ab2e30d34ec673f110abcfaf7), [`a846acd`](https://github.com/doctor-school/ds-platform/commit/a846acd36863bcd6b6ad0c6aad5ba477e6f6c839), [`bc18826`](https://github.com/doctor-school/ds-platform/commit/bc188260cc26a6781c4fe1ff9f3bb4f7ae73a727), [`d32a070`](https://github.com/doctor-school/ds-platform/commit/d32a07089ea8b9c36f8cb085cc610d238042a70e), [`e6f4eba`](https://github.com/doctor-school/ds-platform/commit/e6f4eba29b04faac067a62ad4ce9b7fcdb09cb32), [`9ea994f`](https://github.com/doctor-school/ds-platform/commit/9ea994fb52a731be7a183181f8753367386de3bf), [`57ef112`](https://github.com/doctor-school/ds-platform/commit/57ef11212e6cab3c3dde3029775688ff9cc74ed4), [`d04e10a`](https://github.com/doctor-school/ds-platform/commit/d04e10a0c24dce99c573cc33862e8ef8bc64e823), [`0e0f1cf`](https://github.com/doctor-school/ds-platform/commit/0e0f1cf895748b9185ab44e5055044ba36a37a57), [`bf0c6d8`](https://github.com/doctor-school/ds-platform/commit/bf0c6d8b2afebfe00ebe879da0aada0a1c631c3f), [`8f5ea39`](https://github.com/doctor-school/ds-platform/commit/8f5ea39ead9446fef812425d5f4e3ae9bd723495), [`71f382c`](https://github.com/doctor-school/ds-platform/commit/71f382ce9b17e97ad947da94773143c378f9179e), [`29aca1e`](https://github.com/doctor-school/ds-platform/commit/29aca1efe2e468cd5ab02ea87176e5e64ea2c3c6), [`6ac683b`](https://github.com/doctor-school/ds-platform/commit/6ac683b8bf94663a55cb6dbab542aa851220bba5), [`0e0f1cf`](https://github.com/doctor-school/ds-platform/commit/0e0f1cf895748b9185ab44e5055044ba36a37a57), [`b6f0fcd`](https://github.com/doctor-school/ds-platform/commit/b6f0fcde0872ac1c9517498cfb101cac3c42fd09), [`21eaccf`](https://github.com/doctor-school/ds-platform/commit/21eaccf91069eb31d1c5904dda3b76441d3408d9), [`f9d3e5b`](https://github.com/doctor-school/ds-platform/commit/f9d3e5b6eec35814298f2a843b209b60f4fb4177), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`439e749`](https://github.com/doctor-school/ds-platform/commit/439e74902873f9c3bb0900e73ad393f7c192be1e), [`5a8e03f`](https://github.com/doctor-school/ds-platform/commit/5a8e03f0746ffcc3b8fb7260d906785f4b7b9a0e), [`cdd7b52`](https://github.com/doctor-school/ds-platform/commit/cdd7b52c9c64d27c976c08f4060b64f0c54830bd), [`dad13c3`](https://github.com/doctor-school/ds-platform/commit/dad13c3628625ef2ac5b67bcb4cc144b299ebb71), [`dfe3a50`](https://github.com/doctor-school/ds-platform/commit/dfe3a5098073a4d57d4656d21dd8e5b801748970), [`836cad8`](https://github.com/doctor-school/ds-platform/commit/836cad87fd5691ddfbcea3614cf1c3df4ca6b321), [`df90729`](https://github.com/doctor-school/ds-platform/commit/df9072929a7084b3b259d727f7081e45c68cdb30), [`c734f7b`](https://github.com/doctor-school/ds-platform/commit/c734f7b8df04c6514550da38894ffd681f702f86), [`222667b`](https://github.com/doctor-school/ds-platform/commit/222667baccba9cfcf0b7671a582f68127db4c99c), [`68ba282`](https://github.com/doctor-school/ds-platform/commit/68ba2821bfede1afd2d10cef8e62974450e2c889)]:
  - @ds/design-system@5.4.0
  - @ds/events-storefront@0.1.0
  - @ds/room@0.1.0
  - @ds/schemas@6.0.0
  - @ds/legal-content@0.1.0

## 0.3.1

### Patch Changes

- [#1682](https://github.com/doctor-school/ds-platform/pull/1682) [`c64dafe`](https://github.com/doctor-school/ds-platform/commit/c64dafe79269c5ad97146cb798e7b537423025ad) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `/register` renders as a chromeless auth frame: no storefront header, navigation or footer, wordmark above the form column and the card centred on the vertical axis, per the `auth` canvas `#d-register` composition. The route moves into an `(auth)` route group and composes a doctor-local `AuthShell` over the design-system `AuthLayout` block.
- Updated dependencies [[`f8cb3f9`](https://github.com/doctor-school/ds-platform/commit/f8cb3f93c6c2512433a5840afcbdbbb0ef28a712), [`ea28861`](https://github.com/doctor-school/ds-platform/commit/ea2886168662925eb58ad522633e4a9f2bca40da), [`77d8a33`](https://github.com/doctor-school/ds-platform/commit/77d8a3369f6e5fb0cd4d8e6d2df692367d76c793), [`e987b7c`](https://github.com/doctor-school/ds-platform/commit/e987b7cb853b614bef9f901b9dba7adfd3db233b)]:
  - @ds/schemas@5.0.0
  - @ds/design-system@5.3.0

## 0.3.0

### Minor Changes

- [#1577](https://github.com/doctor-school/ds-platform/pull/1577) [`2d76e79`](https://github.com/doctor-school/ds-platform/commit/2d76e794ab7ef5d6ea937f2755d9819ef833042e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-6 / EARS-7 — the doctor storefront now REMEMBERS the specialty a doctor
  picks, and the home page opens targeted on every visit after the first.

  Activating an entry is the whole command: there is no confirm, no draft and no
  save control to reach afterwards, from the pointer or from the keyboard. The
  catalog collapses to the row the canvas draws — the official name verbatim,
  «Другое» included, a «сменить» control, and the line explaining that content is
  picked by the chosen specialty and its adjacent fields. The row is drawn from
  what the write RETURNED, never from the chip that was clicked, so the page can
  only ever name a specialty the platform actually recorded.

  A refusal claims nothing: the catalog stays open and fully usable, says in plain
  Russian that the choice was not remembered, and the doctor simply chooses again.
  «сменить» restores the FULL variant-Б catalog — the search field over the whole
  book, the frequent set and the route to «Другое» — and re-choosing re-targets and
  is remembered in turn.

  The remembered choice is resolved on the server, so a return visit's first byte
  of HTML is already the collapsed row rather than the catalog folding itself away
  a moment after it painted. When that read cannot be answered the section holds
  its loading render and re-issues the read from the browser instead of re-asking a
  question the doctor has already answered. Nothing here gates the page: no modal,
  no backdrop, no scroll lock, and the rest of the home page stays whole.

### Patch Changes

- [#1664](https://github.com/doctor-school/ds-platform/pull/1664) [`521a541`](https://github.com/doctor-school/ds-platform/commit/521a5416892613f661ebb94fab90df3810ab3484) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-1 — the doctor registration route (`doctor.school/register`) inside the
  017 storefront shell: the `auth` canvas's split composition, exactly three fields
  (рабочая почта, пароль, необязательный промокод) and no document requested at the
  door (REQ-22). Additive route on a private app whose host cut-over has not
  happened, and no existing export or behaviour changes — patch.
- Updated dependencies [[`de51447`](https://github.com/doctor-school/ds-platform/commit/de5144764860d6e3c009330d7ea4d667316be367), [`3833f11`](https://github.com/doctor-school/ds-platform/commit/3833f1177f9fc93d47cdc75469582069a0eb9a4b), [`1ec641e`](https://github.com/doctor-school/ds-platform/commit/1ec641e59b849a2e728c4bdbfdf7486a31fd6825), [`3a13d7c`](https://github.com/doctor-school/ds-platform/commit/3a13d7cca9ec57062a8c102ef811471a7eb86651), [`89e24a2`](https://github.com/doctor-school/ds-platform/commit/89e24a2b49f59887977271210b7ea5b333e339ad), [`e1b771f`](https://github.com/doctor-school/ds-platform/commit/e1b771fdeddc55990c67a5f903aba280d7d174b4), [`2d76e79`](https://github.com/doctor-school/ds-platform/commit/2d76e794ab7ef5d6ea937f2755d9819ef833042e), [`16dfd8b`](https://github.com/doctor-school/ds-platform/commit/16dfd8bb0388caff1a91032ee44d6c3ade0528ad), [`2883a90`](https://github.com/doctor-school/ds-platform/commit/2883a90d978fe1aa51edcb409ef9984fabdc585e), [`f9b61ce`](https://github.com/doctor-school/ds-platform/commit/f9b61ce678f906c31abcba507f3eff8e639e2c54), [`ba859b3`](https://github.com/doctor-school/ds-platform/commit/ba859b3d90fe7a9436dd677f92045ccbd79e8dbb), [`9ee8b78`](https://github.com/doctor-school/ds-platform/commit/9ee8b78b7b3c575a5cf8ae425517040baaaf8cae), [`dc0fcf9`](https://github.com/doctor-school/ds-platform/commit/dc0fcf9f5c7ef1569003552b244be654229c9f06), [`b1533e3`](https://github.com/doctor-school/ds-platform/commit/b1533e318780e09c96689bb7de54283bf09c0e69)]:
  - @ds/design-system@5.2.0
  - @ds/schemas@4.0.0

## 0.2.0

### Minor Changes

- [#1572](https://github.com/doctor-school/ds-platform/pull/1572) [`efb730f`](https://github.com/doctor-school/ds-platform/commit/efb730f3fce255c9cbd9eee0de7cfd4ac4791d13) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-2 — the doctor storefront home page gains its hero: the kicker, the
  headline, the sub-line stating that learning is free for the doctor, and the
  evolutionary goal rendered verbatim with no gloss and no readiness marker. Copy
  is transcribed from the vendored canvas, not written for the page.

  Beneath it the four scale counters — doctors, specialties, lessons and events per
  year — render from ONE computed read (`GET /v1/public/statistics`, LD-3), with
  all four states of the design's `dataState` matrix real: counters, a skeleton
  while the read is in flight, a counter whose source is unavailable OMITTED with
  its neighbours still rendering, and — when the read fails — the counters gone
  with the hero copy untouched. No zero ever stands in for a missing figure.

  The page states nothing about who finances a doctor's learning, and carries no
  price, cart, subscription or payment affordance.

- [#1574](https://github.com/doctor-school/ds-platform/pull/1574) [`d2237c2`](https://github.com/doctor-school/ds-platform/commit/d2237c2f75e308574a7e6f1b01f8b3c1fa265a5c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-4 — the doctor storefront home page gains the specialty catalog
  (Stage-A variant Б, built from the vendored canvas): a labelled search field over
  the whole Минздрав book, the frequent specialties beneath it as chips, and
  «Показать весь список — N» where N is the SERVED book total, never a literal.

  All four states of the design's catalog state machine are real: Open with the
  frequent set, Filtered as the doctor types (debounced, server-side, matching
  anywhere in the name and folding case and ё/е), NoMatch stating so in plain
  Russian with the query still editable and «Другое» still reachable, and Expanded
  revealing the remainder of the book including «Другое». A skeleton stands in
  while the reads are in flight, and a failed read says so in Russian with a
  working retry while the rest of the page renders untouched. A failed SEARCH is
  its own state, distinct from a failed book: the field, the typed query and the
  route to the whole list all stay on screen, the retry re-runs the search itself,
  and the frequent specialties are never shown as if they were the matches for
  what the doctor typed.

  No state opens a modal, paints a backdrop or locks scrolling: the page stays
  fully scrollable with no specialty chosen. Choosing and remembering a specialty
  is not part of this slice, and nothing on the page claims a choice was saved.

### Patch Changes

- Updated dependencies [[`efb730f`](https://github.com/doctor-school/ds-platform/commit/efb730f3fce255c9cbd9eee0de7cfd4ac4791d13), [`d2237c2`](https://github.com/doctor-school/ds-platform/commit/d2237c2f75e308574a7e6f1b01f8b3c1fa265a5c)]:
  - @ds/schemas@3.4.0
  - @ds/design-system@5.1.3

## 0.1.1

### Patch Changes

- Updated dependencies [[`f1a6062`](https://github.com/doctor-school/ds-platform/commit/f1a606231c5c3c5ead47465023db479fb4d3b416)]:
  - @ds/schemas@3.3.0
  - @ds/design-system@5.1.2

## 0.1.0

### Minor Changes

- [#1560](https://github.com/doctor-school/ds-platform/pull/1560) [`d862a9b`](https://github.com/doctor-school/ds-platform/commit/d862a9b2f8577a553af29b36cc5f22902cda02d9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-1 / EARS-12 — the doctor storefront gains its single shell layout: a header with the logo, the theme control, the reserved (empty) search slot and exactly one server-resolved action cluster (guest «Войти» + «Регистрация», or the signed-in «Личный кабинет»), plus a footer carrying the «Документы и контакты» links and the one and only crossing into the Academy. The home route now renders inside that shell instead of drawing its own header and footer.

## 0.0.1

### Patch Changes

- Updated dependencies [[`f81468d`](https://github.com/doctor-school/ds-platform/commit/f81468d52165898f8c7b1f0de553917f4d0ed18b), [`2226016`](https://github.com/doctor-school/ds-platform/commit/222601672d17079eb06914a34dd894b6993dc4c3), [`d388a70`](https://github.com/doctor-school/ds-platform/commit/d388a70455b8c04eb9fe69fbb534da2765fe25a5)]:
  - @ds/schemas@3.2.0
  - @ds/design-system@5.1.1
