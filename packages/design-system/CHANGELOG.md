# @ds/design-system

## 6.0.0

### Major Changes

- [#4900](https://github.com/doctor-school/ds-platform/pull/4900) [`9f76b15`](https://github.com/doctor-school/ds-platform/commit/9f76b15097b18af1b86cb8e04ae3c96064049ba8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-2 ([#4803](https://github.com/doctor-school/ds-platform/issues/4803)): in-person, online and hybrid events read apart on every event surface by an icon and a word.

  - `@ds/design-system`: new `EventFormatMark` (`plate` and `row` looks, muted for past and cancelled) and `EventFormatCalendarIcon`. `WebinarCard` takes `format` + `formatLabel` and renders the mark under the time, the `city` inside it; the kind kicker carries `kindLabel` alone, and the `venueLabel` prop and the separate city chip are removed. `MonthGridPill` takes `format` + `formatLabel` (an icon before the time, the word for screen readers), the month legend takes `offline` / `hybrid` labels, and `DayAgendaRow` takes `formatMark`.
  - `@ds/events-storefront`: one format vocabulary — «Онлайн» / «Очно» / «Очно и онлайн» — for the card, the agenda and «Мои события» rows, the month grid and legend and the «Формат» filter; the city hint reads «Только для очных событий».

- [#3053](https://github.com/doctor-school/ds-platform/pull/3053) [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Event page wave 3 ([#2072](https://github.com/doctor-school/ds-platform/issues/2072)), the format block, the seats statement, the social proof and the viewers count on both hosts at once. An offline event's format block states the remaining seats (no ticket, QR or venue lines); a hybrid event shows «Очно / Онлайн» tabs whose active tab is in the page URL (`?mode=offline|online`), survives reload and back, rides into the registration return target and defaults to the participation policy's half; a hybrid event with no seats left opens on «Онлайн» and says «Очных мест не осталось». The sign-up card's proof slot carries «Уже записались N коллег» and, separately, the adjacent specialties; an ended event's meta row states «Эфир прошёл» with the date and «Смотрели N коллег». An ended event's card no longer carries the «Участие · Бесплатно для врача» row, and «Комната эфира откроется за 10 минут до начала» renders only before the start.

  `@ds/design-system` (breaking): `eventFormatBlockProps` takes the participation CTA as its new second positional argument (`(view, cta?, copy?)` — an old `(view, copy)` call now passes the copy as the CTA) and returns an `EventFormatModel` instead of `EventFormatBlockProps`, and `EventPageCopy` gains required keys, so a caller-built copy object must add them. `EventFormatBlock` gains the `offline` and `hybrid` kinds and the `EventFormatRoomPanel` / `EventFormatSeatsPanel` panels; the format model is `null` for an ended or hidden event; new `eventSocialProof`, `eventAiredMeta` and `eventViewersMeta` projections; `eventPageTimeParts` also returns `dateWithYear`.

- [#3931](https://github.com/doctor-school/ds-platform/pull/3931) [`cea32b7`](https://github.com/doctor-school/ds-platform/commit/cea32b79bc496b99220c03bca8d072dfbde76a1b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Product copy on both storefronts no longer says «бесплатно» or who pays for the education. The doctor home hero, the footer note, the registration screen and the partner-data consent, the Academy «Что такое Doctor.School» cards and the golden-seed event descriptions drop the phrase. A zero Pul cost shows nothing: the event page has no «Участие» row and the event card has no cost chip; a positive cost still reads «N Pul». The event-page partner plate is headed by the partner-material mark «Партнёрский материал» instead of «При поддержке».

  Breaking for `@ds/design-system`: `EVENT_PAGE_COPY.priceFree` / `EventPageCopy.priceFree`, the `WebinarCard` `freeLabel` prop and the `EventSignupCondition.tone` field are removed.

- [#2572](https://github.com/doctor-school/ds-platform/pull/2572) [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One code step (003 EARS-42/41): sign-in by code and the post-registration confirmation draw the same step on both storefronts — «Проверьте почту» / «Проверьте телефон», the address exactly as typed (bold, wrapping inside the column), six letter-or-digit cells, «Подтвердить и войти», «← Изменить способ» / «← Изменить почту» beside the resend cooldown, and «Мы отправили новый код на …» after a resend; the sign-in method tabs are hidden on that step. Every code step — this one, the reset «Новый пароль» step and every resend note — names the email or phone exactly as the visitor typed it, never masked ([#2607](https://github.com/doctor-school/ds-platform/issues/2607)).

  The auth screens converge on the approved canvas (`design-source/auth.dc.html`) on both storefronts: «Создать аккаунт» / «Забыли пароль?» share one row under the sign-in card and its code step (`AuthCard` footer), the form column stands on the 16px mobile gutter (`AuthLayout`, the new `gutter-sm` spacing role), the return-context plate above a form bleeds by that same token so a 390 screen never scrolls sideways, and «Начать заново» on the reset code step sits on the content edge.

  The Academy sign-in and registration screens show the white «Doctor School» lockup on the dark page (the host states `darkSrc`, as the doctor host does); `dark:` now means the theme class in every app (`@custom-variant dark` in `@ds/design-system/globals.css`, the doctor app's local copy removed), so the swap follows the theme the page shows — the stored choice or the system scheme.

  Breaking (`@ds/design-system`): the 8-digit login code is gone — `LOGIN_OTP_LENGTH`, `EMAIL_CONFIRM_OTP_LENGTH` and every `otpLength` prop of `LoginCard` / `EmailConfirmCard` are removed (`CODE_STEP_LENGTH` = 6); `OtpFocusScreen` takes `backLabel` / `onBack` and no longer renders a title, a sent-to line, a length, a variant or a charset; `OtpField` drops the `plain` variant and its `variant` / `placeholder` props; `LoginCardCopy.otp.verifyTitle` / `codeLabel` are per channel and `resentTo` is new; `EmailConfirmCard` loses the co-equal sign-in / reset links (`links`, `renderLink`, the existing-account copy) and requires `onBack` and `resend`; `takePendingRegistration` is replaced by `peekPendingRegistration` over a `{ identifier, registration, form }` hold; `maskDestination` is removed and `LoginCard` / `PasswordRecoveryCard` render the destination unmasked ([#2607](https://github.com/doctor-school/ds-platform/issues/2607)).

  Breaking (`@ds/auth-flow`): the host config names its verify command in `api.verifyPath`; the code step submits the held registration values with the code to it and the accepted answer is the session — the post-verify password replay and the cold-step routing to `/login` are gone. A 021 access-condition refusal on the doctor verify reads as the registration door reads that condition.

- [#2815](https://github.com/doctor-school/ds-platform/pull/2815) [`f7405fb`](https://github.com/doctor-school/ds-platform/commit/f7405fb4e9b9a68f3fa353d469056d188229b415) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The phone row in /account can be filled in and confirmed on both storefronts ([#2776](https://github.com/doctor-school/ds-platform/issues/2776), 003 EARS-47…51, 59). A doctor adds or changes a number, receives a 6-digit SMS code, and the row shows the confirmed number with its badge. A number from the doctor's congress application is offered as «Из заявки на конгресс». A wrong code, and a number already confirmed on another account, get the same generic «Неверный код». `@ds/auth-flow/client` gains `requestPhoneCode` / `confirmPhone` and the shared `accountPhoneActions` adapter.

  BREAKING (`@ds/design-system`): `AccountProfileCard` takes a **required** `phoneActions` prop and a `copy.phone` block (`AccountPhoneCopy`). Every host must wire the phone transport, so no surface can render a phone row that does nothing.

- [#2898](https://github.com/doctor-school/ds-platform/pull/2898) [`59ba497`](https://github.com/doctor-school/ds-platform/commit/59ba49768494c1dd54cd8f3a86ca38e745dfb1e5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Auth screens on both storefronts ([#2882](https://github.com/doctor-school/ds-platform/issues/2882), canvas `design-source/auth.dc.html`): the password fields — sign-in, registration and the reset «Новый пароль» — show no placeholder. Under the six code cells every code step states how long the code lives: «Код действует 1 час.» for the registration confirmation and the reset code, «Код действует 5 минут.» for sign-in by code; a mailed code adds «Не видите письмо — проверьте папку «Спам».». The line is the code field's description, so a screen reader reads it with the field. «Эл. почта» keeps its two words on one line (no-break space) in the channel switch and the SMS hint.

  Breaking (`@ds/design-system`): `LoginCardCopy.password.passwordPlaceholder` and `RegisterCardCopy.passwordPlaceholder` are removed. New optional `OtpField.hint`, `OtpFocusScreen.codeHint`, `EmailConfirmCardCopy.codeHint`, `LoginCardCopy.otp.codeHint` (per channel) and `PasswordRecoveryCardCopy.complete.codeHint` (per held identifier).

  Breaking (`@ds/auth-flow`): the copy keys `login.password.passwordPlaceholder` and `register.passwordPlaceholder` are removed; `login.otp.codeLifetimeHint`, `verify.codeLifetimeHint` and `reset.codeLifetimeHint` are new.

- [#3461](https://github.com/doctor-school/ds-platform/pull/3461) [`33bb5c4`](https://github.com/doctor-school/ds-platform/commit/33bb5c4db4266b22af15ab557e62c5a78f10e85d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The event page's sign-up footnote follows the viewer: a guest keeps «Нужна регистрация — вернём вас на эту страницу.», a signed-in doctor not yet registered reads «Спишем N Pul при записи.» from the event's own cost, and a zero-cost event carries no footnote ([#3307](https://github.com/doctor-school/ds-platform/issues/3307)). `eventSignupCardProps` takes a required `viewer: EventSignupViewer` argument.

- [#5332](https://github.com/doctor-school/ds-platform/pull/5332) [`3c6335f`](https://github.com/doctor-school/ds-platform/commit/3c6335f0830d8ca0762028005697f765dd07fe06) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - The events pages of both sites run on the shared list module (050 EARS-10, EARS-23). The Academy page `/webinars` gets «Поиск по названию», which narrows the feed, the month, the month counts and «Идёт сейчас»; one wrong value in a link no longer changes the rest of it. The doctor reads ignore `city` until a read offers one, and a search no longer takes a kind out of the «Вид события» filter. On a desktop a result shorter than the filter panel stays in view beside it. The month grids stand under their toolbars at the distance of the canvas. `GET /v1/public/events`, `/month-counts` and `/live` take `q` and ignore a facet value that names no public record; the events reads answer `total` and the option names `value` / `label` beside the shipped fields, and refuse a search over 160 characters. `@ds/listing` gains `ListPanel`, `ListPanelSheet`, `HorizonMore` and `ListNavigationScope`. `@ds/design-system` no longer exports `EventsFilter` and its helpers: compose the fields of `./facet-fields` through `@ds/listing`.

### Minor Changes

- [#5093](https://github.com/doctor-school/ds-platform/pull/5093) [`2182895`](https://github.com/doctor-school/ds-platform/commit/21828953c57df005af31ac9ebc41f8dfa45330fa) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-5, EARS-42 ([#5034](https://github.com/doctor-school/ds-platform/issues/5034)): a correct password on an account whose e-mail is not confirmed yet continues on the code step. When the sign-in host answers `otp_sent`, `LoginDoor` stays on `/login` and shows «Проверьте почту» for the account's address; the code confirms the address and signs in, and the password stays the same.

  `LoginCard` of `@ds/design-system/blocks` opens its code step from either tab once `sentIdentifier` is set; from the password tab the channel is always e-mail, and leaving the step returns to the password form. The functional map answers why the site asks for a code after a correct password. New browser scenario `@login-password-unconfirmed`; `@verification-code-isolation` observes the unverified account on its code step.

- [#5218](https://github.com/doctor-school/ds-platform/pull/5218) [`e0efb4a`](https://github.com/doctor-school/ds-platform/commit/e0efb4a5a2f684f68595dbc68eed8b9429982745) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 004 EARS-12 ([#5206](https://github.com/doctor-school/ds-platform/issues/5206)): the zone label beside every event time counts from Moscow time — «МСК», «МСК+7», «МСК−1» (the minus sign U+2212), «МСК+2:30» — and replaces «GMT±N» on both storefronts, in the sign-in card and in the room. `formatEventTime` takes the difference between the shown zone and Moscow at the start of the event, so a zone with daylight saving can read differently in July and in January. Which zone an event is shown in does not change.

- [#4531](https://github.com/doctor-school/ds-platform/pull/4531) [`3e5d784`](https://github.com/doctor-school/ds-platform/commit/3e5d7841bb990d843bea6bc868f6ac01d67557e5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 004 EARS-21 ([#4435](https://github.com/doctor-school/ds-platform/issues/4435)): an event cancelled after it was published keeps its slot on the date-ordered public lists of both storefronts — the Academy and doctor feeds, the month grid, dot grid and day agenda, and the project/direction event lists — marked «Отменено» with the shared `WebinarCard` cancelled look (badge inside the time plate, struck time, muted card, no participation signal). An event cancelled as a draft stays non-public. Cancelled events are excluded from the live and past sets, the home and specialty teasers and the yearly event counter. `UpcomingBroadcastCardState`, `MonthBroadcastEntryState` and `DoctorEventCardState` gain `cancelled`.

- [#4344](https://github.com/doctor-school/ds-platform/pull/4344) [`b023c1e`](https://github.com/doctor-school/ds-platform/commit/b023c1eac43a77fd9c59bbc457571bdf204718ad) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 007 EARS-15 / EARS-16 ([#1749](https://github.com/doctor-school/ds-platform/issues/1749), [#1750](https://github.com/doctor-school/ds-platform/issues/1750)): the admin event page shows the event's own lifecycle as a graph above the lifecycle actions — «Черновик → Опубликовано → В эфире → Завершено → Скрыто» for a platform event, «Скрыто ⇄ Архивировано» for an архивный эфир — with passed states marked done, the current one emphasised and the later ones muted, and under every state's name one sentence on who sees the event in it and where. A lifecycle button no longer applies on the first click and opens no modal: it turns in place into its confirm with «Отмена» beside it, the other actions hidden, and the text above them says «Статус сменится: Опубликовано → В эфире.», what follows, and «Вернуть предыдущий статус будет нельзя.» for a one-way move; a refusal still shows in the lifecycle alert.

  `@ds/design-system` adds the generic `LifecycleStepper` block (`steps` of `{ key, label, description? }`, `currentKey`, `linear` / `pair`).

- [#4711](https://github.com/doctor-school/ds-platform/pull/4711) [`492f37a`](https://github.com/doctor-school/ds-platform/commit/492f37ae4de5086a7b6366c9b6d40a6283b10d1a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 018 EARS-5 ([#1500](https://github.com/doctor-school/ds-platform/issues/1500)): `GET /v1/storefront/feed/{specialty}/schools` answers `FeedSchools` — every open school of the specialty's own directions in read order (`kind: "school"`, 023's course and lesson counts), the first followed by at most `FEED_SCHOOL_COURSES_LIMIT` (1, the block's depth in the read contract — LD-3; a later school's courses are on its school screen) of its published courses (`kind: "course"`, `lessonCount` = its published lessons, 023 D13, the signed-in doctor's 023 course `state`, null for a guest), and the published schools with no published course in `preparing` («Готовится», with the school's own `soonNote`). Public, `private, no-store`; an unknown specialty is the feed's 404 as on the sibling reads; no project, project id or price is a field. A course carries `partner`, the 023 EARS-22 public partner name its 024 partner mark shows, plus `document` and `nextLessonNumber`, the 023 school-read card fields, so the one course card of `@ds/learning/ui` (`courseCard`, shared with the 023 school screen) draws a course alike on the feed and on its school screen. The design-system `FeedCard` content variant gains `featured`, the canvas large size of a block's lead card. `LearningDoctorService.schoolsOfDirections` reads every school of the feed in one batch (a fixed number of queries) over the same course-read core and school status as the 023 school read, so publication, the `open`/`soon` rule and per-doctor states stay 023's. `schools` joins `SpecialtyFeed.blocks` between events and «Зачем это мне», and the doctor sees the «Школы и курсы» block in the specialty feed: every open school and the read's course as content cards in read order, drawn as the read answers with no host-side selection (the first school featured; 023 copy, «N уроков», the course document, the partner mark of a partner course), a preparing school as «Готовится» with its note, an empty block saying so in a dashed frame with «Смежные области ↓» and «Общие события платформы →» (`/events?specialty=all`), a skeleton while it loads and its own «Повторить» on a failed read.

- [#4526](https://github.com/doctor-school/ds-platform/pull/4526) [`de75e02`](https://github.com/doctor-school/ds-platform/commit/de75e025388e442097f044877be389626b969aba) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-31 ([#4437](https://github.com/doctor-school/ds-platform/issues/4437)): a doctor's registration on an event cancelled from `published` stays in «Мои события» → «Предстоящие» while its start is ahead, marked «Отменено», and the «Предстоящие» count includes it; it never enters «Записи», and an event cancelled as a draft is in neither tab. The `MyEvents` tab predicate admits `state = 'cancelled' AND cancelled_from = 'published'` in the upcoming window, and `MyEventItem.state` gains `cancelled`. `WebinarCard` gains `cancelled` / `cancelledLabel`: the «Отменено» badge inside the time plate on every width, the struck time and the muted card, with every participation signal (live, CTA, sign-up count, registered marker, cost, seats, recording and venue-time lines) suppressed — the one cancelled look the public lists reuse (004 EARS-21).

- [#4884](https://github.com/doctor-school/ds-platform/pull/4884) [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-59/60/61 ([#4839](https://github.com/doctor-school/ds-platform/issues/4839)): the screens of the events in a lesson. The course path of the doctor storefront shows a lesson's events after its last step: a calendar leaf on a branch beside the line, the kind, weekday and time, the title in at most three lines and the state, or «Вы записаны». It links to the event page, carries no lock, and «Начать курс» / «Продолжить» still point at a step. Every step screen of such a lesson, a locked one and a guest's included, shows «Событие к уроку» / «События к уроку» with the card of the events feed, through the new `@ds/events-storefront/event-cards`. On the admin lesson screen staff add events through the event picker, whose options name the date and the state, put them in order and remove them, on a draft and on a published lesson alike; each event says whether doctors see it and why not, and a refused choice says why on the field until another is picked. `Link` of `@ds/design-system` gains the variant `title`: a title of at most three lines, underlined on each.

- [#4785](https://github.com/doctor-school/ds-platform/pull/4785) [`0d6c948`](https://github.com/doctor-school/ds-platform/commit/0d6c9483e85cac3b3f9870a5e02344bbd9c0d67b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-2 / EARS-16 / EARS-23 / EARS-28 ([#4013](https://github.com/doctor-school/ds-platform/issues/4013)): the partner of a download step, the lesson rating and the feedback on a partner's step, on the server. `POST` / `PATCH /v1/admin/learning/steps` take `partnerOrganisationId` (a live 032 organisation) on a `download` step and refuse it on any other type; the doctor step read carries `partner` (`{ name }`, the name `null` while the registry does not show it) and `lessonRating`, and its test body `everPassed` (the doctor has passed this test at any time; a submitted attempt now keeps whether it passed under the pass mark of its moment). `PUT /v1/me/learning/lessons/{lessonId}/rating` keeps one rating of one to five stars per doctor and lesson; `POST /v1/me/learning/steps/{stepId}/feedback` stores each feedback on a partner's step under its `Idempotency-Key` (a retry stores nothing new), answers `422 LEARNING_FEEDBACK_NOT_TAKEN` on any other step and `429 LEARNING_FEEDBACK_LIMIT_REACHED` past ten feedbacks of a doctor on a step within 24 hours. Staff read a lesson's feedback at `GET /v1/admin/learning/lessons/{id}/feedback`, newest first, without the doctor. `@ds/learning/client` gains `rateLesson` and `sendFeedback` and now reads a refusal's `errorCode`, so a test that cannot be started yet says so instead of showing the general failure. The golden seed holds partner downloads, ratings and feedback at volume.

  The admin lesson screen picks the partner of a download step (the course page's picker, now one shared field that names a saved partner outside its first page) and shows a refused organisation on that field; below the steps it lists the lesson's feedback a page at a time, without the doctor.

  The doctor's step screen marks a partner's material in its header («Партнёрский материал · <partner>», without the name while the registry does not show it) and asks «Как вам урок?» under a passed exit test, on the result and on a later visit, a later failed attempt included: one to five stars, the last pick wins even when made while an earlier one is being saved, a failed send restores the stored rating and says so. `@ds/design-system` gains the `StarRating` primitive (bespoke from the canvas: the `Button` variants carry an offset cast and 16 px icons), and `FEED_CARD_COPY.partner` takes a partner without a name.

  Under a partner's material the doctor opens «Оставить отзыв о материале» in place: the form says that Doctor.School staff read the feedback and the partner gets only an anonymised summary, refuses a blank text and names the 2000-character limit once it is passed, keeps the text when a send fails or the daily limit is reached, and gives way to the thanks when it is stored. A step without a partner offers none of it.

  The problem filter the 012, 024, 025, 033 and materials routes share no longer writes a failed query's parameters to the API log: it logs the error class, the SQLSTATE, the constraint, table and column names and the stack frames. The HTTP answers are unchanged.

- [#4540](https://github.com/doctor-school/ds-platform/pull/4540) [`dbb6f0e`](https://github.com/doctor-school/ds-platform/commit/dbb6f0e82897f0c4bf1a7ab82a6da797bb10ec9f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 029 EARS-12…15: the Academy home shows «Кто стоит за Doctor.School» right after «Кто мы» — the published experts of the EARS-16 read in a 4 / 3 / 2-column grid closed by the «Здесь может быть ваше имя» invite to `/apply`, a dashed «Присоединиться» panel when no expert is published, a skeleton row while the read is pending, and no block when the read fails. New shared `ExpertCard` / `ExpertCardSkeleton` in `@ds/design-system/blocks` (`design-source/unit-expert-card.dc.html`): 3:4 photo or initials, name, role as a sentence line, optional credentials / affiliation, the plain-text participation line «Проект «<title>»»; no link, no figure.

- [#4321](https://github.com/doctor-school/ds-platform/pull/4321) [`e4a9c7e`](https://github.com/doctor-school/ds-platform/commit/e4a9c7e2d048fa1d727285fb35edf0216545aafa) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Two offset-shadow tokens for the 029 Academy home canvas casts. `shadow-hero-card` casts a white card standing on a `hero` band in the new `hero-card-cast` role: navy blue.800 in light, near-black neutral.950 in dark. `shadow-panel` casts a bordered panel at the `lg` 6px offset in the ink `border` tone.

- [#4563](https://github.com/doctor-school/ds-platform/pull/4563) [`442a170`](https://github.com/doctor-school/ds-platform/commit/442a1709749a067cca83b52f4d00a2f37a812c5d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `FeedCard`: new `kind: "project"` variant and its skeleton (030 EARS-11) — cover or two-letter emblem, stage badge, outputs line or stage note, partner line, one link to `/projects/{slug}`. `projectFeedCard()` maps a public catalog item to the card object and is importable from server components.

- [#4576](https://github.com/doctor-school/ds-platform/pull/4576) [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 030 EARS-14, 15, 16, 20, 21 ([#3507](https://github.com/doctor-school/ds-platform/issues/3507)): the Academy project page `/projects/{slug}`, built from `design-source/academy-project.dc.html`. New server-safe blocks `ProjectHero`, `ProjectResults`, `ProjectOrganisations`, `ProjectEntry` in `@ds/design-system/blocks`; the «Результаты» block reads on its own with loading / error + «Повторить» states; an unknown or non-public slug answers the Academy not-found page with a 404 (the catalog page and its loading state move into the `(catalog)` route group so they no longer wrap the project page).

- [#5068](https://github.com/doctor-school/ds-platform/pull/5068) [`667fac3`](https://github.com/doctor-school/ds-platform/commit/667fac32b2f6746beb230cd65278f5d942444268) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 031 EARS-5, EARS-7, EARS-9, EARS-16, EARS-20 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)): the expert page opens on doctor.school at `/experts/{slug}`. It is the page of the Academy, moved to `@ds/events-storefront/expert-page` and served by both sites from a host config; the Academy page looks and works as before. On doctor.school the names of an event's speakers, of a course author in the course header and in «Автор курса», and of a school's leading expert lead to it. There a broadcast for doctors opens on doctor.school, a broadcast for experts and a project on the Academy. The site has no experts catalogue, so `/experts` answers 404 and the page has no breadcrumb and no closing block.

  `GET /v1/storefront/doctor/events/{idOrSlug}` fills `links.speakerPages`, empty before, with the address of the expert page of each speaker. In `@ds/design-system/blocks`, `ExpertProjects` requires `projectPage`, the base of the project pages.

- [#4892](https://github.com/doctor-school/ds-platform/pull/4892) [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 031 EARS-1…EARS-8, EARS-10, EARS-15 ([#4827](https://github.com/doctor-school/ds-platform/issues/4827)): the Academy has a page for every published expert at `/experts/{slug}`. It shows the person in the header, their broadcasts on both sites as running, upcoming and past ones with «Показать ещё», and their projects with the role in each. A section without content is absent; one that could not be read says so and offers «Повторить». The expert cards of the Academy home and the speaker names on the Academy event pages lead to it; an unknown, draft or retired expert answers the site's 404. doctor.school has no such page and its speaker names stay plain.

  New in the packages: `href` of `ExpertCard`, `ExpertHero`, `ExpertSection`, `ExpertSectionSkeleton` and `ExpertProjects` in `@ds/design-system/blocks`; `@ds/events-storefront/expert-broadcasts`, with `BlockFailed` and `RecoveredBlock` in `./block`; `ListFailed` of `@ds/listing` with an own `retry`; `singleTabStop` of `WebinarCard`.

- [#4908](https://github.com/doctor-school/ds-platform/pull/4908) [`3e096ee`](https://github.com/doctor-school/ds-platform/commit/3e096ee48dff155248caa9cf2122f4db7d70bc8a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 031 EARS-9, EARS-11…EARS-15, EARS-17 ([#4828](https://github.com/doctor-school/ds-platform/issues/4828)): the Academy has a catalogue of all published experts at `/experts`, with a search by name, the facet «Проект», 24 cards at a time and an invitation to join. The menu and the footer of the Academy have «Эксперты», the home has «Все N экспертов», and an expert's page has a breadcrumb and a closing block that lead to the catalogue.

  In the packages: `ActionPlate`, `linkComponent` of `ExpertCard` and `catalogHref` of `ExpertHero` in `@ds/design-system/blocks`, the variant `footer-nav` of `Link`; `markCurrentSection` in the config of `@ds/storefront-shell`; a retried list of `@ds/listing` hands focus to its bar.

- [#5021](https://github.com/doctor-school/ds-platform/pull/5021) [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-15…EARS-20, EARS-26…EARS-31 ([#5006](https://github.com/doctor-school/ds-platform/issues/5006)): the Academy has a page for every partner that may be shown, at `/partners/{slug}`: who the partner is, its projects, the experts of them and «Стать инвестором». A signed-in visitor also sees the partner's events and their experts; an answer to a guest holds nothing of them. Nothing links to the page until the catalogue of partners ([#5007](https://github.com/doctor-school/ds-platform/issues/5007)).

  In the packages: `OrganisationHero`, `OrganisationMark`, `organisationMonogram` and the density `compact` of `ActionPlate` in `@ds/design-system/blocks`, where `ExpertSection` may have no line above its heading and `projectFeedCard` may leave the partner out; `@ds/events-storefront/organisation-events`; `name` of `PagedSection` in `@ds/listing`, so that several sections of one page keep their own lengths in the address.

- [#5037](https://github.com/doctor-school/ds-platform/pull/5037) [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-19, EARS-20…EARS-23, EARS-25, EARS-27, EARS-29, EARS-32 ([#5007](https://github.com/doctor-school/ds-platform/issues/5007)): the Academy has a catalogue of all partners that may be shown at `/partners`, with a search by name, the facet «Роль», 24 cards at a time and «Стать инвестором» after the list. A card holds the logo or two letters, the name, the roles, the description and the number of projects; a signed-in visitor also sees the number of events, and an answer to a guest holds no word of them. «Партнёры» stands in the menu and the footer of the Academy, and a partner page leads to the catalogue by its breadcrumb and by «Все партнёры».

  In `@ds/design-system/blocks`: `OrganisationCard`, `OrganisationCardSkeleton`, `organisationCounts`, and `catalogHref` of `OrganisationHero`.

- [#5045](https://github.com/doctor-school/ds-platform/pull/5045) [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-24, 030 EARS-11, EARS-15 ([#5008](https://github.com/doctor-school/ds-platform/issues/5008)): from a project the Academy leads to its partners. On a project card the partner's name in «Партнёр · …» is a second link beside the title, whose area covers the card; in «Организации в проекте» the logo of the investor, or its name, and the name of every other organization lead to the partner page. An organization hidden from the partners catalogue has no page and stays plain text. The look at rest does not change.

  In `@ds/design-system/blocks`: `partnerPath`, the address of a partner page, and `partnerHref` of `FeedProjectCardData`.

- [#5083](https://github.com/doctor-school/ds-platform/pull/5083) [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 032 EARS-34 ([#5009](https://github.com/doctor-school/ds-platform/issues/5009)): on the Academy the name of a partner in the plate of the event page, which only a signed-in visitor sees, is a link to its partner page. An organization hidden from the partners catalogue has no page and stays plain text, and so does every name on doctor.school. The look of the plate at rest does not change.

  `EventPageHostConfig` has the required `partnerPages`: whether the host serves the partner pages. `Link` of `@ds/design-system` has the tone `name`: page ink at rest, the action colour on hover.

- [#4113](https://github.com/doctor-school/ds-platform/pull/4113) [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-34: `FeedCard` draws the Telegram `post` variant — the post text, the copied preview with the play mark and duration for a video, the no-image layout with «Telegram», «BBM Academy · Telegram» with the chip «TG», «Telegram ↗» — as one link to the original on `t.me` in a new tab.

- [#5067](https://github.com/doctor-school/ds-platform/pull/5067) [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 050 EARS-20, EARS-17, EARS-18, 030 EARS-10 ([#4824](https://github.com/doctor-school/ds-platform/issues/4824)): the Academy projects catalogue `/projects` stands on the list module: search by title and description, the facets «Стадия» and «Результат», the number of projects, «Показать ещё» by 12 and the state in the address. A failed read is told by the plate of the module. The project card of `FeedCard` takes the router's link as `linkComponent` for both of its links, so «назад» returns to the same place in the list. The three catalogues of the Academy share one `CardLink`. A card of the list module is never wider than its column: a long line without a break in it is cut by the card's own rule.

- [#5013](https://github.com/doctor-school/ds-platform/pull/5013) [`b8c6527`](https://github.com/doctor-school/ds-platform/commit/b8c6527a85019e0ce83e2bceccf81d035dad23c8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 051 ([#4979](https://github.com/doctor-school/ds-platform/issues/4979)): the admin section «Что умеет платформа», open to every staff role. A colleague searches the questions in their own words, narrows them by status, place and topic, and opens the answer in its row; the address keeps the whole view, and a question without an answer is copied for the team chat. The browser receives the records without their sources.

  `DisclosureSummary` takes `variant="text"`, a line of text that opens its content under it. `DataTable` takes `rowAlign="first-line"` for a record that opens inside its row, and an inert record title is now a block element. The search and text fields of `FilterBar` no longer lose typed letters in a list that trims its query or shows it late, and an outside change (a removed chip, «Сбросить всё») cancels a text whose pause has not ended.

- [#5112](https://github.com/doctor-school/ds-platform/pull/5112) [`ef1a51a`](https://github.com/doctor-school/ds-platform/commit/ef1a51a8dcccd58df558c4faa5306176ed50761b) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 052 EARS-7, EARS-9 and EARS-10 ([#5027](https://github.com/doctor-school/ds-platform/issues/5027)), room part: a viewer who voted sees the results change without a reload. A room that lost its connection or its live channel catches up with the poll by itself, and without a live channel polls work by reads. A vote that got no answer is repeated once by the room when the poll closes or the broadcast ends; beside the end card a line says «Голос принят», «Эфир завершён, голос не принят» or, still without an answer, offers «Повторить». `WebinarRoomLayout` takes `playerNotice`, a line under the player. Polls stay switched off in production.

- [#5080](https://github.com/doctor-school/ds-platform/pull/5080) [`2757e35`](https://github.com/doctor-school/ds-platform/commit/2757e35e1be7eb30b9a268bf77e19b43c0e8edb1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 052 EARS-5, EARS-6, EARS-8 and EARS-11 ([#5026](https://github.com/doctor-school/ds-platform/issues/5026)), room part: the poll in the broadcast room of both storefronts. An open poll gets a tab beside the chat (three tabs on a phone), a dot on that tab and a line that calls to it; it never opens by itself, covers the player or takes the focus from the chat. The viewer chooses, votes once and sees the results in percent with the own choice marked; the vote is there after a reload. A closed poll stays with its results until the next one opens or the broadcast ends. The opening, the outcome of a vote and the closing are announced politely to assistive technology. A viewer who votes with the keyboard keeps the focus on the button while the vote is sent and repeated, and then goes on from the question. In the dark theme a closed tab of the room is `#AED4FB`, as on the canvas. `Button` takes `focusableWhenDisabled`. Polls stay switched off in production.

- [#4698](https://github.com/doctor-school/ds-platform/pull/4698) [`fff3810`](https://github.com/doctor-school/ds-platform/commit/fff3810709b487013c63846fc454674fe4803d3d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `FeedCard` doctor content card (`kind: "content"`, 018 EARS-2): the full state set of `design-source/unit-content-card.dc.html` variant Б. `state` gains `gate` (still one link, to the caller's registration `href`, with the gate line in place of the call to action) and `soon` (no link, the «Скоро» badge, a dashed frame, no call to action or hover); a `started` card takes an optional caller-computed `progress { value, label }` and draws the bar and its label; an optional caller `counter` line sits in the footer before the partner mark, hidden on a `soon` card. Additive: existing callers render unchanged.

- [#3945](https://github.com/doctor-school/ds-platform/pull/3945) [`b697504`](https://github.com/doctor-school/ds-platform/commit/b697504df84a2278ea4151847ea444f84fcff516) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - «Смежные области» on the specialty feed (018 EARS-8, [#1503](https://github.com/doctor-school/ds-platform/issues/1503)). Breaking for `@ds/schemas` and `@ds/api-client`: the `SpecialtyFeed` block union gains the read-backed `adjacent` kind (last in the F-018-1 order), so an exhaustive switch over `kind` needs a new case; new `AdjacentAreas` schema `{ items: { specialty, direction: { id, slug, title }, feedHref }[] }`. The api adds `GET /v1/storefront/feed/{specialty}/adjacent` (public): adjacent specialties reached only through the managed direction ↔ specialty links and the direction adjacency relation, one entry per specialty through its highest-weight edge, never the chosen specialty or «Другое». `@ds/design-system`: `Link` gains a `chip` variant (a bordered pill link). `@ds/events-storefront`: new `./block` export re-exporting `BlockError` and `BlockRetry`. The doctor feed renders the block last: one chip per adjacent specialty opening that specialty's feed, a statement when there are none, and its own error + «Повторить».

- [#3004](https://github.com/doctor-school/ds-platform/pull/3004) [`ce4873c`](https://github.com/doctor-school/ds-platform/commit/ce4873c54d81d9677719abc2fc2a9fb74188be52) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor storefront's event page `/events/[slug]` mounts `@ds/event-page` ([#2072](https://github.com/doctor-school/ds-platform/issues/2072), wave-3 PR 3.2), so it gains the Academy's ended-event recording badge, readiness plaque, guest sign-in gate, signed-in player and the room-guidance strip. On both hosts: the partners plate names the partners without a financing note; the guest gate's sub-line reads «Вход — по почте, две минуты.»; a failed page read shows an explicit error with «Повторить» and loading shows the page skeleton (`EventPageError` and `EventPageSkeleton` of `@ds/event-page`, the skeleton block in `@ds/design-system`); online and hybrid times are re-formatted into the viewer's zone after hydration while offline stays МСК. `fetchPublicEventPage` reads at the host's `contentSet` with its relay cookie and gives up after 10 seconds, so a hung api renders the error state its copy promises. The `@ds/design-system` `WebinarPageContent` primitive drops its `sponsorNote` prop (no financing note, D5).

- [#2757](https://github.com/doctor-school/ds-platform/pull/2757) [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress roster sort in admin (044 EARS-22/EARS-37, owner Stage-A pick S1). `DataTable` gains an opt-in server-sort API: a column (or the record column) declares `sortKey`, the table is controlled through `sort` + `onSortChange`, and a sortable header renders as a `<button>` inside `<th aria-sort>` with an always-visible muted double arrow and, on the active column, a single direction arrow in the `primary-action` accent; the active column's body cells are shaded with the new semantic token `table-sorted` (neutral.50 light / neutral.925 dark); a column's optional `headerDetail` renders as a smaller second header line; the sort button follows the column alignment; below `md` `sortSelect` renders a «Сортировка» select over the record cards. With `defaultSort` a header is the tri-state cycle — ascending, descending, back to the default order — and `sortActionLabel` puts what the next click does on its `title`; `TableRow` drops its `transition-colors`, so every DS table's hover / pressed row tint is instant, and the sorted cells carry no transition either — a hovered row's sorted cell repaints in the same frame as the row. Tables without `sortKey` are unchanged. `AdminDataList` carries an optional `sort` in its query state (a sort change resets to page 1). The roster sorts by ФИО, специальность, город, телефон and дата регистрации, and by «Присутствие» for the chosen congress day (header «Присутствие» over «день ДД.ММ»); the sort lives in the address (`?sort=&dir=`) and defaults to registration date ascending (a third header click, or the «По умолчанию — …» option, returns to it and clears the address) — an address sort the screen cannot honour (presence after a reload drops the day) is rewritten to the default.

- [#2809](https://github.com/doctor-school/ds-platform/pull/2809) [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 044 EARS-23 — the congress roster's «Все фильтры» (owner layout F1): `FilterBar` gains an opt-in `moreFilters` toggle (applied-count badge, open/closed caret) expanding a filter panel inside the same bar, plus `FilterBarTextField` on the bar's debounce and a `count` `Badge` variant. The admin roster filters by ФИО, место работы, город, регион, телефон, email, специальность, статус письма and a registration date range — city, region and specialty through searchable selectors — each applied filter a chip, all in the address and composing with search, presence and sort.

- [#3735](https://github.com/doctor-school/ds-platform/pull/3735) [`6524fa1`](https://github.com/doctor-school/ds-platform/commit/6524fa149d6feb1586f316004bf435d00469491e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2478](https://github.com/doctor-school/ds-platform/issues/2478): unknown addresses on both storefronts now render the not-found state of the platform's one error page — in Russian, inside the storefront shell (signed-in header included), HTTP 404 — instead of Next.js's English default (the Academy) or a bare white page (the doctor storefront). The page body is a new `StatusPage` design-system block; the sign-in refusal page now renders on it unchanged.

- [#2622](https://github.com/doctor-school/ds-platform/pull/2622) [`22c8d1e`](https://github.com/doctor-school/ds-platform/commit/22c8d1ef07a7ebf501389b75ae8b1309eb3e0de9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One event-time formatter (004 EARS-12 as amended): `formatEventTime` in `@ds/schemas` presents an online/hybrid event in the viewer's zone and an offline one in Moscow, with an explicit «МСК» / «GMT±N[:MM]» label and grouping keys of the shown time; `@ds/events-storefront` re-exports it and adds `useViewerZone()` (`./ui`); the design system adds the `min-w-zone-label` token. Every former Moscow-time copy (portal, admin, auth-flow, doctor feed, event page, mailer) now delegates to it pinned to Moscow — output unchanged.

- [#5248](https://github.com/doctor-school/ds-platform/pull/5248) [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 004 EARS-12, EARS-24 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547)): an in-person event with a city shows its start in the time of that city, the same for every viewer, with a label that counts from Moscow («10:00 МСК+7»), and stands under the date of that city: on the event page, the card, the feed, the month, the day agenda, «Идёт сейчас», «Мои события», the expert and partner pages, the sign-in card and the room. The card and the page name the city. Without a city it stays in МСК. A day lists live events first and then goes by the time shown. A month cell always leaves room for the first letters of the title. A `Combobox` option can carry `keywords` it is found by and does not show; a word typed in full puts its option first.

- [#2579](https://github.com/doctor-school/ds-platform/pull/2579) [`8c72f43`](https://github.com/doctor-school/ds-platform/commit/8c72f43cd72f8fad78a7952e6e71309ab055b2b0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - EventList: the group plates (days in «Будущие», months in «Прошедшие») stick to the top of the viewport while their group scrolls, as block behaviour — the desktop plate (label + rule) on the page-background surface, the mobile plate keeping the `DayBand` section background — hosts need no page CSS. New `stickyHeaderOffset` prop (number px or CSS length, default `0`) places them under a sticky storefront header.

- [#2621](https://github.com/doctor-school/ds-platform/pull/2621) [`d2f3d91`](https://github.com/doctor-school/ds-platform/commit/d2f3d91dcae0e6be16cb50c9c598dfd000f4a678) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `<LoginCard>`: the sign-in tabs «Пароль» and «По коду» share one typed identifier — switching either way keeps the email or phone already typed; a carried phone opens «По коду» on the sms channel where the host serves it (003 EARS-43, [#2615](https://github.com/doctor-school/ds-platform/issues/2615)). The password and errors are not carried.

- [#2656](https://github.com/doctor-school/ds-platform/pull/2656) [`4016b60`](https://github.com/doctor-school/ds-platform/commit/4016b60050758927b682d76baae9cddbfd2d9330) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Six-digit codes in every emailed/SMS code ([#2636](https://github.com/doctor-school/ds-platform/issues/2636)): the Zitadel generators converge to six digits, `VERIFY_CODE_PATTERN` is `^[0-9]{6}$` and the BFF refuses any other value before an IdP hop. Code cells (003 EARS-22/EARS-42, 021 EARS-11): `<OtpField charset="numeric">` takes the `design-source/auth.dc.html` code-cell attributes (`pattern="[0-9]*"`, `autocapitalize`/`autocorrect` off, no spellcheck) and keeps only the digits of every keystroke, paste and autofill — a letter never fills a cell; `<OtpFocusScreen>` and `<PasswordRecoveryCard>` take the numeric charset — the digit keypad and one-time-code autofill on every registration, sign-in and reset code step of both storefronts. `resolveVerificationCode` follows the six-digit `VERIFY_CODE_PATTERN`.

- [#2827](https://github.com/doctor-school/ds-platform/pull/2827) [`afb9041`](https://github.com/doctor-school/ds-platform/commit/afb90416e89733c738cca23832c98a741077d1ec) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - SMS truthfulness on sign-in and reset (003 EARS-54, 55, 59, [#2777](https://github.com/doctor-school/ds-platform/issues/2777)). `LoginCard` gains an optional `copy.otp.channelSmsHint`, drawn under «Канал кода» only while «SMS» is selected; `PasswordRecoveryCard` gains an optional `copy.request.identifierHint(identifier)`, drawn under the identifier from its live value. The shared `@ds/auth-flow` doors fill both on every storefront: «Код по SMS придёт, только если телефон подтверждён в профиле…» under the SMS switch and, on `/reset`, while the identifier holds a phone; the reset code step for a phone now reads «Если телефон **N** подтверждён в профиле, мы отправили на него код по SMS…» (an email keeps «Код отправлен на …»). New copy keys `login.otp.channelSmsHint`, `reset.identifierPhoneHint`, `reset.completeDescriptionPhone`; new helper `isPhoneIdentifier` (the E.164 branch of the identifier union).

- [#3083](https://github.com/doctor-school/ds-platform/pull/3083) [`da58550`](https://github.com/doctor-school/ds-platform/commit/da585506e07514d57ce6fd8083a1c28c8b543cb5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `NativeSelect` gains an opt-in `wrapValue` prop that shows the chosen option in full on a wrapping line (the real select stays native, laid transparently over it); `DataTable`'s below-`md` «Сортировка» select uses it, so the admin congress roster's sort value is no longer cut to «…» at 390 px ([#2838](https://github.com/doctor-school/ds-platform/issues/2838)).

- [#2869](https://github.com/doctor-school/ds-platform/pull/2869) [`65af6b1`](https://github.com/doctor-school/ds-platform/commit/65af6b1b8c7490cb0982233a3c41fa4bf0009da1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-28 / 019 EARS-7, EARS-17 (Amendment — 2026-10-13, owner decision «Даже если вид снят с публикации, это не повод его исключать из фильтров.»): a retired event kind stays a storefront filter value. `@ds/api`: `GET /v1/public/event-kinds` now serves published and retired kinds (same `{ id, slug, title }`, no status, never a draft), and the doctor feed's kind facet offers a retired kind under its title while its events are in the reading — breaking for any consumer that read the list as «published only». `@ds/design-system`: `EventsFilterOptions` gains the optional `appliedNames`, so an applied «Формат» / «Вид события» value the reading does not offer stays a selected, removable chip under the name the host gives it. Behaviour change for a host that passes no `appliedNames`: such an applied value is now drawn as a chip labelled by its raw id (before: no chip, yet counted), and a chip facet with no options now renders while it has an applied value. `@ds/events-storefront`: an applied kind is always named by its title from the public dictionary (panel and empty state); a kind slug the dictionary does not carry is dropped before any read, like a format outside the fixed set; adds `fetchEventKindTitles` (`null` on a failed read), `KindTitle`, `withKnownKinds`; `FacetColumn`, `FeedSection` and `MonthView` take the required `kinds` dictionary.

- [#2889](https://github.com/doctor-school/ds-platform/pull/2889) [`477fb14`](https://github.com/doctor-school/ds-platform/commit/477fb1436b9796becaf35b3f390576afc2e15bc0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor events feed falls back to every specialty when the doctor's default «Моя и смежные» — own specialty plus adjacent areas — has no events (019 LD-9, EARS-9, [#2871](https://github.com/doctor-school/ds-platform/issues/2871)); a doctor whose own specialty is empty but whose adjacent areas have events keeps «Моя и смежные». When the read names no specialty scope and the remembered specialty's directions and their adjacent ones carry no upcoming doctors-audience event, `GET /v1/storefront/doctor/events` (and the month reads) answer with `targeting.mode: "all"`; an explicit `specialty` in the request is honoured as before. The new `targeting.defaultScopeEmpty` describes the visitor, not the query: every read reports it, whatever scope the request names. `DoctorEventsFeedQuerySchema.specialty` and the month query's `specialty` are optional with no default, so an absent scope is distinguishable from an explicit «Моя и смежные». The shared facet panel shows «Все специальности» selected under the fall-back as this visitor's default: `EventsFilter` takes `defaultSpecialtyScope` and `countAppliedFacets` an `AppliedCountOptions`, so the default scope is counted in neither «Применено: N» nor «Фильтры (N)» and «Сбросить» appears only for a facet beyond it. For this visitor an explicit `specialty=all` is the default too (uncounted, left out of the URL), while «Моя и смежные» is a narrowing: counted with «Сбросить», written as `specialty=mine-and-adjacent` and kept across later facet changes, so the fall-back does not take it back. Removing the last picked specialty returns to the visitor's default scope (`EventsFilter` uses `defaultSpecialtyScope`), and `hasAppliedFacets` / the empty state treat only that default as no facet. In the no-match state, a picked specialty whose removal falls back to every specialty is passed over — no «Показать смежные специальности» — and the next applied facet is weakened (`WidenMatching` now answers a `WidenRead`).

- [#2921](https://github.com/doctor-school/ds-platform/pull/2921) [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `Button` gains `size="field"` — a button in one row with a text field takes the field control height (`h-11`, the same as `Input` / `NativeSelect` / `Combobox`) with the default horizontal padding, for every variant. The «Доступы» temporary-password row uses it, so «Скопировать» is no longer taller than the read-only password field.

- [#3540](https://github.com/doctor-school/ds-platform/pull/3540) [`95f8ef7`](https://github.com/doctor-school/ds-platform/commit/95f8ef7a0c9d1a2be9e0d2f530b6c2ad3452e27e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-2 ([#3511](https://github.com/doctor-school/ds-platform/issues/3511)): the material body contract and its two consumers. `@ds/schemas` adds `materials/material-body.ts` — the allowlisted ProseMirror node/mark set, `materialBodySchema` (bounds: 60 000 text characters, 2 000 nodes, nesting depth 6, links ≤ 2048 characters and absolute `https:` / `http:` / `mailto:` only), `isAllowedMaterialLinkHref`, `emptyMaterialBody` and `bodyText`. `@ds/design-system` adds the `RichTextEditor` primitive (`./rich-text-editor`, TipTap trimmed to the allowlist) and the `RichTextContent` block (`./rich-text-content`, the shared renderer). Additive only — no existing export changes.

- [#3657](https://github.com/doctor-school/ds-platform/pull/3657) [`7068f13`](https://github.com/doctor-school/ds-platform/commit/7068f138748ccdda57597777f439c73794803999) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 materials feed ([#3514](https://github.com/doctor-school/ds-platform/issues/3514)): the reading page. New block `MaterialArticle` (`@ds/design-system/material-article`, from the Stage-A-approved canvas `design-source/academy-material.dc.html`) — kind label, title, byline «<author> · <day>», the partner mark «Партнёрский материал · <name>» under the byline only when the read carries a partner, the cover only when there is one, the body through `RichTextContent`, plus its loading and error («Повторить») states. The Academy route `/materials/{slug}` renders it over `GET /v1/public/materials/{slug}` with the material title as the document title and the Academy not-found page for a draft, unknown or non-public material; the admin material form gains «Предпросмотр», a full-screen `Sheet` with the same `MaterialArticle` from the unsaved form state under «Предпросмотр — материал не опубликован». The doctor storefront keeps no `/materials` route (EARS-17). The `Sheet` primitive gains `size="full"` on its root — a full-screen cover that is modal at every width.

- [#3973](https://github.com/doctor-school/ds-platform/pull/3973) [`f2a95be`](https://github.com/doctor-school/ds-platform/commit/f2a95befe89346d10265b9cea0ceb4c4cfe2396d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-13/14/15/16/19 ([#3516](https://github.com/doctor-school/ds-platform/issues/3516)): `@ds/design-system/blocks` adds `FeedCard` / `FeedCardSkeleton` (the shared content card) and `FeedRail` (the section «Новости, блог и видео» over a host-passed `loadPage`). The Academy home shows the rail right after the events block: it reads `GET /v1/public/feed` in the browser on every visit, shows placeholders while the first page loads, an honest empty state, an error with «Повторить», and loads older materials near the end of the rail.

- [#3664](https://github.com/doctor-school/ds-platform/pull/3664) [`459a4d7`](https://github.com/doctor-school/ds-platform/commit/459a4d750fa1ead35e69f247dbd0c2d342cd76c4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The storefront header below the `layout` breakpoint now follows the `ds-shell` canvas mobile composition ([#3629](https://github.com/doctor-school/ds-platform/issues/3629)): the bar is one row — wordmark, theme toggle, `≡` — and the auth primary («Войти / Регистрация», «Личный кабинет») is the last item of the `≡` menu, full width, instead of a chip in the bar that pushed a 320 px phone sideways. It stays the ONE auth cluster in the DOM (017 EARS-1): the menu panel is the disclosure's sibling and dissolves into the bar from `layout` up, where the header is unchanged. `@ds/design-system` gains the `header-action` Button variant with its `menu-chip` / `menu-avatar` sizes — the canvas menu primary below `layout`, the `on-primary` header chip from `layout` up.

- [#4292](https://github.com/doctor-school/ds-platform/pull/4292) [`b786f15`](https://github.com/doctor-school/ds-platform/commit/b786f1510cb9b47fb8c03593d0ce49b60da953b4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-48…EARS-50: the public feed serves VK wall posts as `post` cards (`source.platform: "vk"`) and VK Видео videos as the new `video` card (`FeedVideoCardSchema`), with the referenced VK preview, the `vk.com` permalink and removed / hidden / switched-off entries absent; `FeedCard` draws the VK post and the VK Видео variants — chips «VK» / «VK▶», «VK ↗» / «VK Видео ↗», play mark and duration, the image sent with no referrer and the no-image layout when a preview fails to load.

- [#4052](https://github.com/doctor-school/ds-platform/pull/4052) [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4011](https://github.com/doctor-school/ds-platform/issues/4011): `PointsPlate` in `@ds/design-system/blocks` — the «Очки внимания» plate (Pul / Bre / Con with names and captions, a dash for a guest). The 024 course path and step screen show it with the doctor's balances from `GET /v1/me/points`; a published lesson's steps are read-only in the admin composition, and the video provider picker offers only providers whose player reports a position.

- [#4164](https://github.com/doctor-school/ds-platform/pull/4164) [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 023 ([#4017](https://github.com/doctor-school/ds-platform/issues/4017)): the doctor storefront's school screen `/schools/{slug}` — poster header, «О школе», the school's courses as the doctor content card (`FeedCard` variant Б) and the guest gate returning to the school — and the course header over the course path (school breadcrumb, academic hours, document, the rules summary of what opens when, what counts as done and that the certificate needs the whole course, the partner mark); a one-module course shows no module level.

- [#5124](https://github.com/doctor-school/ds-platform/pull/5124) [`0165568`](https://github.com/doctor-school/ds-platform/commit/01655687edcec8436f0bfe39907d9f592da49c7a) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 023 EARS-18 / EARS-19 / EARS-20 ([#4021](https://github.com/doctor-school/ds-platform/issues/4021)): graduate reviews. A doctor who has done a course of a school rates and reviews it in a form open on the school page, sees the review's state and may change it; staff publish or reject it in «Обучение → Отзывы выпускников», and may take a published one down; everyone reads the published reviews with the average, the author's specialty and city, never the name. New endpoints: `GET /v1/learning/schools/{slug}/reviews`, `GET /v1/me/learning/schools/{id}/reviews`, `PUT /v1/me/learning/courses/{id}/review`, `GET /v1/admin/learning/reviews`, `POST …/reviews/{id}/publish|reject`. New table `learning_reviews` (migration 0118).

  `@ds/design-system`: `StarRating` takes `invalid` and `describedBy`; `StarScore` shows a given rating; `Badge` has the `danger` variant; the body of `Alert` fills its width; `Textarea` over its limit reads invalid whatever the caller passes, and `countedText` names the text its budget counts.

- [#4279](https://github.com/doctor-school/ds-platform/pull/4279) [`582571d`](https://github.com/doctor-school/ds-platform/commit/582571de2440d10bb4ec4a2d7bb65326e46daea9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-14: `FeedCard` / `FeedCardSkeleton` converge on the re-vendored `unit-feed-card.dc.html` tokens — title `tracking-title`, no-media mark `tracking-display`, 48px play plate, eyebrow-type network chip, label leading on the partner and date rows, skeleton bars on the space-4/5/6 rungs. New token-bound utilities `tracking-title` and `tracking-wide`.

- [#5208](https://github.com/doctor-school/ds-platform/pull/5208) [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 020 EARS-17 ([#4310](https://github.com/doctor-school/ds-platform/issues/4310)): on both storefronts a signed-in user sees the «Партнёры» block with the partners' logos at the end of the event page, in place of the text plate; a partner without a logo, or whose logo does not load, is shown by name. On the Academy a tile leads to the partner page where there is one. The admin hint of «Копировать» says that a copy keeps the partners.

  `@ds/design-system` gains `EventPartnersSection`; `EventSectionHeading` takes `headingId` and is then the section's `h2`. The `name` tone of `Link`, which only the plate used, is gone.

- [#4878](https://github.com/doctor-school/ds-platform/pull/4878) [`807ef52`](https://github.com/doctor-school/ds-platform/commit/807ef5262ccca61160eb97770819f3491f5a098e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#4753](https://github.com/doctor-school/ds-platform/issues/4753): after a refused save the staff learning editors (school, course, lesson, rules, presets) and the admin link panels (experts, directions, projects, partners, recordings) bring the reason into view and focus it, every time. `SaveRefusal`, `SaveRefusalLine` and `reveal` now live in `@ds/design-system`; `Dialog` and `AlertDialog` leave the focus on a refusal shown while they close, and return it to the trigger otherwise.

- [#4857](https://github.com/doctor-school/ds-platform/pull/4857) [`91ddb8a`](https://github.com/doctor-school/ds-platform/commit/91ddb8a3af9123e7e2c4ed30465f62920f2a6013) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 029 EARS-14 ([#4815](https://github.com/doctor-school/ds-platform/issues/4815)): `<ExpertCard>` follows its canvas. The name wraps by words without a hyphen; long words of the role, credentials and affiliation hyphenate instead of being cut; credentials equal to the role are shown once; the affiliation takes the muted text colour; a project title that starts with «Подкаст» or has its own «…» is shown as it is. `role` is optional.

- [#4851](https://github.com/doctor-school/ds-platform/pull/4851) [`eaf07a6`](https://github.com/doctor-school/ds-platform/commit/eaf07a6fbb742a2bcf3a446da59a1ccab8d96942) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 050 EARS-19 ([#4821](https://github.com/doctor-school/ds-platform/issues/4821)): `createPublicListContract` is the one contract of a public list — its read (`q`, facets, `limit`), its answer (`{ data, total, listTotal, facets }`) and its URL state. `GET /v1/public/experts` answers on it: search by name, the facet `project`, 24 experts by default and up to 1000; the cursor is gone. A bad value in a list link, the events pages' links included, is dropped alone instead of voiding the whole link.

  050 EARS-1…18, EARS-21 ([#4821](https://github.com/doctor-school/ds-platform/issues/4821)): `@ds/listing` is the one list module of both sites: the bar with search and facets, the removable chips, the count line, «Показать ещё» and the list states, with the URL as the only state. The fields stand in `@ds/design-system/facet-fields`; the events filter is composed of the same fields and looks as before.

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

- [#2239](https://github.com/doctor-school/ds-platform/pull/2239) [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#2027](https://github.com/doctor-school/ds-platform/issues/2027) — every auth form in the package submits by POST. `<LoginCard>`,
  `<PasswordRecoveryCard>`, `<RegisterCard>`, `<EmailConfirmCard>` and
  `<OtpFocusScreen>` render their `<form>` with `method="post"`, so a visitor who
  presses the button before the bundle hydrates submits natively into the request
  BODY instead of GET-ing their password, identifier or one-time code into the
  URL, the browser history and every access log on the way. `action` stays off:
  the HTML default is the current document URL, which is the path the native
  submit should use, and a path prop would put a host route inside the design
  system. No visual delta — the rendered surface is unchanged.

  The auth family is also retuned to the owner's canvas, in RENDERING and not only
  in words. The sign-up and sign-in cards step their inner padding to 36px, raise
  the badge tile to 52px with the accent glyph, put the title on its own 26px kegel
  and drop the footer to the 13px caption; every secondary line of the door — the
  password hint, the access-conditions eyebrow, the consent-note slot, the consent
  help and the terms sentence — moves to the faint tone and the half-step kegels
  the canvas actually draws. Two of those are package defaults rather than auth
  overrides, because a field is one thing: `Checkbox` states its label at 13.5px on
  the 1.4 line, and `FormMessage` speaks its helper in the 12px/600 faint voice for
  every field in the system.

  `FormError` gains a public `variant` prop. `banner` draws the canvas plate an
  operation-level refusal deserves — a 2px danger frame on the danger tint, the
  sentence itself at 13px/700 in ink so it is read rather than shouted — while the
  default `inline` keeps the bare line a field-level failure uses. The plate frame
  takes the danger text tone, so in dark mode it reads `#E15555` with its glyph, as
  the canvas draws it; light is unchanged. The sign-in door
  now reports a refused attempt as that plate, and both of its choice groups are
  named with the same eyebrow the sign-up door's conditions use.

  New type tokens back the above: `font.size.pill` (11.5px, `text-pill`) and
  `font.size.title-xl` (26px, `text-title-xl`); the named `font.line-height` tokens
  are additionally mapped onto Tailwind's `--leading-*` namespace, so
  `leading-title|label|notice|prose` exist as utilities — previously those tokens
  drove no utility at all.

  Dark-mode field controls now sit on the surface colour (`bg-card`) instead of
  the page background, matching every design-source canvas: `Input`, `Textarea`,
  `NativeSelect` and the `Combobox` control and search field. Light is unchanged
  (both tokens are white there). An invalid field's frame — `Input`, `Textarea`,
  `NativeSelect` and the `Combobox` control, hover and press included — takes the
  danger text tone, so it reads `#E15555` in dark as the canvas draws it; light is
  byte-identical (both tokens are `#C81E1E` there).

  The auth brand panel takes the canvas measures: a `.95fr 1.05fr` split, the fluid
  `clamp(40px,4vw,64px)` padding, the eyebrow at .14em in the panel's pale blue, a
  fluid 30–46px headline on the 1.05 line capped at 16ch (the long Academy headline
  no longer runs into the padding), the 17px sub-copy at 38ch and the 13px footer
  in white at 85% — new tokens `text-lead`, `text-panel-headline`,
  `leading-display`, `tracking-eyebrow|display`, `p-panel`,
  `max-w-panel-headline|panel-lead`, `primary-surface-soft|footer`. The return-context
  assurance line on that panel adds `leading-assurance` (1.6) and
  `max-w-panel-assurance` (44ch).

- [#2405](https://github.com/doctor-school/ds-platform/pull/2405) [`026327e`](https://github.com/doctor-school/ds-platform/commit/026327eb09f34c722b68a6a50e0e2b4a3018003c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - New `Sheet` primitive — a side panel for record inspectors ([#2396](https://github.com/doctor-school/ds-platform/issues/2396)), adopted from
  official shadcn/ui `sheet` (MIT) on the Radix Dialog substrate and re-skinned to
  the DS tokens. `SheetContent` docks right (or left) at a third (`md`) or half
  (`lg`) of the viewport; from the `lg` breakpoint it is non-modal so the list
  behind stays visible, scrollable and clickable, and below `lg` it becomes a modal
  full cover with a focus trap. Esc and × close it; `onNavigate` pages to the
  previous/next record on ↑/↓ unless focus is in a form field. `SheetBody` is the
  only scrolling region and `SheetFooter` holds the actions, so one panel hosts
  both a read card and an entry form.

- [#2578](https://github.com/doctor-school/ds-platform/pull/2578) [`b0d5750`](https://github.com/doctor-school/ds-platform/commit/b0d57504a82e638ebc4475fee62943e90bd85d40) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `EventsFilter` renders the storefront's own facet set from `host` (doctor: name search, specialty «Моя и смежные» / «Все специальности» + combobox, format, kind, city, direction, «Только с НМО»; Academy: project, expert, topic) per the approved `events-facets.dc.html`; picked combobox values are removable chips, the header states «Фильтры», the applied count and «Сбросить» only while something is applied, and `showHeader={false}` yields the mobile sheet body. Replaces the `fill` / `view` / `tense` / `freeByPul` API; adds `countAppliedFacets` and `defaultAppliedFacets`.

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

- [#2577](https://github.com/doctor-school/ds-platform/pull/2577) [`4053361`](https://github.com/doctor-school/ds-platform/commit/40533617334ba73a7d9e53b3bf6c6af38c56d744) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `WebinarCard`: new `kindLabel` prop — the event kind and the participation format (`formatLabel`) are two separate parts of the time-plate label row («Мастер-класс · гибрид»); a format-only caller renders as before. New `venueTimeLabel` prop — a hybrid event's start in the venue's local time («На площадке 16:00 GMT+7») in its own line under the date. `recordingLabel` now renders on past cards only.

  Past cards (`variant="past"`) are no longer dimmed with whole-card opacity, which pushed the time-plate text below WCAG AA contrast: the time plate now uses the full-strength muted tokens (`bg-muted` / `text-muted-foreground`).

### Patch Changes

- [#5316](https://github.com/doctor-school/ds-platform/pull/5316) [`83ff066`](https://github.com/doctor-school/ds-platform/commit/83ff066c62000b5879586f393996766e79b0b85b) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 004 EARS-12 ([#5311](https://github.com/doctor-school/ds-platform/issues/5311)): every full date of an event carries its year, the current year included — the day headings and the cards of the lists, the day agenda of the month, «Мои события», the lists of an expert and a partner, the event card at the sign-in, the calendar leaf and the link name of an event in a course path, and the reschedule and cancellation letters. `formatEventTime` returns it as `fullDate` («16 июля 2026») and `dayLabel` («16 июля 2026, четверг»), without «г.». A month cell and a heading that already names the year do not change.

- [#5313](https://github.com/doctor-school/ds-platform/pull/5313) [`e38de39`](https://github.com/doctor-school/ds-platform/commit/e38de3977df1e2398bf49a125f6f170796f7ecb4) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 020 EARS-2, 014 EARS-26 ([#5214](https://github.com/doctor-school/ds-platform/issues/5214)): the event page of both storefronts shows an old broadcast correctly. Without a description there is no «О чём событие» section. Every date of the page — the hero, the sign-up card, the cancelled notice and its replacement, the readiness day of a recording — states its year. An archived event has the rows of an ended one: «Эфир завершён», «Эфир прошёл», no sign-up count and no «Участие».

- [#4248](https://github.com/doctor-school/ds-platform/pull/4248) [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `DataTable`: a `wrap` column and a mobile record card break a value that has no break point — a long email or handle — inside the cell or the card, instead of running into the next column or making the page scroll sideways. In the admin «Заявки» list a long guest contact now stays inside «Заявитель».

- [#4618](https://github.com/doctor-school/ds-platform/pull/4618) [`18a00a2`](https://github.com/doctor-school/ds-platform/commit/18a00a2a7c2df9b6e08cc4b77763395586953305) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 ([#4307](https://github.com/doctor-school/ds-platform/issues/4307)): the news and column feed card's date row sets proportional figures, as the `unit-feed-card` canvas; it no longer renders `tabular-nums`, so the date is as wide as on the canvas (light and dark).

- [#3066](https://github.com/doctor-school/ds-platform/pull/3066) [`c9d821d`](https://github.com/doctor-school/ds-platform/commit/c9d821d314725927d7f20aacc04081f07f8629e7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The event page hero title hyphenates long words at a syllable boundary instead of breaking them mid-word without a hyphen on narrow screens.

- [#2691](https://github.com/doctor-school/ds-platform/pull/2691) [`4f6fb18`](https://github.com/doctor-school/ds-platform/commit/4f6fb1869cbf13a68d7433c7aaf798fac21af4ab) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The registration code step on both storefronts (`/verify`) sends an accepted code once: from «Код принят — входим…» until the page moves on, «Подтвердить и войти» stays busy and inert, and a click, Enter or a re-typed or pasted code no longer posts the spent code again — so the visitor no longer sees a «code did not fit» error under the success row ([#2469](https://github.com/doctor-school/ds-platform/issues/2469)).

- [#2632](https://github.com/doctor-school/ds-platform/pull/2632) [`3f5fb3e`](https://github.com/doctor-school/ds-platform/commit/3f5fb3efc32cb9b49e61662a57e79157e52fc2eb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `WebinarCard` renders the sign-up chip label first and the count after a colon («Коллег записались: 128»), so the wording needs no Russian plural agreement ([#2617](https://github.com/doctor-school/ds-platform/issues/2617)); the doctor feed passes the capitalised label. The golden seed no longer lists «Терапия» twice on an эфир whose own specialty is already «Терапия», which rendered the chip twice on the Academy listing ([#2618](https://github.com/doctor-school/ds-platform/issues/2618)).

- [#2641](https://github.com/doctor-school/ds-platform/pull/2641) [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Congress sign-in hand-off on `/login` (003 EARS-44): `/login?method=code&handoff=<ref>` on both storefronts redeems the reference once per page load and opens straight on the code step «Мы отправили код на <address>»; a refused reference falls back to «По коду» with an empty field, a throttled one shows the usual «Слишком много попыток» line; `handoff` leaves the address bar by history replace in every case, and `/login` is served with `Referrer-Policy: no-referrer`. The sign-in code step no longer shows «Мы отправили новый код» on its first open under React StrictMode.

- [#2865](https://github.com/doctor-school/ds-platform/pull/2865) [`5c52004`](https://github.com/doctor-school/ds-platform/commit/5c52004c3403f167dd0d89a4544defd3a6a172c3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-55: the SMS hint on the sign-in channel switch and the phone hint under the /reset identifier box are announced with their control (`aria-describedby`). `IdentifierField` takes an optional `description`.

- [#2887](https://github.com/doctor-school/ds-platform/pull/2887) [`d752f97`](https://github.com/doctor-school/ds-platform/commit/d752f970b3931bb6a5d2699800a1466254471145) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The code step sends a typed code once ([#2881](https://github.com/doctor-school/ds-platform/issues/2881)): when the host refuses it, `<OtpField>` (via the new `rejection` prop, threaded through `<OtpFocusScreen>`, `<EmailConfirmCard>`, `<LoginCard>` and `<PasswordRecoveryCard>`) empties every cell and returns the caret to the first, so the confirm button or Enter can no longer re-send the refused code. The refusal plate stays; the reset step keeps the new password.

  A code step now opens with the caret in its first cell ([#2881](https://github.com/doctor-school/ds-platform/issues/2881)): `<OtpField autoFocus>` (threaded through `<OtpFocusScreen>`) places it when the field mounts, never on a re-render. `<EmailConfirmCard>`, `<LoginCard>` and `<PasswordRecoveryCard>` set it on their code step; the new `autoFocusCode` prop (default `true`) lets a catalog specimen opt out.

- [#2935](https://github.com/doctor-school/ds-platform/pull/2935) [`6d58229`](https://github.com/doctor-school/ds-platform/commit/6d58229bb05897b4e121b7e2f56a22dcf2f73de4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `OtpCodeFieldSchema` is the six-digit `code` FieldSpec rule, so the sign-in and password-reset code steps refuse an incomplete code in the browser with «Введите код.», keep the typed digits and send no request (003 EARS-22, [#2899](https://github.com/doctor-school/ds-platform/issues/2899)).

- [#2921](https://github.com/doctor-school/ds-platform/pull/2921) [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `<DataTable>`: the mobile record card omits a field whose column `fullValue` is blank for that row, so a card never shows a label with nothing after it; the desktop grid keeps the empty cell. Columns without `fullValue` are unchanged.

- [#2914](https://github.com/doctor-school/ds-platform/pull/2914) [`a96324a`](https://github.com/doctor-school/ds-platform/commit/a96324ad91d0598643e8dccedf71e41c7c6feed2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Preserve the password field's caret and entered value when its reveal control is clicked with a pointer.

- [#3099](https://github.com/doctor-school/ds-platform/pull/3099) [`e712be2`](https://github.com/doctor-school/ds-platform/commit/e712be27b7564e1a925532377002638c1164489b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The sign-in code step reached by SMS no longer claims the code was sent ([#2997](https://github.com/doctor-school/ds-platform/issues/2997)): it reads «Если номер … подтверждён в профиле, мы отправили на него код.» and, after a resend, «… новый код.». `login.otp.sentTo` / `resentTo` become per-channel (`{ email, sms }`) and `LoginCard`'s `sentTo` / `resentTo` receive the channel as their second argument. The e-mail branch is unchanged.

- [#3911](https://github.com/doctor-school/ds-platform/pull/3911) [`027b52d`](https://github.com/doctor-school/ds-platform/commit/027b52d85873c669fdaec1c04ccc3b374ad4ddd6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3909](https://github.com/doctor-school/ds-platform/issues/3909): text fields render at 16px on touch devices, so iOS Safari no longer magnifies the page when a field is focused (the room chat composer, sign-in and registration forms on both storefronts). Desktop rendering is unchanged.

- [#4194](https://github.com/doctor-school/ds-platform/pull/4194) [`218bd42`](https://github.com/doctor-school/ds-platform/commit/218bd4271f37f675da6ff165dd96b81bbf6d9a40) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `FeedRail` (048, [#4191](https://github.com/doctor-school/ds-platform/issues/4191)): on a desktop the cards take one row in feed order and two rows only when even the two-row grid overflows the rail, so a few cards no longer leave half the section empty. ← / → move one page of whole visible columns in equal steps, and the last page stops with the last column at the right gutter.

- [#4231](https://github.com/doctor-school/ds-platform/pull/4231) [`a626964`](https://github.com/doctor-school/ds-platform/commit/a6269644e75601b6ec519d93fff60a3eb787216c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `FeedRail` (048, [#4230](https://github.com/doctor-school/ds-platform/issues/4230)): a scroll that lands right after a later feed page arrives no longer requests that same page again, so the Academy home rail never shows the same cards twice.

- [#4814](https://github.com/doctor-school/ds-platform/pull/4814) [`6ee14be`](https://github.com/doctor-school/ds-platform/commit/6ee14be5fbb3dc90fed3535326d04b87b51b8487) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-5 ([#4798](https://github.com/doctor-school/ds-platform/issues/4798)): an expert publishes with a family name, a given name and at least one of the professional role and the credentials; the affiliation, bio and photo are optional, and the same rule covers a save of a published expert. `409 PUBLISH_REQUIREMENTS_NOT_MET` names only what is missing; the either-or gap is one entry at `professionalRole`. The public event speaker line (`credentials`) carries the professional role when the credentials are empty and the link's caption does not already say it. The admin marks the gap at its field, opens the form from the refused publish, and explains the position, the regalia and the workplace with an example each. `<ExpertCard>` renders no line for an empty role.

- [#5064](https://github.com/doctor-school/ds-platform/pull/5064) [`9525710`](https://github.com/doctor-school/ds-platform/commit/95257108d5d6824dd51880f44e310f2144620db8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-16, EARS-21, 030 EARS-15 ([#5059](https://github.com/doctor-school/ds-platform/issues/5059)): a partner logo that does not load no longer leaves the browser's broken-picture sign. The partner card and the partner page show the two letters of the name, as for a partner without a logo; the project page shows the investor's name. The same holds for a logo that failed before the page became interactive.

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

- [#2361](https://github.com/doctor-school/ds-platform/pull/2361) [`e33baab`](https://github.com/doctor-school/ds-platform/commit/e33baab31e3f594a62470977270848e733a20fcc) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `Table`: the horizontal scroll wrapper becomes a keyboard-focusable named region (`role="region"`, `tabIndex=0`, `aria-label` from the new `regionLabel` prop, default «Таблица») only while the table overflows, with a token focus ring. `DataTable` lays the grid out with `table-fixed` so its declared column widths and truncation finally apply, and names the region with its caption. A `DataTable` whose every column declares an ABSOLUTE width (`rem`/`px`/`em`/`ch`) gets a table `min-width` equal to their sum and single-line (`whitespace-nowrap`) headers, so a grid wider than its frame scrolls inside that focusable region instead of squeezing its columns; the percent-width contract is unchanged.

- [#2610](https://github.com/doctor-school/ds-platform/pull/2610) [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `NativeSelect` no longer clips the descenders of its selected value: its
  vertical padding now leaves a content box one `text-sm` line tall (44px control,
  2px border, `py-2.5`), since a native select clips its value to the content box
  instead of centring the line the way `Input` does ([#2509](https://github.com/doctor-school/ds-platform/issues/2509)).

- [#2231](https://github.com/doctor-school/ds-platform/pull/2231) [`82697f8`](https://github.com/doctor-school/ds-platform/commit/82697f8e81fdc31989757c83b93a96547eed06a9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Pin the shared storefront footer to the viewport bottom on short pages of both storefronts ([#2228](https://github.com/doctor-school/ds-platform/issues/2228)): the Academy root layout becomes a min-full-height flex column with the route content growing, and the cabinet screens / profile block stop claiming a full viewport of their own so the footer follows the content instead of dropping a viewport below the fold.

- [#5320](https://github.com/doctor-school/ds-platform/pull/5320) [`10b79df`](https://github.com/doctor-school/ds-platform/commit/10b79df97b15616247eb2999b49359c1d6889cda) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Include the visible text in the accessible names of expert, project and organisation links, the month picker, the room wordmark, profile chips, file picker, roster controls, submission rows, course outline links, paired answers, series choices, lesson event controls and links to original posts. The six browser scanner consumers now use axe 4.14.1.
- Updated dependencies [[`2182895`](https://github.com/doctor-school/ds-platform/commit/21828953c57df005af31ac9ebc41f8dfa45330fa), [`83ff066`](https://github.com/doctor-school/ds-platform/commit/83ff066c62000b5879586f393996766e79b0b85b), [`e0efb4a`](https://github.com/doctor-school/ds-platform/commit/e0efb4a5a2f684f68595dbc68eed8b9429982745), [`b7b2f39`](https://github.com/doctor-school/ds-platform/commit/b7b2f3979a63ec6f923b09811473916cba2728b9), [`3e5d784`](https://github.com/doctor-school/ds-platform/commit/3e5d7841bb990d843bea6bc868f6ac01d67557e5), [`3e39ff9`](https://github.com/doctor-school/ds-platform/commit/3e39ff99fe82497cee17e47f47e24777d04982e3), [`7c69aa0`](https://github.com/doctor-school/ds-platform/commit/7c69aa082318b3513ec5b711ff16bda37b747137), [`edcf6f2`](https://github.com/doctor-school/ds-platform/commit/edcf6f2b661479fdf6678d423a0dd72af8f54d10), [`2c6b386`](https://github.com/doctor-school/ds-platform/commit/2c6b386ec31fe60f214ee05502cd6089acd292c9), [`24e940f`](https://github.com/doctor-school/ds-platform/commit/24e940f36a1ee46b00902dd3dfc011dc5395f701), [`3d9502c`](https://github.com/doctor-school/ds-platform/commit/3d9502c7511ecfc6be80f9bed831106eea990bd1), [`e782e24`](https://github.com/doctor-school/ds-platform/commit/e782e24b5ed9144c2c8139b35fccd42c04703339), [`cfb91e6`](https://github.com/doctor-school/ds-platform/commit/cfb91e68017cca109c9c119beae25af930ad9d91), [`a2c54eb`](https://github.com/doctor-school/ds-platform/commit/a2c54eba0a7581171811371aa90f5d9967962db4), [`c0b6da8`](https://github.com/doctor-school/ds-platform/commit/c0b6da853401d23d93117224ef81b339a95f3e15), [`492f37a`](https://github.com/doctor-school/ds-platform/commit/492f37ae4de5086a7b6366c9b6d40a6283b10d1a), [`bb3eab5`](https://github.com/doctor-school/ds-platform/commit/bb3eab599c5154a8730787fceb87ff3e6dd97d1e), [`de75e02`](https://github.com/doctor-school/ds-platform/commit/de75e025388e442097f044877be389626b969aba), [`4349d38`](https://github.com/doctor-school/ds-platform/commit/4349d38b8190ef7f5807fc2c90779570549a1886), [`40352e8`](https://github.com/doctor-school/ds-platform/commit/40352e8b68517e820c010f3e986af0039470cb06), [`e671d42`](https://github.com/doctor-school/ds-platform/commit/e671d42a3993cf4903b5e430a274a9b3c63c0661), [`014853a`](https://github.com/doctor-school/ds-platform/commit/014853a9bbcd231d855fbd9a9c53ac99ba0be27f), [`5edb1b3`](https://github.com/doctor-school/ds-platform/commit/5edb1b37eed552944a93e87120d6ba88c7a45322), [`112cd7f`](https://github.com/doctor-school/ds-platform/commit/112cd7fb12b2b6f2e797eeacd7b3b605e24975b0), [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98), [`a7f0966`](https://github.com/doctor-school/ds-platform/commit/a7f0966240c116ef078743fc831a8574d5395359), [`e636202`](https://github.com/doctor-school/ds-platform/commit/e6362020b49e979916276d889cd42229f5b7add4), [`76adeca`](https://github.com/doctor-school/ds-platform/commit/76adeca3ac5a1ab227f78a284e78c74e66f64f2e), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`752ae8f`](https://github.com/doctor-school/ds-platform/commit/752ae8f6292c7b92962be27872389b63a3e96f14), [`0d6c948`](https://github.com/doctor-school/ds-platform/commit/0d6c9483e85cac3b3f9870a5e02344bbd9c0d67b), [`bc3cb0b`](https://github.com/doctor-school/ds-platform/commit/bc3cb0b8135a5e03dc50e4831dea24b31ef73c52), [`c7fc123`](https://github.com/doctor-school/ds-platform/commit/c7fc1234591c20ea4a3bb9b9445957bfc1f3a1bd), [`4b547e2`](https://github.com/doctor-school/ds-platform/commit/4b547e23a92079bd4881378b480efdf91a70844f), [`62ef2e0`](https://github.com/doctor-school/ds-platform/commit/62ef2e0efaed1ca7b853a3fc99728a39cf570404), [`16577f6`](https://github.com/doctor-school/ds-platform/commit/16577f69d81c262b1375871ac13861d0bf350b57), [`0731e61`](https://github.com/doctor-school/ds-platform/commit/0731e61b027ae12c89aa9f0201a440b9fd41cb6f), [`5c15532`](https://github.com/doctor-school/ds-platform/commit/5c15532f4a520f3925465722d4852f9e30b28761), [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af), [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd), [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c), [`76a7d69`](https://github.com/doctor-school/ds-platform/commit/76a7d694820ba6764341711aab83215395ec4770), [`0414416`](https://github.com/doctor-school/ds-platform/commit/04144165b50d7087a936735b16ec392db8260092), [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d), [`2afbe91`](https://github.com/doctor-school/ds-platform/commit/2afbe9163a349ed897b2ff7071de6801f8528ad3), [`4cbb0a6`](https://github.com/doctor-school/ds-platform/commit/4cbb0a6fe354186f588a3a24830fa1da41e592b1), [`a4ef875`](https://github.com/doctor-school/ds-platform/commit/a4ef875edfa5c30a77b4a4a65b47dbb1242212d4), [`09a5a9b`](https://github.com/doctor-school/ds-platform/commit/09a5a9b4e82677e928345451a76115da096e61ae), [`1007607`](https://github.com/doctor-school/ds-platform/commit/100760758ea20b96c818a680730ad278372839bb), [`af1d32a`](https://github.com/doctor-school/ds-platform/commit/af1d32a7653fb42c07a7952e092f83ccc293a401), [`48cfb4f`](https://github.com/doctor-school/ds-platform/commit/48cfb4f9a16ceafb757770b56a164883fa9b14b7), [`c092e97`](https://github.com/doctor-school/ds-platform/commit/c092e976573859a4f038cecba5e536d9c280805f), [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e), [`337781d`](https://github.com/doctor-school/ds-platform/commit/337781deec3fa39a22bf0c7e56fbc273b65e3378), [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611), [`94e86cd`](https://github.com/doctor-school/ds-platform/commit/94e86cd43a44d16a9941d5eb8ce084d2462873ca), [`ef1a51a`](https://github.com/doctor-school/ds-platform/commit/ef1a51a8dcccd58df558c4faa5306176ed50761b), [`ced3233`](https://github.com/doctor-school/ds-platform/commit/ced32333bb46d87eb82b5cb6b5a0f580072856af), [`cc7b085`](https://github.com/doctor-school/ds-platform/commit/cc7b085c00146833a6f7a638bdbe525fd961f56d), [`7c196df`](https://github.com/doctor-school/ds-platform/commit/7c196df34bf9d8b4299f1d6c8778f7e02eaae065), [`ffcbc8b`](https://github.com/doctor-school/ds-platform/commit/ffcbc8b953769a71c4cce16d6540730125f1cc31), [`b196077`](https://github.com/doctor-school/ds-platform/commit/b1960779456bd91bc0906788c356f822140fa855), [`b697504`](https://github.com/doctor-school/ds-platform/commit/b697504df84a2278ea4151847ea444f84fcff516), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`5922a37`](https://github.com/doctor-school/ds-platform/commit/5922a373daa5fd617f2b3076cf7ea9be97f4c32b), [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e), [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77), [`d343086`](https://github.com/doctor-school/ds-platform/commit/d34308684b0abd775bd38a6d79f8535a19d3ca53), [`8350915`](https://github.com/doctor-school/ds-platform/commit/835091584a7a9f2e44a3e5dbbc70bd27e7b17495), [`3cbb163`](https://github.com/doctor-school/ds-platform/commit/3cbb16363e5cda884853b49278a30d373507c408), [`6afe6e3`](https://github.com/doctor-school/ds-platform/commit/6afe6e336b15e8a0eaa9c502e72a17c9a1f09a99), [`44902f9`](https://github.com/doctor-school/ds-platform/commit/44902f9e0b23af2eb8e3227ed78392f3afaa891d), [`22c8d1e`](https://github.com/doctor-school/ds-platform/commit/22c8d1ef07a7ebf501389b75ae8b1309eb3e0de9), [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085), [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb), [`8b3abd4`](https://github.com/doctor-school/ds-platform/commit/8b3abd4e224326a56958b0e8fb3a49f8465b1f3d), [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2), [`4016b60`](https://github.com/doctor-school/ds-platform/commit/4016b60050758927b682d76baae9cddbfd2d9330), [`a8eed16`](https://github.com/doctor-school/ds-platform/commit/a8eed16a5c10884386df93c1af1fd650296ef2d9), [`0b41632`](https://github.com/doctor-school/ds-platform/commit/0b41632eda3cdbbf574fe202624bbdf6b1e754e3), [`0d8d973`](https://github.com/doctor-school/ds-platform/commit/0d8d973b1e42c3ec60635d8856c1f65dc2085265), [`d2df276`](https://github.com/doctor-school/ds-platform/commit/d2df276fae7fa13cedbd6c3ba22a628908b7b1d0), [`0d4da1f`](https://github.com/doctor-school/ds-platform/commit/0d4da1f1f7cbdf106e09e1907dc2d07d5478591f), [`8c46e5a`](https://github.com/doctor-school/ds-platform/commit/8c46e5a7a9c912d43e9dbe69c46810cbbc2f5a1b), [`477fb14`](https://github.com/doctor-school/ds-platform/commit/477fb1436b9796becaf35b3f390576afc2e15bc0), [`4fcb5c7`](https://github.com/doctor-school/ds-platform/commit/4fcb5c756b1b7fcb6cade20c32f1d4c96193ea2a), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`94e9c36`](https://github.com/doctor-school/ds-platform/commit/94e9c36ccdaa90005a9a9958279b6b521e5bbf8a), [`0614f2c`](https://github.com/doctor-school/ds-platform/commit/0614f2c6ac5c52fe7b7b107505c0fdcf2cd29d1b), [`6040122`](https://github.com/doctor-school/ds-platform/commit/6040122fdbe6d98643612e1a3ad851b0861257a0), [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6), [`0212f80`](https://github.com/doctor-school/ds-platform/commit/0212f80678da2fb087688192404cf0c5447f1521), [`d8ab3cf`](https://github.com/doctor-school/ds-platform/commit/d8ab3cfd6532eec4e41db63a5953a4d114c50d82), [`c8c05f2`](https://github.com/doctor-school/ds-platform/commit/c8c05f2845da1edaf3376eeda5a8c0fa103ad8b7), [`ee5f0d5`](https://github.com/doctor-school/ds-platform/commit/ee5f0d5cc4b86a1e6dc45722ff88cc03cf690dd5), [`fb38777`](https://github.com/doctor-school/ds-platform/commit/fb387779501473a8c19f1aaf19272b4b4bc3962e), [`7ac7bd1`](https://github.com/doctor-school/ds-platform/commit/7ac7bd1567b47af7d321d87b94a68eb171e2598b), [`0d505a0`](https://github.com/doctor-school/ds-platform/commit/0d505a0452c2579719f4d106978ec4504e6f553f), [`7ce803d`](https://github.com/doctor-school/ds-platform/commit/7ce803d52e9f4dd7df9f71d19d0e912030205174), [`95f8ef7`](https://github.com/doctor-school/ds-platform/commit/95f8ef7a0c9d1a2be9e0d2f530b6c2ad3452e27e), [`d67683f`](https://github.com/doctor-school/ds-platform/commit/d67683f69b9df535d13e9735e2931c1647d18e7f), [`b8e3b43`](https://github.com/doctor-school/ds-platform/commit/b8e3b4300efab5408ebccc70f9b6affdfe6e2eca), [`b35d573`](https://github.com/doctor-school/ds-platform/commit/b35d573a0e9e15c315cf9f8e0c641c5917f9a29f), [`c0c5ca6`](https://github.com/doctor-school/ds-platform/commit/c0c5ca67601210283e4ca28d6619e881196ddcd5), [`1d044ef`](https://github.com/doctor-school/ds-platform/commit/1d044eff367955f42e720b8daede06456f7edafe), [`b4ef887`](https://github.com/doctor-school/ds-platform/commit/b4ef8870accda653433603550d8d4c1a3ccc91d8), [`83a6ac3`](https://github.com/doctor-school/ds-platform/commit/83a6ac363ff91b430a20dcff73b7032f74c22e80), [`93def2c`](https://github.com/doctor-school/ds-platform/commit/93def2ccacfc1543efac5bfa68d4f173110f2754), [`46d306f`](https://github.com/doctor-school/ds-platform/commit/46d306fe67fe63de6527ce6aed9eae7f6545c491), [`826cc75`](https://github.com/doctor-school/ds-platform/commit/826cc75e7b75a785dcd8f88652baf77ccd209bcb), [`84f9123`](https://github.com/doctor-school/ds-platform/commit/84f9123b525232a3e028e0acaf2979adeb078c79), [`4e438b3`](https://github.com/doctor-school/ds-platform/commit/4e438b35bd1ab456f7e0a33dc16a139521ee2ce0), [`55054a8`](https://github.com/doctor-school/ds-platform/commit/55054a8ee23840025ee7bc75cd0bf5da0139df63), [`9843583`](https://github.com/doctor-school/ds-platform/commit/98435837f4af21a6a4bd8432e85fef8e2284fc00), [`b786f15`](https://github.com/doctor-school/ds-platform/commit/b786f1510cb9b47fb8c03593d0ce49b60da953b4), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`a130564`](https://github.com/doctor-school/ds-platform/commit/a1305649303530f120c97ab77f0589bce0b8ecad), [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055), [`0387fbe`](https://github.com/doctor-school/ds-platform/commit/0387fbeb2e073e0eed2399531e046462ce0f6629), [`0165568`](https://github.com/doctor-school/ds-platform/commit/01655687edcec8436f0bfe39907d9f592da49c7a), [`d47dab4`](https://github.com/doctor-school/ds-platform/commit/d47dab4959aa16ccdb711e577707f24f933c7fe9), [`e029ee1`](https://github.com/doctor-school/ds-platform/commit/e029ee1295f9d27be72f4c4982d037b80e9f7e16), [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d), [`cc92f0e`](https://github.com/doctor-school/ds-platform/commit/cc92f0ea2b9f0f10672a00a232413a33a2f027cf), [`c926824`](https://github.com/doctor-school/ds-platform/commit/c926824c5c7de6847ba23b47d9ce2f0ec70852ef), [`f056564`](https://github.com/doctor-school/ds-platform/commit/f0565641447e7d51af8818b167d616e874420df6), [`423ea8e`](https://github.com/doctor-school/ds-platform/commit/423ea8ed3459fa6c8f1e2f47ba5b7f6850a2f4e2), [`18010a5`](https://github.com/doctor-school/ds-platform/commit/18010a5c55d7463f7bc71918f6bc4438d1cc7967), [`1414aa6`](https://github.com/doctor-school/ds-platform/commit/1414aa60bc31765a8ef3900653b65e8a3b2e4efb), [`a131d18`](https://github.com/doctor-school/ds-platform/commit/a131d18bd386f04e261cf7ae65f748578ce1ffe1), [`07c580f`](https://github.com/doctor-school/ds-platform/commit/07c580ffb677467a9e9cc3954a13524f55ff0c81), [`1ecd8d7`](https://github.com/doctor-school/ds-platform/commit/1ecd8d742da488cb36a8ee9ae6375ec2b961bc81), [`a87b36f`](https://github.com/doctor-school/ds-platform/commit/a87b36f47dede4e9c7ebb2509d4a8a11a2e0c695), [`b5a8ead`](https://github.com/doctor-school/ds-platform/commit/b5a8eadc11e92de4c6ee048527173f8d8fb51d73), [`5989849`](https://github.com/doctor-school/ds-platform/commit/59898495b4092111a9f2b19f66b506fde7e154ce), [`fa9238d`](https://github.com/doctor-school/ds-platform/commit/fa9238df95f2a1917f49a3f88645c44a765374e2), [`35c640c`](https://github.com/doctor-school/ds-platform/commit/35c640c64547c9963608fa361514a5e15c1c1f35), [`eaf07a6`](https://github.com/doctor-school/ds-platform/commit/eaf07a6fbb742a2bcf3a446da59a1ccab8d96942), [`3c6335f`](https://github.com/doctor-school/ds-platform/commit/3c6335f0830d8ca0762028005697f765dd07fe06), [`ba703cf`](https://github.com/doctor-school/ds-platform/commit/ba703cfbd495ad3b732f43a68ca87fc796ad64f4), [`2d53b9c`](https://github.com/doctor-school/ds-platform/commit/2d53b9ce24edcfdd5232b687f9a378bab8678fde), [`3c48092`](https://github.com/doctor-school/ds-platform/commit/3c48092b9728e1bc5e1ef18c27d1f76c1ee50a4f), [`95a69d9`](https://github.com/doctor-school/ds-platform/commit/95a69d9992029d0b1fbae6e41888d733d11372c0), [`ca9a3e4`](https://github.com/doctor-school/ds-platform/commit/ca9a3e4a643428296f1e9dc5396f53e29881722f), [`ed94b36`](https://github.com/doctor-school/ds-platform/commit/ed94b36260d4ef98d16a9d8f0f1e1bdbd33c8449), [`dbc5624`](https://github.com/doctor-school/ds-platform/commit/dbc5624ef3cacf00d7fb60119f5045248fe22299), [`87e7143`](https://github.com/doctor-school/ds-platform/commit/87e7143dd89b7d6d9942f7008f92c64899dd8431), [`1853c46`](https://github.com/doctor-school/ds-platform/commit/1853c46b619aa78d69e4da96c6d5e1a7a02d517d), [`b7e535c`](https://github.com/doctor-school/ds-platform/commit/b7e535c34ce4bbd750c5167f750c3e88dd7b381d), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`096f73f`](https://github.com/doctor-school/ds-platform/commit/096f73ff412db2ac636cd04cb624209e7613da93), [`b1e5396`](https://github.com/doctor-school/ds-platform/commit/b1e5396f7a3516895a1e1dcd10a7fd62090d9f61), [`a4c37d2`](https://github.com/doctor-school/ds-platform/commit/a4c37d24812727cbfad64cd969446b0ee234848a), [`e26551d`](https://github.com/doctor-school/ds-platform/commit/e26551d777b683079f7dbed7f68e9ab8475a4508), [`7bb7040`](https://github.com/doctor-school/ds-platform/commit/7bb7040046f9ee2f2f4f0b3c007918bc9d2cba84), [`3ae7607`](https://github.com/doctor-school/ds-platform/commit/3ae7607a52c1143dcd1fae78b854ce627cf94b6b), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`1d53550`](https://github.com/doctor-school/ds-platform/commit/1d535508dc5f0bcb0b82964b12ecc1f74d58b52a), [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd), [`0f0ad57`](https://github.com/doctor-school/ds-platform/commit/0f0ad57d1e3223ab7124ff38b1363be43eb579d2), [`2680028`](https://github.com/doctor-school/ds-platform/commit/26800282aa5c1ec2e30bc099b836f8aab06b9c18), [`103c74d`](https://github.com/doctor-school/ds-platform/commit/103c74deb7f6e51c0467c520ebfd1813272000bb), [`5912916`](https://github.com/doctor-school/ds-platform/commit/5912916deaab5efea847a94fada3f0ea232634b1), [`972ccca`](https://github.com/doctor-school/ds-platform/commit/972ccca5d12e9bbe83f2be7c0c4ca90aa9401e9e)]:
  - @ds/schemas@7.0.0

## 5.4.0

### Minor Changes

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

- [#1914](https://github.com/doctor-school/ds-platform/pull/1914) [`7aba7ae`](https://github.com/doctor-school/ds-platform/commit/7aba7aef5843d34245b07b7fd52b021ff297eaa8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Shared `AuthShell` block: the canvas auth frame (brand panel over `AuthLayout`) is one canonical implementation both storefronts project

  `apps/portal` and `apps/doctor` each carried their own copy of the same three-zone brand panel, and the two had drifted apart on headline scale and on the panel mark's alignment. The frame now lives once in `@ds/design-system/blocks` as `<AuthShell>`, built from the canvas (`design-source/auth.dc.html`): the mark pinned top-left, the value prop centred in the remaining space, the panel's footer line, and the 021 return-context swap that also widens the split. Both apps keep a thin projection holding only what the package refuses to hold — brand assets, localized copy, and app policy (the portal's authenticated-redirect guard and its SmartCaptcha disclosure). Academy's auth panel converges onto the canvas typography and mark alignment; behaviour is unchanged on both sides.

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

- [#1942](https://github.com/doctor-school/ds-platform/pull/1942) [`f93d81c`](https://github.com/doctor-school/ds-platform/commit/f93d81c444ebf021f0562c18e8b76b3dc4354bd2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-6 — the «Идёт сейчас» block above the doctor events feed, server-resolved and self-clearing

  A running эфир no longer hides below the feed horizon: `GET /v1/storefront/doctor/events/live` answers the one targeted live event (earliest `startsAt` when several run at once) or `null`, and the doctor storefront renders the strip above the feed. Liveness and entry policy stay where they already live — 006's lifecycle state through `RoomService`, registration through `ParticipationService` — so a registered doctor's action opens the room and everyone else's opens the event page; the client never derives liveness from a start time. The strip itself is a shared block, `@ds/design-system/blocks` `LiveEventStrip`, built from the canvas, and it clears itself on a bounded 30-second refresh (`DOCTOR_EVENTS_LIVE_REFRESH_SECONDS`) rather than on a reload, while a failed poll keeps the last known strip.

- [#1876](https://github.com/doctor-school/ds-platform/pull/1876) [`e926d75`](https://github.com/doctor-school/ds-platform/commit/e926d75c9c71037687fc25de37e41539a3ba3d6d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 §6.1 / 006 EARS-2 ([#1722](https://github.com/doctor-school/ds-platform/issues/1722) slice 3) — the doctor storefront mounts the shared live room at `/events/:slug/room`.

  The room is the same `@ds/room` unit the Academy runs, not a second implementation: this host adds only its session forward, its own upstream base, its own route table (all three refusal branches stay on doctor.school — this host has no login route) and its own RU copy. The route lives in a new `(room)` group so it renders outside the 017 storefront chrome.

  The api's doctor route table now resolves `roomPath`, so a registered doctor on a live event gets `enter-room` with a real target on doctor.school instead of the `href: null` it carried while the route did not exist.

  020 EARS-7 is now delivered whole: the participation CTA carries `presenceCount` — the live count of colleagues already in the room — on `enter-room` and `null` on every other action, read from the SAME distinct-doctor aggregate and the SAME config-derived freshness window the 006 room grant uses. The shared `EventSignupCard` renders it as one plain-RU line («В эфире уже N коллег», correct plural forms), so both storefronts gain it at once.

  The doctor room header now carries the EARS-15 initials avatar (initials from the doctor's real saved display name only), and the room's `register` refusal carries `?from=room` like the Academy's.

  The design system gains the header chip both storefronts wear, so neither host declares it: a new `header` variant on the `Avatar` primitive (the canvas white-on-navy chip — white square, navy ink in both themes, offset `shadow-header-chip` cast, static because the doctor chip is not a link) and a new `@ds/design-system/header-chip` entry point exporting `HEADER_CHIP_SURFACE` (the one surface constant both compose) plus `HEADER_CHIP_BASE` (that surface with the neo-brutalist press chain, for interactive chips). The Academy's profile chip and its shell «Войти» chip now IMPORT `HEADER_CHIP_BASE` instead of declaring it, so the two rooms cannot drift.

  The CTA's `presenceCount` now counts COLLEAGUES: the requesting doctor's own live presence is excluded, because the line reads «В эфире уже N коллег». The 006 in-room header count is unchanged — there the number is the room population and correctly includes the viewer.

- [#2008](https://github.com/doctor-school/ds-platform/pull/2008) [`06209df`](https://github.com/doctor-school/ds-platform/commit/06209df8a40e21749ebfac76cc118e65934e2c84) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 028 EARS-2,3,4,5 — the Academy host gains «Документы и контакты» (`/documents`) and the document route `/documents/[slug]`, both thin projections of the shared legal-document blocks: one policy row, the support mailbox with its channel chips and caption, and the operator requisites line. The design system gains the standalone `LegalDocumentList` export the index composes, alongside the `LegalDocument` block that already used it internally.

- [#1816](https://github.com/doctor-school/ds-platform/pull/1816) [`6484a11`](https://github.com/doctor-school/ds-platform/commit/6484a11ff00db3e4ced30227c64ed5b251bf5c4d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-1: event-page composition blocks (EventPageShell/Hero, EventSignupCard,
  EventSpeakerCard, EventFormatBlock) from the variant-А canvas. The composed
  event page becomes one canonical unit in `@ds/design-system` that both
  storefronts mount, instead of a host-local composition in `apps/portal`. The
  sign-up card renders the server-resolved `ParticipationCta` policy object
  verbatim and computes no eligibility client-side; `EventFormatBlock` covers the
  online format only, with offline and hybrid tracked at [#1771](https://github.com/doctor-school/ds-platform/issues/1771).

- [#1993](https://github.com/doctor-school/ds-platform/pull/1993) [`a846acd`](https://github.com/doctor-school/ds-platform/commit/a846acd36863bcd6b6ad0c6aad5ba477e6f6c839) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 028 EARS-7,11,14 — shared legal-document reading surface. Adds the `LegalDocument`
  block (hero poster, one-source table of contents, Markdown body, «Другие документы»
  catalogue, four `state` values inside one shell), the `ContactChip` primitive, the
  `parseLegalDocument` Markdown helper, the `updated` («обновлено») `Badge` variant, and
  the `loading` / `error` / `not-found` `EmptyState` variants. Additive only — existing
  `Badge` and `EmptyState` variants are unchanged.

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

- [#1717](https://github.com/doctor-school/ds-platform/pull/1717) [`9ea994f`](https://github.com/doctor-school/ds-platform/commit/9ea994fb52a731be7a183181f8753367386de3bf) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add `EventsFilter` (019 EARS-7) — the one shared events facet panel, exported from `@ds/design-system/blocks` and `@ds/design-system/events-filter`. It carries the full REQ-138 facet set (format, kind, specialty defaulting to «моя и смежные», city for offline events, «только с НМО», «бесплатно по Pul», name search), keeps every applied facet visible as a removable chip with a working reset and a stated applied count, and declares the three D-1 fill states (`wave-1` / `intermediate` / `full`) so a consumer mounting fewer facets breaks neither the panel nor the host grid. Presentational by contract: values in, the next `AppliedFacets` out — the URL/query codec stays a separate unit.

- [#1982](https://github.com/doctor-school/ds-platform/pull/1982) [`0e0f1cf`](https://github.com/doctor-school/ds-platform/commit/0e0f1cf895748b9185ab44e5055044ba36a37a57) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `InputOTPSlot` no longer carries a CSS `uppercase` transform. The alphanumeric `OtpField` already uppercases the value in JS, so the transform only risked showing a character the field had not actually stored — LD-9 of the 021 spec forbids a display-only case transform on the code field. Rendering is unchanged for both the alphanumeric and the digits variants, and an RTL assertion now pins the absence of the class.

- [#1957](https://github.com/doctor-school/ds-platform/pull/1957) [`bf0c6d8`](https://github.com/doctor-school/ds-platform/commit/bf0c6d8b2afebfe00ebe879da0aada0a1c631c3f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-38 — `<PasswordField>` gains a show-password toggle: a real keyboard-operable button inside the field (`aria-pressed`, `aria-controls`, localized accessible name, RU defaults overridable via the new `revealLabels` prop), masked by default, per-instance state that never persists across a page load, with the value and caret preserved across the swap. Adds an optional `placeholder` prop, and threads the toggle copy through `LoginCard` (`copy.password.reveal`) and `PasswordRecoveryCard` (`copy.complete.passwordReveal`).

- [#1858](https://github.com/doctor-school/ds-platform/pull/1858) [`8f5ea39`](https://github.com/doctor-school/ds-platform/commit/8f5ea39ead9446fef812425d5f4e3ae9bd723495) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-8 — new `RecordingSpoiler` block (`@ds/design-system/recording-spoiler`): the «Смотреть оригинал трансляции» disclosure that carries an event's secondary recording cut under the main player. Native `<details>/<summary>` so keyboard operation and the expanded/collapsed a11y state come from the platform; the body is mounted only while open, so a provider frame inside it is never fetched for a collapsed spoiler.

- [#1902](https://github.com/doctor-school/ds-platform/pull/1902) [`29aca1e`](https://github.com/doctor-school/ds-platform/commit/29aca1efe2e468cd5ab02ea87176e5e64ea2c3c6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1666](https://github.com/doctor-school/ds-platform/issues/1666) slice B — `PasswordRecoveryCard` and `EmailConfirmCard` join the blocks
  tier, so password recovery and post-registration email confirmation each have
  ONE canonical implementation both storefronts project (AGENTS.md §6 cross-front
  capability reuse, ADR-0013 A1). Both compositions were lifted verbatim out of the
  portal `/reset` and `/verify` pages — same elements, order, classes, test ids,
  aria and state presentation — with the app glue replaced by props: copy, the
  validation resolvers, BFF transport, the enumeration-safe outcome mapping, the
  bot-protection element and routing all stay host-supplied. The portal pages are
  now thin host projections; no rendered output changes.

- [#1983](https://github.com/doctor-school/ds-platform/pull/1983) [`6ac683b`](https://github.com/doctor-school/ds-platform/commit/6ac683b8bf94663a55cb6dbab542aa851220bba5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `<RegisterCard>` — the ONE canonical registration composition both storefronts mount (021 EARS-5/12, 003 EARS-16/17). The block owns the structure the Academy `/register` and the doctor storefront door must not drift apart on: the two consent tiers told apart by their rendering (F-021-1 «вариант Б» — access conditions framed above the submit, the optional marketing opt-in outside that frame below it), the stated reason beside a disabled submit, and the challenge and command statements held apart at form level. Copy, the consent read model, validation messages and transport stay host-side.

  Both registration screens are now thin projections over that block instead of screen-local compositions. The Academy `/register` render is unchanged — its consent statement keeps its shipped position under the credentials (`belowFieldsSlot`), its submit group keeps the challenge → statement → button order (`submitBlock="error-first"`) and its row rhythm (`spacing="sm"`). One deliberate render delta on the doctor side: the two form-level statements move from screen-local styling to the canonical `<FormError>` (`role="alert"` and both testids kept).

  The block also carries the 003 EARS-38 show-password labels down to `<PasswordField>` (`copy.passwordRevealLabels`), so the reveal control [#1663](https://github.com/doctor-school/ds-platform/issues/1663) shipped reaches both doors through the shared field rather than a per-host copy.

- [#1990](https://github.com/doctor-school/ds-platform/pull/1990) [`b6f0fcd`](https://github.com/doctor-school/ds-platform/commit/b6f0fcde0872ac1c9517498cfb101cac3c42fd09) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-10 — a confirmed doctor lands on the return target they came from, with the personal cabinet as the secondary action.

  New shared block `RegistrationSuccessCard` (`@ds/design-system/blocks`, composed only from `AuthCard` / `Button` / `Alert`): the post-confirmation success screen with a promise/fact points line, an optional profile-motivation line, an optional degraded-landing reason row (`role="status"`) and a ranked primary/secondary action pair.

  `apps/doctor` submits the emailed code to the single storefront command `POST /v1/storefront/doctor/confirm` (which verifies the code and decides the landing in one round trip) instead of the generic `/v1/auth/verify`, and replaces the confirm card with that block. The primary action is the server's `primaryAction.href` when the carried return target is still live or was degraded to the nearest honest destination (`ended` / `full` / `unpublished` / `missing`, each stated in RU above the actions); with nothing carried it is the LD-4 landing the register page computed from the specialty read. `/account` is always secondary, never the default. While the API returns `credited: null` the points line reads as the pending promise it is — no amount, no ledger link — and the profile-motivation line is absent until `profileCompletion` carries a string.

- [#1832](https://github.com/doctor-school/ds-platform/pull/1832) [`439e749`](https://github.com/doctor-school/ds-platform/commit/439e74902873f9c3bb0900e73ad393f7c192be1e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-1: one shared event page on both storefronts (doctor `/events/[slug]`, academy `/webinars/[slug]`)

- [#1850](https://github.com/doctor-school/ds-platform/pull/1850) [`dad13c3`](https://github.com/doctor-school/ds-platform/commit/dad13c3628625ef2ac5b67bcb4cc144b299ebb71) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-2 slice 1 — the registration-free decision set. The public event read
  now carries `links: AroundEvent` (school / speaker pages / community), resolved
  per host by one shared resolver from a route table each storefront owns; a
  destination that does not exist has no key at all, so the page renders plain
  text rather than a dead link. The «Программа» section now always renders — the
  PDF download when one is attached, and otherwise an honest lifecycle-specific
  statement instead of an omitted block. «О чём событие», «Программа» and the hero
  kicker move out of the two host routes into shared `@ds/design-system` blocks.

- [#1889](https://github.com/doctor-school/ds-platform/pull/1889) [`dfe3a50`](https://github.com/doctor-school/ds-platform/commit/dfe3a5098073a4d57d4656d21dd8e5b801748970) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the `LoginCard` block to `@ds/design-system/blocks` — the whole sign-in
  composition (AuthCard frame, password / one-time-code tabs, both forms, and the
  code-entry stage on `OtpFocusScreen`) as one canonical unit both storefronts
  project. The portal `/login` page becomes a thin projection that supplies copy,
  resolvers, transport and routing; no visible change.

- [#1711](https://github.com/doctor-school/ds-platform/pull/1711) [`c734f7b`](https://github.com/doctor-school/ds-platform/commit/c734f7b8df04c6514550da38894ffd681f702f86) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-2 — widen the shared `WebinarCard` to the full doctor-feed vocabulary, built strictly to the approved canvas (`design-source/doctor-events.dc.html`). The format/kind reads from the time-plate kicker («Вебинар», «Разбор», «Doctor Club», «Подкаст», «Конгресс»), and the card's ONE chip row carries the venue with the offline city, НМО, the cost in Pul (a zero cost renders «бесплатно для врача», never a rouble string), the sign-up count in every card state, and the remaining seats — zero seats re-wording that chip to «мест не осталось». A congress date span rides the time-plate sub-label. The format is pure catalog copy, so the primitive holds no format union and takes no dependency on the read contract; `@ds/schemas` gains `DoctorEventFormatSchema` / `DoctorEventCardSchema` as the SoT of that vocabulary and of the card payload. All additive — existing 004/006/014 callers are unchanged.

- [#1737](https://github.com/doctor-school/ds-platform/pull/1737) [`222667b`](https://github.com/doctor-school/ds-platform/commit/222667baccba9cfcf0b7671a582f68127db4c99c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-2 — the registration surface shows the doctor what they will return to.

  A doctor who arrives from a content gate (`/register?from=<event>`) now sees that эфир in the left half of the auth split, rendered through the one shared `WebinarCard` unit, and as the background plate above the form on a phone. The card carries no control that navigates back out of the form: `WebinarCard` gains a `navigable` prop whose `false` reading renders the card as a pure context plate — plain title, no CTA, no link or button anywhere in its subtree. With no resolvable return context nothing is rendered in its place.

### Patch Changes

- [#1884](https://github.com/doctor-school/ds-platform/pull/1884) [`bd198c3`](https://github.com/doctor-school/ds-platform/commit/bd198c33d326750623b73ecea4e9cd6239abab32) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Admin expert / project / partner detail screens fit a 390px phone viewport: the heading and the status badge stack below `sm` (the [#1387](https://github.com/doctor-school/ds-platform/issues/1387)/[#1399](https://github.com/doctor-school/ds-platform/issues/1399) pattern) and the heading wraps instead of widening its flex line. The `FormDerivedNote` block breaks its derived value, so a long public link no longer pushes the page fold on a phone.

- [#1891](https://github.com/doctor-school/ds-platform/pull/1891) [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Combobox: key cmdk items by the option `value` instead of the label, carrying the label as a search keyword. Two options sharing a label (two experts with the same printed name) no longer highlight together on hover or keyboard, and selecting one commits its own value. Fixes the Stage-B defect reported on [#1607](https://github.com/doctor-school/ds-platform/issues/1607) in the «Привязать эксперта к мероприятию» dialog.

- [#1891](https://github.com/doctor-school/ds-platform/pull/1891) [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-24 — `eventSpeakerCards` follows the narrowed projection: the speaker
  union now has exactly one arm (`source: "expert"`), so every card carries an
  expert identity — the href is looked up by `expertSlug` unconditionally and the
  legacy branch that suppressed the role kicker is dead code and removed. The
  block's own exported props are unchanged; only the input type it consumes from
  `@ds/schemas` narrowed.

- [#1906](https://github.com/doctor-school/ds-platform/pull/1906) [`ec001b1`](https://github.com/doctor-school/ds-platform/commit/ec001b1c6cce81169ef056c3c09dffec5df3460b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 004 — the event hero keeps a phone viewport from scrolling sideways.
  `EventPageHero`'s title column carries `min-w-0` so the status plate wraps
  BELOW the title on a narrow screen instead of being pushed off the right edge.
  The column could then be narrower than a single long Russian word
  («коморбидность», «инсулинотерапия»), whose overflow spilled past the hero and
  gave the whole document a horizontal scroll (measured on the dev stand:
  `in_archive` 5 px at 360 px, 45 px at 320 px; `ended` 11 px at 320 px).
  `break-words` on the column — inherited by the kicker, the h1 and the date line
  — breaks the word at the measure instead. The plate keeps its canvas geometry
  (`flex-none`, `rotate-3`, top-right above the `layout` breakpoint) and no
  lifecycle label is special-cased.
- Updated dependencies [[`98d9509`](https://github.com/doctor-school/ds-platform/commit/98d9509a65216edfd8d6c99a9074b82d011e4cd9), [`f93d81c`](https://github.com/doctor-school/ds-platform/commit/f93d81c444ebf021f0562c18e8b76b3dc4354bd2), [`e926d75`](https://github.com/doctor-school/ds-platform/commit/e926d75c9c71037687fc25de37e41539a3ba3d6d), [`654f3ba`](https://github.com/doctor-school/ds-platform/commit/654f3baaf2dd8772de1820e2199baa982d539102), [`8c54c06`](https://github.com/doctor-school/ds-platform/commit/8c54c06f7f4ce452eb2665d4680d1ce80fe87ad1), [`04fa58f`](https://github.com/doctor-school/ds-platform/commit/04fa58f9dcbbc0131e30bdb3cd0bb52413c05d9d), [`d565d04`](https://github.com/doctor-school/ds-platform/commit/d565d049c4597b7ab2e30d34ec673f110abcfaf7), [`d32a070`](https://github.com/doctor-school/ds-platform/commit/d32a07089ea8b9c36f8cb085cc610d238042a70e), [`e6f4eba`](https://github.com/doctor-school/ds-platform/commit/e6f4eba29b04faac067a62ad4ce9b7fcdb09cb32), [`57ef112`](https://github.com/doctor-school/ds-platform/commit/57ef11212e6cab3c3dde3029775688ff9cc74ed4), [`d04e10a`](https://github.com/doctor-school/ds-platform/commit/d04e10a0c24dce99c573cc33862e8ef8bc64e823), [`71f382c`](https://github.com/doctor-school/ds-platform/commit/71f382ce9b17e97ad947da94773143c378f9179e), [`0e0f1cf`](https://github.com/doctor-school/ds-platform/commit/0e0f1cf895748b9185ab44e5055044ba36a37a57), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`5a8e03f`](https://github.com/doctor-school/ds-platform/commit/5a8e03f0746ffcc3b8fb7260d906785f4b7b9a0e), [`cdd7b52`](https://github.com/doctor-school/ds-platform/commit/cdd7b52c9c64d27c976c08f4060b64f0c54830bd), [`dad13c3`](https://github.com/doctor-school/ds-platform/commit/dad13c3628625ef2ac5b67bcb4cc144b299ebb71), [`836cad8`](https://github.com/doctor-school/ds-platform/commit/836cad87fd5691ddfbcea3614cf1c3df4ca6b321), [`c734f7b`](https://github.com/doctor-school/ds-platform/commit/c734f7b8df04c6514550da38894ffd681f702f86), [`68ba282`](https://github.com/doctor-school/ds-platform/commit/68ba2821bfede1afd2d10cef8e62974450e2c889)]:
  - @ds/schemas@6.0.0

## 5.3.0

### Minor Changes

- [#1684](https://github.com/doctor-school/ds-platform/pull/1684) [`77d8a33`](https://github.com/doctor-school/ds-platform/commit/77d8a3369f6e5fb0cd4d8e6d2df692367d76c793) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Publicly readable post-live event page: `GET /v1/public/events/:idOrSlug` now carries the source-free recording projection (`state`, `primaryKind`, `secondaryKind`, `posterUrl`, `expectedBy`) and the portal event page renders the recording signal on an ended event — a `success` badge in the hero plus the kind/duration meta — while an archived event keeps its «в архиве» notice untouched (014 EARS-4). Adds a `success` variant to the design-system `Badge` primitive.

- [#1697](https://github.com/doctor-school/ds-platform/pull/1697) [`e987b7c`](https://github.com/doctor-school/ds-platform/commit/e987b7cb853b614bef9f901b9dba7adfd3db233b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-7 — the «запись готовится» plaque and an honest player failure boundary. An ended event whose recording is not published yet now shows the plaque in the player position, carrying the operator's own readiness day («до 18 июля», year appended across a year boundary) or an honest date-free line when no day was committed; it clears itself the moment something is published, because it derives purely from the recording projection state on a per-request render. Adds the `WebinarRecordingPlaque` design-system primitive. Also adds the portal's recording-player failure boundary: an embed that errors or delivers nothing within 12s is replaced by an explicit «Запись временно недоступна» message plus a retry that re-creates the frame — no silent dead or forever-spinning player. The boundary component is mounted by the player slice ([#1343](https://github.com/doctor-school/ds-platform/issues/1343)).

### Patch Changes

- Updated dependencies [[`f8cb3f9`](https://github.com/doctor-school/ds-platform/commit/f8cb3f93c6c2512433a5840afcbdbbb0ef28a712), [`ea28861`](https://github.com/doctor-school/ds-platform/commit/ea2886168662925eb58ad522633e4a9f2bca40da)]:
  - @ds/schemas@5.0.0

## 5.2.0

### Minor Changes

- [#1582](https://github.com/doctor-school/ds-platform/pull/1582) [`de51447`](https://github.com/doctor-school/ds-platform/commit/de5144764860d6e3c009330d7ea4d667316be367) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the admin block tier to `@ds/design-system`: `data-table` (two-line record rows on desktop, stacked record cards under 768px, optional whole-row activation with an owner-approved `tint-pressed` state), `filter-bar` (instant/debounced apply with removable chips), `combobox` (closed RU vocabulary with per-option explanations), the form section family (`FormSection`/`FormFieldGroup`/`FormSeparator`/`FormActions`/`FormDerivedNote`), `pagination` (numbered pages) and `empty-state` (no-data vs no-results variants). All adopted from the committable registry whitelist and re-skinned to tokens.

- [#1651](https://github.com/doctor-school/ds-platform/pull/1651) [`1ec641e`](https://github.com/doctor-school/ds-platform/commit/1ec641e59b849a2e728c4bdbfdf7486a31fd6825) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Give cursor-paged feeds an honest paging control. `<Pagination>` gains an additive `mode="cursor"` shape — «Назад» / current page / «Вперёд», rendered only where a page actually exists — alongside the unchanged default numbered mode, and `<EventList>` passes it through (`paginationMode="cursor"` with `hasPrevious` / `hasNext`). The portal's webinar archive, a cursor feed with no knowable total, stops fabricating a page count and rendering page numbers that did nothing when clicked; its `?cursorTrail=` is now a bounded window of the cursors «Назад» can use instead of growing with every page forward.

- [#1625](https://github.com/doctor-school/ds-platform/pull/1625) [`89e24a2`](https://github.com/doctor-school/ds-platform/commit/89e24a2b49f59887977271210b7ea5b333e339ad) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the shared, controlled `EventList` and the Academy `/webinars` upcoming/past tabs. The public event feed now exposes an opaque cursor page with tab counts; ended events are newest-first and carry the canonical batch-resolved recording state. Academy keeps URL state for tabs, facets, cursor/page and week/month view while preserving its registered-event overlay.

### Patch Changes

- [#1675](https://github.com/doctor-school/ds-platform/pull/1675) [`dc0fcf9`](https://github.com/doctor-school/ds-platform/commit/dc0fcf9f5c7ef1569003552b244be654229c9f06) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Tabs: the segment strip scrolls itself instead of the page when its segments no longer fit. A five-segment RU tab bar has a min-content width `flex-1` cannot shrink past, so on a phone-width admin detail screen that width landed on the document and the page side-scrolled by 149px at 390px. At every width where the segments already fit the render is unchanged. Because a scroll container clips outer box-shadows on its children, the segment's keyboard-focus ring is now the inset `shadow-focus-inset` token — same 3px blue.300 @ 50%, drawn inside the segment edge, fully visible at every width and scroll offset.
- Updated dependencies [[`3833f11`](https://github.com/doctor-school/ds-platform/commit/3833f1177f9fc93d47cdc75469582069a0eb9a4b), [`3a13d7c`](https://github.com/doctor-school/ds-platform/commit/3a13d7cca9ec57062a8c102ef811471a7eb86651), [`89e24a2`](https://github.com/doctor-school/ds-platform/commit/89e24a2b49f59887977271210b7ea5b333e339ad), [`e1b771f`](https://github.com/doctor-school/ds-platform/commit/e1b771fdeddc55990c67a5f903aba280d7d174b4), [`2d76e79`](https://github.com/doctor-school/ds-platform/commit/2d76e794ab7ef5d6ea937f2755d9819ef833042e), [`16dfd8b`](https://github.com/doctor-school/ds-platform/commit/16dfd8bb0388caff1a91032ee44d6c3ade0528ad), [`2883a90`](https://github.com/doctor-school/ds-platform/commit/2883a90d978fe1aa51edcb409ef9984fabdc585e), [`f9b61ce`](https://github.com/doctor-school/ds-platform/commit/f9b61ce678f906c31abcba507f3eff8e639e2c54), [`ba859b3`](https://github.com/doctor-school/ds-platform/commit/ba859b3d90fe7a9436dd677f92045ccbd79e8dbb), [`9ee8b78`](https://github.com/doctor-school/ds-platform/commit/9ee8b78b7b3c575a5cf8ae425517040baaaf8cae), [`b1533e3`](https://github.com/doctor-school/ds-platform/commit/b1533e318780e09c96689bb7de54283bf09c0e69)]:
  - @ds/schemas@4.0.0

## 5.1.3

### Patch Changes

- Updated dependencies [[`efb730f`](https://github.com/doctor-school/ds-platform/commit/efb730f3fce255c9cbd9eee0de7cfd4ac4791d13), [`d2237c2`](https://github.com/doctor-school/ds-platform/commit/d2237c2f75e308574a7e6f1b01f8b3c1fa265a5c)]:
  - @ds/schemas@3.4.0

## 5.1.2

### Patch Changes

- Updated dependencies [[`f1a6062`](https://github.com/doctor-school/ds-platform/commit/f1a606231c5c3c5ead47465023db479fb4d3b416)]:
  - @ds/schemas@3.3.0

## 5.1.1

### Patch Changes

- Updated dependencies [[`f81468d`](https://github.com/doctor-school/ds-platform/commit/f81468d52165898f8c7b1f0de553917f4d0ed18b), [`2226016`](https://github.com/doctor-school/ds-platform/commit/222601672d17079eb06914a34dd894b6993dc4c3), [`d388a70`](https://github.com/doctor-school/ds-platform/commit/d388a70455b8c04eb9fe69fbb534da2765fe25a5)]:
  - @ds/schemas@3.2.0

## 5.1.0

### Minor Changes

- [#1381](https://github.com/doctor-school/ds-platform/pull/1381) [`1789e78`](https://github.com/doctor-school/ds-platform/commit/1789e785c2e129a8876389215cf67e9a8d72bb63) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-1..2: retained event recordings — attach, publish, unpublish, retire and restore a recording on its own lifecycle, independent of the event's; the admin event detail becomes tabbed and gains a «Записи» tab plus the «запись ожидается к» readiness date; `@ds/design-system` gains the `Dialog` / `AlertDialog` element class.

### Patch Changes

- Updated dependencies [[`f17dca0`](https://github.com/doctor-school/ds-platform/commit/f17dca0366368a3b59dedb6e8c7aa604081eaca5), [`1789e78`](https://github.com/doctor-school/ds-platform/commit/1789e785c2e129a8876389215cf67e9a8d72bb63)]:
  - @ds/schemas@3.1.0

## 5.0.0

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

### Patch Changes

- Updated dependencies [[`74a1731`](https://github.com/doctor-school/ds-platform/commit/74a173134347ad1bafad8b54e3e16d62a4d8ec33), [`717921a`](https://github.com/doctor-school/ds-platform/commit/717921ab7da5745cff5f833bbbc049736b6a96d3)]:
  - @ds/schemas@3.0.0

## 4.2.0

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

## 4.1.0

### Minor Changes

- [#1318](https://github.com/doctor-school/ds-platform/pull/1318) [`e556fbf`](https://github.com/doctor-school/ds-platform/commit/e556fbfd119d19f5940a5f4dc83aec0501359cd7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the token-only native select, accessible long-form error summary, and
  surface-safe on-primary form, link, checkbox, and button contracts.

## 4.0.2

### Patch Changes

- Updated dependencies [[`823f0d3`](https://github.com/doctor-school/ds-platform/commit/823f0d319994754e6eb24092508ff5c76189cb88), [`d6b365f`](https://github.com/doctor-school/ds-platform/commit/d6b365fbeb28732c2b561f78b420ea060e96970b), [`40f50a8`](https://github.com/doctor-school/ds-platform/commit/40f50a8d316a17b00642d78de8bc64439ab0464d), [`2114512`](https://github.com/doctor-school/ds-platform/commit/2114512b17822587280804a012b875e1512d4343)]:
  - @ds/schemas@2.2.0

## 4.0.1

### Patch Changes

- Updated dependencies [[`88bc412`](https://github.com/doctor-school/ds-platform/commit/88bc412cb3620e83202979c9026e8505d3a696d1), [`7355ade`](https://github.com/doctor-school/ds-platform/commit/7355adea6c7d76b471deecdee774f339ce049750)]:
  - @ds/schemas@2.1.0

## 4.0.0

### Major Changes

- [#1151](https://github.com/doctor-school/ds-platform/pull/1151) [`807887e`](https://github.com/doctor-school/ds-platform/commit/807887e60668264b467e943f61d2e7e30ebbb335) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(006): Twitch-model webinar room — maximized player, viewport-bounded shell, collapsible minimal chat ([#1123](https://github.com/doctor-school/ds-platform/issues/1123))

  `WebinarRoomLayout` is reworked from the `1fr 400px` page-flow grid to a viewport-bounded flex shell: the page no longer scrolls, the player region is maximized (the embed iframe fills a dark letterbox, no custom player chrome — EARS-9), a one-line context strip sits under it, and the desktop chat is a 340px aside that collapses to a 44px rail with a live unread badge. The chat ledger becomes Twitch-minimal — borderless single-paragraph rows (no timestamps/avatars), `flex-col-reverse` stick-to-bottom with a «Новые сообщения ↓» chip, composer pinned. BREAKING: the primitive's props changed (new required `contextStrip`, `chatHeading`, `collapseLabel`, `expandLabel`; `context` now the mobile info-tab block; `player` is region content, not its own aspect box).

### Patch Changes

- Updated dependencies [[`326df3c`](https://github.com/doctor-school/ds-platform/commit/326df3cce477af6792d9f282e594888784cab69a)]:
  - @ds/schemas@2.0.0

## 3.1.0

### Minor Changes

- [#1148](https://github.com/doctor-school/ds-platform/pull/1148) [`f09fecd`](https://github.com/doctor-school/ds-platform/commit/f09fecd905942d611f80717fdf69c465d4efa244) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(header): dark-theme-safe profile chip + shared header user cluster

  - The white on-header chips (avatar / «Войти» / mobile ≡) now cast the
    theme-invariant `shadow-header-chip` tone (neutral.900 in both themes) instead
    of `shadow-btn` (whose `border` cast flips to white in dark). In dark theme the
    profile chip is no longer a white square with a white shadow on the navy band
    ([#1145](https://github.com/doctor-school/ds-platform/issues/1145)); light theme is pixel-identical.
  - The webinar-room header and the app-shell header now render one shared
    `HeaderUserCluster` (theme toggle + profile chip, toggle left / chip rightmost),
    so the room follows the shell's order and the chip presentation is a single
    source of truth ([#1146](https://github.com/doctor-school/ds-platform/issues/1146)).

## 3.0.0

### Major Changes

- [#1116](https://github.com/doctor-school/ds-platform/pull/1116) [`62892f6`](https://github.com/doctor-school/ds-platform/commit/62892f683c34885bb02b760480f4fb68b0283c7e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix: the alphanumeric registration / password-reset verification code no longer traps mobile users on a digits-only keyboard ([#1110](https://github.com/doctor-school/ds-platform/issues/1110)). `OtpField` (and `OtpFocusScreen`, which forwards it) gain a **required** `charset: "alphanumeric" | "numeric"` prop: the slotted variant now requests `inputMode="text"` + `autoCapitalize="characters"` for alphanumeric codes so a phone shows the full keyboard, and `inputMode="numeric"` for the digit login OTP. `/verify` and `/reset` pass `charset="alphanumeric"`; `/login` passes `charset="numeric"`.

  BREAKING (`@ds/design-system`): `charset` is a required prop on `OtpField` and `OtpFocusScreen` — every slotted call site must declare its code's character set (no silent default, so no surface can inherit the wrong mobile keypad).

### Patch Changes

- [#1113](https://github.com/doctor-school/ds-platform/pull/1113) [`c717a70`](https://github.com/doctor-school/ds-platform/commit/c717a70e3c587ffbec36239bc030d64dc724f765) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix: registration / password-reset verification code is now case-insensitive end-to-end. The `OtpField` slotted variant uppercases each keystroke, and the auth BFF trims + uppercases the code before the Zitadel verify / reset hop, so a doctor who types the UPPERCASE code lowercased (or whose keyboard/paste pads it) still verifies. No consumer-visible API change.

## 2.0.0

### Major Changes

- [#1101](https://github.com/doctor-school/ds-platform/pull/1101) [`6b6b36f`](https://github.com/doctor-school/ds-platform/commit/6b6b36f4267a96bb696a98acdf53024a7037d3cd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Month view Stage-B rework [#4](https://github.com/doctor-school/ds-platform/issues/4) (004, [#1098](https://github.com/doctor-school/ds-platform/issues/1098)): `MonthPicker` now pages years IN PLACE
  (owner verdict [#5](https://github.com/doctor-school/ds-platform/issues/5), item 4) — a client `<details>` that steps a server-provided year window
  without navigation (popover stays open, per-month counters swap), falling back to a
  server-navigation `<a>` at the window edge; the props move from `year`/`months` to
  `initialYear`/`years` (`MonthPickerYear[]`, new exported type). The trigger + year
  ‹ › steppers adopt the `Button` `outline` states so the trigger reads as a white
  bordered control on the navy hero, not the old filled-blue summary (verdict [#5](https://github.com/doctor-school/ds-platform/issues/5),
  items 1–2). `MonthCalendarGrid` gains an optional `prevMonthLink` — the «← <prev month>»
  return link rendered left of the always-on next-month link (verdict [#5](https://github.com/doctor-school/ds-platform/issues/5), item 5).

### Minor Changes

- [#1082](https://github.com/doctor-school/ds-platform/pull/1082) [`6e69dca`](https://github.com/doctor-school/ds-platform/commit/6e69dca014cddd58fe3d3fb3948dfe1b24143540) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the three deferred source §07 «Формы и валидация» field states ([#529](https://github.com/doctor-school/ds-platform/issues/529), deferred from [#512](https://github.com/doctor-school/ds-platform/issues/512)): (1) a **success** tone on `FormMessage` — a `success` prop renders the `✓ <msg>` confirmation (canvas `✓ Адрес подтверждён`) in a new AA-safe `success-text` token (the green mirror of `destructive-text`: light `green.700` #047857 at 5.49:1, dark `green.400`; the `success` fill stays 3.68:1 as text), with a green `success` border + `success-tint` fill on the input keyed on `data-success`; (2) a **required** prop on `Label` → the destructive `*` marker (`Email *`), `aria-hidden` so the programmatic required semantics stay on the input; (3) a **filled-border** on plain `Input` — a JS has-value signal (mirroring the OTP slot, not `:placeholder-shown`) switches the resting border `hairline` → ink `border` once the field holds a value, safe for controlled and uncontrolled usage. New primitive `green.700` + semantic `success-text` token.

### Patch Changes

- [#1079](https://github.com/doctor-school/ds-platform/pull/1079) [`5b725d7`](https://github.com/doctor-school/ds-platform/commit/5b725d733f653a6d45cc8c2bffaba85764aaad26) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Month-calendar grid Stage-B rework [#2](https://github.com/doctor-school/ds-platform/issues/2) ([#1075](https://github.com/doctor-school/ds-platform/issues/1075), owner verdict [#2](https://github.com/doctor-school/ds-platform/issues/2) at [#1052](https://github.com/doctor-school/ds-platform/issues/1052)): a dedicated `calendar-muted` token (canvas-exact `oklch(0.985 0.002 250)` light / `oklch(0.185 0.02 250)` dark) replaces the shared `section` token on the month-grid day cell and the legend «Прошёл / пусто» swatch (the week-listing day band keeps `section`); every event pill's text run clamps at two lines via an inner `line-clamp-2` span (canvas `clamp2` — live pills included, the «+N ещё» link and past-day notes untouched); the `muted` cell prop and the `nextMonthLink` prop docs now state the owner rules (muted bg = weekend/out-of-month only; the link is always the displayed month + 1).

- [#1083](https://github.com/doctor-school/ds-platform/pull/1083) [`4e09ff2`](https://github.com/doctor-school/ds-platform/commit/4e09ff212b6fb808f4e0c7b70cf72f1b84cc3f8c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Month view Stage-B rework [#3](https://github.com/doctor-school/ds-platform/issues/3) ([#1080](https://github.com/doctor-school/ds-platform/issues/1080), owner verdict [#3](https://github.com/doctor-school/ds-platform/issues/3) at [#1052](https://github.com/doctor-school/ds-platform/issues/1052)): the `container.calendar` token becomes a border-box 1336px cap (83.5rem = 1240px of content + 2 × 48px desktop-max gutter) so `Container variant="calendar"` yields the canvas-exact 1240px grid column — the canvas caps `main` at 1240px content-box with the gutter outside, Tailwind preflight is border-box (the week listing + hero inner bands sharing the variant widen identically); the light `header` token flips from blue.700 to the canvas headerBg blue.500 `#2D84F2` (dark stays blue.700 `#114D9E`), so the app chrome and the hero poster read as one continuous blue band (white-on-blue.500 large/bold precedent recorded at [#1072](https://github.com/doctor-school/ds-platform/issues/1072)); the month-grid live pill's text run drops from 800 to 700 (`font-bold`) — the same tier as a planned pill; the micro uppercase LIVE badges (Badge `live`, the webinar-card ribbon, the day-agenda chip) keep 800. A new `header-chip-foreground` semantic token (blue.700 `#114D9E` in BOTH themes — the canvas navy chip ink `color:#114D9E;background:#fff` every canvas renders regardless of theme) carries the white on-header chips' ink, since the light `header` (blue.500) fails normal-text AA on white (Mode-a on the PR).

- [#1104](https://github.com/doctor-school/ds-platform/pull/1104) [`2ff3a77`](https://github.com/doctor-school/ds-platform/commit/2ff3a77344b9f691603f8f433a57d4a7a3adbaf3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Month view Stage-B rework [#5](https://github.com/doctor-school/ds-platform/issues/5) (004, [#1102](https://github.com/doctor-school/ds-platform/issues/1102), owner verdict [#6](https://github.com/doctor-school/ds-platform/issues/6)): `MonthPicker` trigger
  now renders one equal height with the toolbar's neighbour controls — the
  `<details>` wrapper is a `flex flex-col` and the `<summary>` fills it (`h-full`), so
  under the toolbar's `items-stretch` row the trigger no longer sits SHORTER than the
  ‹ › / «Сегодня» buttons. The client year state now resyncs to `initialYear` when it
  changes (a sibling soft-navigation re-renders the picker while the popover may be
  open), so it never shows the stale mount-seeded year. No prop-signature change —
  the app widens the `years` window and re-centres the edge-fallback href.

- [#1094](https://github.com/doctor-school/ds-platform/pull/1094) [`77931ba`](https://github.com/doctor-school/ds-platform/commit/77931bae0b435ae6af9238a9d195c95b8ab5638e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Navy light-theme top ([#1085](https://github.com/doctor-school/ds-platform/issues/1085), owner verdict [#4](https://github.com/doctor-school/ds-platform/issues/4) at [#1052](https://github.com/doctor-school/ds-platform/issues/1052)): the light `header` and `hero` semantic tokens repoint from the canvas bright blue.500 (#2D84F2) to production navy blue.700 (#114D9E), so the light top now equals the dark top and prod — one continuous navy band (dark set unchanged). White on blue.700 = 8.14:1, full normal-text AA in both themes, retiring the [#1083](https://github.com/doctor-school/ds-platform/issues/1083) large-text-nav carve-out route (rejected by the owner). `header-chip-foreground` is value-unchanged; token `$description`s that named the light header/hero as bright blue are rewritten inline. The vendored `design-source/*.dc.html` canvases still render #2D84F2 light — the recorded owner-directed deviation pending the DesignSync follow-up.

## 1.3.0

### Minor Changes

- [#1058](https://github.com/doctor-school/ds-platform/pull/1058) [`036ad36`](https://github.com/doctor-school/ds-platform/commit/036ad361041800f28509077c53c5f2abc4fb0651) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(portal): 004 EARS-19 — month-calendar view at `/webinars?view=month` (desktop 7-column grid, mobile dot-grid + selected-day agenda). Adds the display-only `MonthCalendarGrid`, `MonthDotGrid`, and `DayAgenda` presentation blocks to `@ds/design-system` (token-only, catalogued in the showcase), and wires the portal pane: current-МСК-month projection read, live pill/dot from `EventLifecycleState`, muted past-day notes, today outline, state legend, and the «Неделя / Месяц» switcher ([#1050](https://github.com/doctor-school/ds-platform/issues/1050)).

- [#1060](https://github.com/doctor-school/ds-platform/pull/1060) [`952645b`](https://github.com/doctor-school/ds-platform/commit/952645b4ea780989996d4a1e00a18ec8e0718fde) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(portal): 004 EARS-17/18 — month navigation (‹ › paging + 12-month picker) and the «Неделя / Месяц» view switcher on `/webinars?view=month`. Adds the display-only `MonthPicker` presentation block to `@ds/design-system` (native `<details>` disclosure, year ‹ › stepper, per-month event counts, past months muted «прошёл»; token-only, catalogued in the showcase) and wires the portal month toolbar: server-component query-param paging (validated `month`, absent/malformed → current МСК month), the `MonthlyEventCount` picker feed, a «Сегодня» reset, and the shared `ViewSwitcher` that carries the displayed month so the week↔month round-trip is loss-free ([#1051](https://github.com/doctor-school/ds-platform/issues/1051)).

### Patch Changes

- [#1072](https://github.com/doctor-school/ds-platform/pull/1072) [`3f9cca7`](https://github.com/doctor-school/ds-platform/commit/3f9cca7cead1783cf956f9d6fa6249e9246d52e4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Month-calendar canvas-parity fixes ([#1065](https://github.com/doctor-school/ds-platform/issues/1065), Stage-B rework at [#1052](https://github.com/doctor-school/ds-platform/issues/1052)): `cn()` registers the missing custom font sizes (`text-eyebrow`, `text-title-lg`) so tailwind-merge no longer strips them as colour conflicts — the [#1052](https://github.com/doctor-school/ds-platform/issues/1052) off-scale defect; the month-grid pill is a single inline text run (block, wraps inside its cell — closes the 4-events/day overflow); a desktop day cell caps at 3 pills with a «+N ещё» overflow link slot; the legend row gains the next-month accent link slot; new `hero`/`hero-foreground`/`hero-muted` tokens (the discovery poster band, blue.500 light / blue.700 dark); the month-picker trigger spreads across a stretched mobile container.

- Updated dependencies [[`0cbe990`](https://github.com/doctor-school/ds-platform/commit/0cbe9904884bcf6d6b2e4801e3f85726be549cc7)]:
  - @ds/schemas@1.4.0

## 1.2.1

### Patch Changes

- Updated dependencies [[`0a49a96`](https://github.com/doctor-school/ds-platform/commit/0a49a9678325f66e56b5ea4c35c28d8a2d5a9344)]:
  - @ds/schemas@1.3.0

## 1.2.0

### Minor Changes

- [#781](https://github.com/doctor-school/ds-platform/pull/781) [`325fef7`](https://github.com/doctor-school/ds-platform/commit/325fef762d4f36db282d2d6d07905145584673f8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Header band deepened to blue.700 for WCAG-AA ([#713](https://github.com/doctor-school/ds-platform/issues/713)): the `header` semantic token now resolves to blue.700 (`#114d9e`) instead of blue.500 (`#2d84f2`). White `header-foreground` on the band goes from 3.69:1 (which met only the large/bold ≥3:1 carve-out) to 8.14:1, clearing AA for normal-weight body text as well. blue.700 is already the dark-theme header value, so the header band is now identical in both themes. This is a global token change — it affects every brand-chrome header band across all apps.

### Patch Changes

- Updated dependencies [[`33f2156`](https://github.com/doctor-school/ds-platform/commit/33f2156dfb2da61cfd5e7657d7a158eaa25122eb)]:
  - @ds/schemas@1.2.0

## 1.1.0

### Minor Changes

- [#747](https://github.com/doctor-school/ds-platform/pull/747) [`3dd3039`](https://github.com/doctor-school/ds-platform/commit/3dd303994ae9f7b439bd85282938940fbde36ab4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - New `header-hairline` semantic token (006 design §10, [#702](https://github.com/doctor-school/ds-platform/issues/702)): the on-header muted border — white at 50% over the header band, the canvas `rgba(255,255,255,.5)` — same value in both theme sets; used by the webinar-room header's icon-button family (the theme toggle's 2px resting border, hover raising to full-strength `header-foreground`).

## 1.0.0

### Major Changes

- [#704](https://github.com/doctor-school/ds-platform/pull/704) [`54e425d`](https://github.com/doctor-school/ds-platform/commit/54e425dda80c41de342e87c3b405bc7c1606197f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(webinars): 006 EARS-6 — «мои события» room-entry CTA + WebinarCard nested-anchor resolution ([#689](https://github.com/doctor-school/ds-platform/issues/689))

  A registered doctor could enter a live webinar room from the event page ([#584](https://github.com/doctor-school/ds-platform/issues/584)) but
  not from «мои события», where each event renders as a `WebinarCard`. The card was a
  whole-card `<a>`, so a room-entry CTA could not be added without nesting interactive
  content inside an anchor.

  - `@ds/design-system`: `WebinarCard` now matches its canvas — the root is a
    container and the title is a stretched link (`::after` overlay), so the whole card
    still opens its event page while an optional secondary action fits alongside with
    no nested anchor. Two additive props (`ctaHref`, `ctaLabel`) render a room-entry
    button (`Button`, filled primary) as a sibling with its own stacking context;
    omitting them keeps the listing card rendering as a single link. **BREAKING:**
    `WebinarCard`'s root element changes `<a>` → `<div>`, its forwarded ref type
    changes `HTMLAnchorElement` → `HTMLDivElement`, and its props base changes
    `ComponentPropsWithoutRef<"a">` → `ComponentPropsWithoutRef<"div">` (anchor-only
    props such as `target`/`rel` are no longer accepted on the card root).
  - `@ds/portal`: `/account/events` renders the «Войти в эфир» room-entry CTA on a
    registered + `live` event, routing to `/webinars/:slug/room` via the hardened
    `resolveRoomEntryHref`; copy reuses the `webinar.registered.live.cta` catalog key.

### Patch Changes

- Updated dependencies [[`29ae731`](https://github.com/doctor-school/ds-platform/commit/29ae731096a929745d64800e97d059bded702605)]:
  - @ds/schemas@1.1.0

## 0.8.0

### Minor Changes

- [#635](https://github.com/doctor-school/ds-platform/pull/635) [`774f018`](https://github.com/doctor-school/ds-platform/commit/774f01864032e0f95d5f11d56ec7e784ebc8d70a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 004 EARS-4 — event-page lifecycle render swap (upcoming/live/ended)

  The public event page (`/webinars/:slug`) now reflects the event's current
  lifecycle from the single `EventLifecycleState`, swapping the hero badge, the
  status-card time plate, the CTA affordance, and the footer band per the canvas
  `status` enum — never a signal that contradicts the machine (feature 004,
  EARS-4; realizes US-6).

  - `@ds/design-system` — new `WebinarStatusCard` primitive: the pulled-up
    «статус-карточка» from `webinar-page.dc.html`, reusing the webinar-card
    time-plate geometry (desktop `196px 1fr` grid, 2px border, `6px 6px 0` cast,
    56px time) with a head/sub signal and a single primary-CTA **slot**. Off-scale
    geometry lives in the DS SoT; tokens only, both themes; the `ended` render
    passes no CTA (no dead link). Registered in the showcase `/primitives` route
    (unit-as-subject) so the `playwright-axe` gate scans it — WCAG AA in both themes.
  - `@ds/portal` — `/webinars/:slug` composes the status card + footer band and
    drives the per-state swap via the pure `lib/event-lifecycle` mapping:
    **upcoming** (`published`) → «Участвовать» into the registration handoff
    (EARS-3); **live** → a «В эфире» signal + «Участвовать» routing TOWARD the
    room (feature 006, `buildRoomHref` → `/webinars/:slug/room`; 004 asserts the
    route, not the room); **ended** → the ended affordance with NO participation
    CTA and no footer band. The single primary «Участвовать» CTA is preserved
    (EARS-3 invariant); the footer band carries a distinct verb («Записаться» /
    «Смотреть эфир»). МСК time (EARS-12), catalog copy (EARS-13), DS tokens
    (EARS-14). Archived is the sibling EARS-5 notice — not built here.

  004 asserts the live-state routing target only — the webinar room and its
  server-side join gating are feature 006 (a tracked seam, parent [#549](https://github.com/doctor-school/ds-platform/issues/549), design §8).

- [#619](https://github.com/doctor-school/ds-platform/pull/619) [`67b3da5`](https://github.com/doctor-school/ds-platform/commit/67b3da505dcfc35fac2b7ba7dd13e6d8d0bcec1e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 004 EARS-8 — full webinar-card listing unit + event-page link

  Replaces the wave-1 minimal listing card with the full `webinar-card.dc.html`
  unit and links each card to its event page (feature 004, EARS-8; carries
  EARS-12/13/14 on the card).

  - `@ds/design-system` — new `WebinarCard` listing primitive
    (`@ds/design-system/webinar-card`): the tinted 196px time plate (56px display
    time, explicit МСК label, day·weekday sub-label), school kicker, title,
    specialty chips, and speakers, rendered as a single block-level link. Off-scale
    canvas geometry lives in the design-system SoT (the app-scoped arbitrary-value +
    rhythm gates forbid it in `apps/*`); colour + type flow through tokens, both
    themes, desktop grid / mobile flat full-bleed per the canvas.
  - `@ds/portal` — the `/webinars` listing now renders each card as the `WebinarCard`
    unit (МСК times, no local drift; RU copy via the message catalog), each linking
    to `/webinars/:slug`.

- [#679](https://github.com/doctor-school/ds-platform/pull/679) [`ae1465d`](https://github.com/doctor-school/ds-platform/commit/ae1465d24c3aa4e9cabe13e8f5036bebb3852180) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 004 portal integration + browser-E2E slice ([#559](https://github.com/doctor-school/ds-platform/issues/559)). User-facing: the `/webinars`
  listing card of an event the viewer is REGISTERED for now carries the canvas
  `registered` variant's «Вы записаны» marker (owner decision on the [#559](https://github.com/doctor-school/ds-platform/issues/559) Stage-B
  gate) — composed in the portal layer from the viewer's own 005 `MyEvents` read,
  so the public listing projection stays publish-safe (EARS-10) and a guest's
  render is unchanged. `WebinarCard` gains the additive `registered` /
  `registeredLabel` props (AA remap per the [#270](https://github.com/doctor-school/ds-platform/issues/270) precedent: ink label + a
  success-hued decorative ✓ — canvas green.500 is sub-AA on the light card).
  Ships with the 004 all-states DISCOVERY journey translated to `playwright-bdd`
  (sponsor direct link → read page → open listing → click card → back, across
  upcoming/live/ended/archived — the requirements Verification `all` row), the
  surface-wide cross-cutting assertions (EARS-11 empty-state on the real route,
  EARS-12 МСК no-drift under a non-Moscow browser timezone, EARS-13
  no-hardcoded-strings), and a guest-only axe-core WCAG 2 A/AA scan of the public
  webinar surfaces.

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

- [#628](https://github.com/doctor-school/ds-platform/pull/628) [`6bdb1c3`](https://github.com/doctor-school/ds-platform/commit/6bdb1c308506b5a5394cfa38fb6c7fd600a4e87a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 004 EARS-2 — event-page content set from PublicEventPage projection

  Builds the public event page's complete decision set (feature 004, EARS-2;
  carries EARS-12/13/14 on the surface), laid out to `webinar-page.dc.html`.

  - `@ds/design-system` — new `WebinarPageContent` primitive
    (`@ds/design-system/webinar-page-content`): the two-column event-page body —
    the «О чём эфир» description, the downloadable program-PDF affordance, the
    sponsor plate (backing partners), and the «Спикеры» aside cards (64px tint
    initials square, name + credentials). The program affordance and the sponsor
    plate are omitted (not null-broken) when absent. Off-scale canvas geometry (the
    `1fr 380px` split, the 64px avatar) lives in the design-system SoT — the
    app-scoped arbitrary-value gate forbids it in `apps/*`; colour + type flow
    through tokens, both themes, desktop grid / mobile stacked per the canvas.
  - `@ds/portal` — the `/webinars/:slug` event page now renders the target
    specialty chips in the poster header and the full content set below it via
    `WebinarPageContent` (МСК times, no local drift; RU copy via the 003 message
    catalog).

### Patch Changes

- Updated dependencies [[`70f5e3e`](https://github.com/doctor-school/ds-platform/commit/70f5e3e80c90a1738096c2909165a682dd6ee9c7), [`ce4b05d`](https://github.com/doctor-school/ds-platform/commit/ce4b05dd06d5d0c2ed39e04b87f7cca2d396185b), [`1547fa4`](https://github.com/doctor-school/ds-platform/commit/1547fa4afa1ffcf84290e28a9b2eef368743763c), [`31b97f2`](https://github.com/doctor-school/ds-platform/commit/31b97f246adfad18d56c336a6559234b1a26c26a), [`e3ce9eb`](https://github.com/doctor-school/ds-platform/commit/e3ce9eb7780d283d52e32321e1fc145ec1720981), [`59bbc2e`](https://github.com/doctor-school/ds-platform/commit/59bbc2ed5ff990402c97f755b230a03696c84ff3), [`f20f1da`](https://github.com/doctor-school/ds-platform/commit/f20f1da596fce75b03c6696b968e52f95566934c), [`b46b15a`](https://github.com/doctor-school/ds-platform/commit/b46b15ad2e7b37d0129db0461240979544438c10), [`2993933`](https://github.com/doctor-school/ds-platform/commit/29939330ee4c3e904842e699e512fe632d8deb9f), [`1b80b39`](https://github.com/doctor-school/ds-platform/commit/1b80b39a7e69c490425d96fd0eedab1bb63d24e7), [`c99ba53`](https://github.com/doctor-school/ds-platform/commit/c99ba534eb7b7e3b1816b43baa7b645edec98550), [`074d2e7`](https://github.com/doctor-school/ds-platform/commit/074d2e78c828fe86687c31038ed61e7285e681d9), [`bac9f1e`](https://github.com/doctor-school/ds-platform/commit/bac9f1eaceca4fb20da17b4e1bdba5fe8effdd66), [`05f0964`](https://github.com/doctor-school/ds-platform/commit/05f0964d92f288ba58e05364e82ae01076afb9e2), [`da579b0`](https://github.com/doctor-school/ds-platform/commit/da579b0450b90ea48e40c37f5c7051b3e32e6f75), [`c959008`](https://github.com/doctor-school/ds-platform/commit/c9590083f62c08b274311dbfe101ba914425d873), [`9d5fc7c`](https://github.com/doctor-school/ds-platform/commit/9d5fc7c14cc44a0e4db071329e8581ddc3d5a211)]:
  - @ds/schemas@1.0.0

## 0.7.0

### Minor Changes

- [#561](https://github.com/doctor-school/ds-platform/pull/561) [`73dcd7f`](https://github.com/doctor-school/ds-platform/commit/73dcd7f1c9b16d7b008f9e5015fe34531eac66fa) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fix dark-theme AA-contrast defects surfaced by the [#515](https://github.com/doctor-school/ds-platform/issues/515) full-page dark axe scan ([#537](https://github.com/doctor-school/ds-platform/issues/537)):

  - **`destructive` dark fill** now lifts to `#C81E1E` (red.500, white 5.50:1) instead of `#E15555` (3.73:1, below the 4.5:1 normal-text floor) — the destructive Button and invalid-input fill now clear AA in dark. Owner-approved value against the `design-source/design-system.dc.html` danger family.
  - **New `destructive-text` role** carries the field/form error MESSAGE text (`FormMessage` / `FormError`), split from the `destructive` FILL: a fill under white text needs a dark red, but the same red as text on the near-black dark card is only 3.09:1, so error text rides its own token (light `#C81E1E` / dark `#E15555`, 4.75:1) and stays legible in both themes.
  - **New `primary-surface-muted` role** (`#cfdbec`, 5.81:1 on the blue.700 brand panel) replaces the element `opacity-*` dim on the `AuthLayout` brand-aside sub-copy (eyebrow / value-prop / footer) with a real AA-safe token.

  The runtime `playwright-axe` scan now runs every showcase route in **both** themes (light + dark), so dark-mode AA regressions are machine-caught.

## 0.6.0

### Minor Changes

- [#536](https://github.com/doctor-school/ds-platform/pull/536) [`8ae9f6f`](https://github.com/doctor-school/ds-platform/commit/8ae9f6f448896e6aca92f24cee2264dc95bbf796) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Emit a `.light` forced-light theme reset alongside `.dark`. `:root` declares the light theme document-wide but cannot reset a subtree nested inside a `.dark` ancestor (CSS custom properties inherit), so a region that must stay light under a dark page had no affordance. The token build now also writes the light semantic colour roles under an explicit `.light` class — the mirror of `.dark` — so any subtree can pin light regardless of an ancestor theme. Additive (no token values change); enables the showcase's runtime page-level theme toggle to keep its light/dark specimen pairs side-by-side, and gives product apps a forced-light island (e.g. a print preview) for free.

- [#531](https://github.com/doctor-school/ds-platform/pull/531) [`2e95bcd`](https://github.com/doctor-school/ds-platform/commit/2e95bcd2892b4fe56895d5561a0980b9aaf75a69) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the §09 «Раскладка и ритм» layout & spatial-rhythm system to `@ds/design-system` (source `design-source/design-system.dc.html` §09 + §03). Space is now composed by semantic **ROLE**, not by eye:

  - **Container** primitive (`./container`, `content` | `calendar` variants) — centres the content column, caps it (1104px / 1240px), and owns the responsive gutter + breakpoint: at/above the new `layout` breakpoint (901px) the cap engages with a `clamp(16px, 4vw, 48px)` gutter; below it the column goes edge-to-edge on a fixed 16px gutter so day-band plates and cards can bleed.
  - **Semantic spacing-role tokens** over the §03 4px scale, surfaced as named Tailwind utilities via the `--spacing-<role>` `@theme` namespace: `inset` (`p-inset`), `stack` (20px mobile / 28px desktop — `space-y-stack-sm layout:space-y-stack`), `section` (48px desktop / 32px `section-sm` between mobile day groups — mobile rhythm = 20 intra-day / 32 between days is a recorded owner Stage-B decision, 2026-07-06, superseding the canvas's flush mobile gaps), `controls` (`gap-controls`), `inline` (`gap-inline`), `gutter` (`px-gutter` / `-mx-gutter` bleed), `day-band` (0 / bleed).
  - **Tokens:** `container.content`/`container.calendar` (→ `max-w-content` / `max-w-calendar`), the `breakpoint.layout` threshold, and the `semantic.space.*` role group; plus the webinar-card canvas dimensions — `font.size.eyebrow` (11px, `text-eyebrow`), `font.size.title-lg` (24px listing-card title, `text-title-lg`), `webinar-card.time-plate` (196px time plate, `w-time-plate`) and the `tracking-numeric` utility (−.04em tabular-time tracking). `tokens.css` + `allowed-tokens.json` regenerated (tokens-fresh idempotent).

  Token-only, square, both themes. Documented in the package README (Layout & spatial rhythm §09); the showcase gains a live **Layout & rhythm** composition rebuilt element-by-element from the vendored `webinar-card.dc.html` + `webinars-listing.dc.html` canvases — desktop bordered cards with the 196px time plate and blue offset casts, mobile flat full-bleed cards separated by their tint plates, both breakpoints × both themes.

- [#521](https://github.com/doctor-school/ds-platform/pull/521) [`42ce21f`](https://github.com/doctor-school/ds-platform/commit/42ce21f6999cea3f784d5d051cb53ce43dbd2031) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Codify the neo-brutalist visual language into the DTCG token SoT. Structural repaint of the design tokens: **radius 0** (flat, non-rounded system — the Tailwind `rounded-*` ladder collapses onto `--radius-control`), **hard offset shadows** (blur-0, theme-aware cast tones via the new `elevation`/`elevation-soft` roles), a **hard structural `border`** (near-black outline) split from a subtle `hairline` divider, the **amber `warning`** family with dark-ink foreground (white fails AA on amber), an expanded type scale (kegel 10–56) with an `extrabold` (800) weight, role-named letter-spacing, and a `micro-label` eyebrow composite. The AA action-fill triad (`primary-action`/`primary-hover`/`primary-pressed`) and brand `primary` anchor are preserved. Tokens only — no consumer wired.

- [#530](https://github.com/doctor-school/ds-platform/pull/530) [`d7327b4`](https://github.com/doctor-school/ds-platform/commit/d7327b440490d50e8e146b6649e6778f18b01cf9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the nine new-language primitives to `@ds/design-system` (source `design-source/design-system.dc.html` §05–§08): **FilterChip** (interactive `aria-pressed` toggle), **Badge** (`live` pulsing indicator + `label`/`speaker` tint tags), **Avatar** (square initials, two fills), **Checkbox** / **Radio** / **Switch** (real native controls — keyboard + focus native — behind styled 22×22 / round / 46×26 visuals with the flush 3px focus ring), **Alert** (info/success/warn/danger callouts with `role=status|alert`), **Skeleton** (composable pulsing loader), and **DayBand** (full-bleed section plate). Adds the supporting semantic tokens (`info`, `live`/`live-foreground`, `success-tint`, `warning-tint`, `chip-border`), a `tracking-micro` utility, and the `live-pulse` animation (`animate-live-pulse` / `animate-skeleton-pulse`). Token-only, square, both themes; the danger/live red is the source's invariant `#C81E1E` in both themes (not the theme-flipping `destructive`).

- [#538](https://github.com/doctor-school/ds-platform/pull/538) [`3812ebb`](https://github.com/doctor-school/ds-platform/commit/3812ebb910ff24efc7012b3e44cdf0b477f29e53) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Re-skin the auth blocks to the neo-brutalist language ([#517](https://github.com/doctor-school/ds-platform/issues/517)). `AuthCard` now promotes
  its `icon` into a square tint badge tile above an up-scaled, heavy title (canvas
  `auth-card` unit); `AuthLayout` collapses its split-shell at the semantic `layout`
  breakpoint (≥901px, §09 — the token match for the canvas ≤900px fold) instead of the
  generic `lg`. `OtpFocusScreen` inherits the neo-brutalist slots/buttons from its
  already-re-skinned primitives ([#512](https://github.com/doctor-school/ds-platform/issues/512)). Adds the semantic `primary-surface-foreground`
  token (white in BOTH themes) and repaints the `AuthLayout` brand panel with it — the
  action-pair `primary-foreground` repoints to dark ink in `.dark`, which rendered the
  dark-theme panel unreadable; the mispairing is now caught statically by
  `aa-contrast-lint`. Purely visual — no public prop changed and no behaviour touched
  (form logic, resend cooldown, masked destination all unchanged).

- [#528](https://github.com/doctor-school/ds-platform/pull/528) [`c58320b`](https://github.com/doctor-school/ds-platform/commit/c58320b97509472f15fbc5e73406ba758855e76d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Re-skin the core interactive primitives to the neo-brutalist visual language (button, input, label, link, tabs, form, card, input-otp, and the `fields/*` composites). Built from the vendored canvas fidelity SoT (`design-source/design-system.dc.html`): square corners (radius 0), a hard 2px structural border, and hard offset shadows (blur-0) whose **cast colour is per-variant** — a filled action casts in the ink `border` tone, a bordered surface casts in the soft `elevation-soft` tone (new component-shadow tokens, since `--shadow-md` bakes the blue `elevation` cast). Interaction: hover translates `(2px,2px)` as the offset shrinks, press translates `(4px,4px)` as it collapses, focus adds the 3px ring alongside. Tabs become a segmented control; the card sits on the 6px elevation cast; OTP slots are 40px squares (hairline → ink border when filled); the inline form error takes the source's `⚠` + weight-700 danger tone. Both themes. No API change — visual re-skin only.

### Patch Changes

- [#546](https://github.com/doctor-school/ds-platform/pull/546) [`2dbd927`](https://github.com/doctor-school/ds-platform/commit/2dbd927442738b81d533492563482da36a811b93) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fix the OTP slot row overflowing a narrow card body ([#544](https://github.com/doctor-school/ds-platform/issues/544)). `InputOTPGroup` and each
  `InputOTPSlot` now carry `min-w-0`, and the slot is an `aspect-square` cell with a
  preferred `w-10` width (the approved [#512](https://github.com/doctor-school/ds-platform/issues/512) deviation from the canvas 42×52 wrapped
  inputs): the 8-slot login row shrinks to fit at 390px instead of overflowing the page
  body by ~30px, while wide layouts — including 6-slot verify/reset rows and multi-group
  compositions with a separator — keep the unchanged 40px square cell and their existing
  geometry. Both themes; neo-brutalist contiguous shared-border look preserved.

- [#543](https://github.com/doctor-school/ds-platform/pull/543) [`63e72ce`](https://github.com/doctor-school/ds-platform/commit/63e72ce6667e233eb05e3733a73778f31a216298) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fix the resend-cooldown row overflowing the auth card frame ([#542](https://github.com/doctor-school/ds-platform/issues/542)). The `Button` base carries `whitespace-nowrap`, so the longer verify/reset resend copy («Отправить повторно можно через N с») could neither wrap nor shrink in the `justify-between` row and pushed past the card's right border (owner-reported on /reset). Two changes: (1) the verify + reset resend copy now matches the canvas canonical form the login OTP screen already uses — «Отправить снова» / «Отправить снова · N с»; (2) the resend control on the shared `<OtpFocusScreen>` block and the inline reset/verify rows gains `min-w-0 whitespace-normal text-right` (with `shrink-0` on the neighbouring change-method / start-over control) so the cooldown label wraps instead of overflowing at any width, both themes. Cooldown timing/logic unchanged.

## 0.5.2

### Patch Changes

- Updated dependencies [[`88514b6`](https://github.com/doctor-school/ds-platform/commit/88514b60c93d47805dcc71539e84f89f8b2edda8)]:
  - @ds/schemas@0.9.0

## 0.5.1

### Patch Changes

- [#404](https://github.com/doctor-school/ds-platform/pull/404) [`18de7ef`](https://github.com/doctor-school/ds-platform/commit/18de7ef2a24bbbe5b69d73ca6a1837e864d53437) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fix the inactive `Tabs` trigger to use the AA-safe quiet tier `text-muted-foreground` (full strength) instead of an opacity-dimmed `text-foreground/60`. An opacity modifier on a foreground token drops it below the WCAG-AA contrast threshold ([#270](https://github.com/doctor-school/ds-platform/issues/270)); the muted-foreground token is the designated quiet-but-readable tier. Hover still resolves to full `text-foreground`. Surfaced by the new static `aa-contrast` guard ([#402](https://github.com/doctor-school/ds-platform/issues/402)) and confirmed AA-clean by the showcase axe scan ([#351](https://github.com/doctor-school/ds-platform/issues/351)).

## 0.5.0

### Minor Changes

- [#398](https://github.com/doctor-school/ds-platform/pull/398) [`25a22ca`](https://github.com/doctor-school/ds-platform/commit/25a22ca0b71961ce599cf8b891595d59736c87a6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Submit/pending progress visualization across the auth surfaces ([#337](https://github.com/doctor-school/ds-platform/issues/337)). Every async
  submit now drives the shared `Button.loading` affordance from its in-flight flag
  (`loading={isSubmitting}`) instead of a static `disabled={isSubmitting}` — a
  determinate spinner + `aria-busy` + disabled-while-loading, so the surface reads as
  "working" instead of appearing to hang (the [#333](https://github.com/doctor-school/ds-platform/issues/333) Stage-B owner finding). Covers
  login (password + OTP request), register, reset (request + complete), verify, and the
  shared `<OtpFocusScreen>` block. `prefers-reduced-motion` and the double-submit guard
  are already satisfied by `Button.loading`. The standard is documented in ADR-0013 §7
  and enforced by a new `submit-pending` lint guard (WARN).

## 0.4.0

### Minor Changes

- [#336](https://github.com/doctor-school/ds-platform/pull/336) [`c7fa09f`](https://github.com/doctor-school/ds-platform/commit/c7fa09fc53432c338ec99aed8725d110a670cba3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Re-do the slice-B form error/hint/spacing/tab standard from live owner-reviewed defects ([#333](https://github.com/doctor-school/ds-platform/issues/333)), with research-backed **rendered options** picked by the product owner (Stage A).

  - **K-1 — over-spacing → inline message.** `FormMessage` no longer reserves a permanent `min-h-5` line under every field (the slice-B blank-line over-spacing); it renders **on demand** — the helper (muted) by default, swapping the error into its place on failure, and **nothing** at rest when there is neither. Error/helper text is `text-xs` (12 px) and **not bold**. Forms space fields with `space-y-4` (16 px) — larger than the in-field gap — so a message reads as belonging to **its** field, not the next one (proximity). Long forms (>3 fields) use an error-summary panel below submit (rule documented; `<FormErrorSummary>` deferred to the first such form).
  - **K-2 — glued tabs on hover → gap track.** `TabsList` gains a `gap-2` track between segments so an inactive segment's hover fill never butts flush against the active one (the slice-B hover-gluing).
  - **K-3 — "red mush" → mark the field.** Invalidity is carried by the input border + a destructive focus ring (`aria-invalid:border-destructive` / `aria-invalid:focus-visible:ring-destructive`) + the message; the **label stays neutral** (no more red label + red helper + red message).
  - Standard updated to match shipped reality: ADR-0013 §7 (Form layout & validation contract; segment-separation [#4](https://github.com/doctor-school/ds-platform/issues/4)) + the design-system README (`Form layout standard` + clickable matrix). Portal auth forms (`/login`, `/register`, `/reset`, `/verify`) adopt `space-y-4`. Live-verified on the dev stand across login (password + OTP), register, and verify.

- [#330](https://github.com/doctor-school/ds-platform/pull/330) [`e909b86`](https://github.com/doctor-school/ds-platform/commit/e909b861843e28dc0fee68e24f96774437bc39ea) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - OTP focus-resend on `/verify` and `/reset` code steps ([#227](https://github.com/doctor-school/ds-platform/issues/227), [#267](https://github.com/doctor-school/ds-platform/issues/267), EARS-24/25).

  - **`/verify`** — the existence-agnostic dual-affordance verify screen (enter the email code AND the co-equal «Войти» / «Сбросить пароль», EARS-24) now offers **resend-with-cooldown** wired to the real `POST /v1/auth/verify/resend` endpoint (EARS-25, [#319](https://github.com/doctor-school/ds-platform/issues/319)). A successful resend re-issues the code, restarts the 30s cooldown, and clears the stale typed code; the layout keeps both co-equal paths (it is NOT collapsed into the single-focus `OtpFocusScreen`). The resend control is hidden on a bare deep-link with no `?email=` destination to target. Auto-submit and the EARS-16 generic outcome are preserved.
  - **`/reset`** — the complete step (code + new password submitted together) gains a **resend-with-cooldown** wired to the existing `requestPasswordReset(identifier)` (no new backend) plus a **«Начать заново»** action that returns to the request step to change the identifier. The code+password-together shape is kept (no auto-submit, intentional).
  - **Bot-protection (EARS-17).** Both resend endpoints are `@BotProtected`, so each resend carries its own captcha token via `BotProtectionField` (renders nothing when no provider is configured — the dev default — so the guard short-circuits to ok). The `/verify` screen, which previously had no bot-protection field, now renders one for its resend.
  - **`@ds/portal`** — new `authClient.resendVerification` BFF helper and a `useResendCooldown` hook factoring the shared resend orchestration (nonce bump + clear-stale-code + error routing + success acknowledgement) across `/login`, `/verify`, `/reset`.
  - **Neutral, enumeration-safe resend confirmation ([#326](https://github.com/doctor-school/ds-platform/issues/326))** — a resend on `/verify` and `/reset` now shows a generic, identical-in-every-case `role="status"` confirmation (it previously re-armed the cooldown but acknowledged nothing — a "dead button"). The "account exists" fact is disclosed out-of-band by email, never on-screen (OWASP Authentication Cheat Sheet + WSTG account-enumeration; Clerk user-enumeration-protection); the confirmation is conditionally phrased and asserts nothing about account existence. UI-only — a resend sends no additional notice email.
  - **`@ds/design-system`** — new exported `useResendCountdown` hook factoring the live resend-cooldown timer; `OtpFocusScreen` now composes it, and the `/reset` inline resend (which can't adopt the whole block) reuses the identical timer instead of duplicating the interval logic.

  **Systemic auth-surface polish (live-review findings — apply to every auth surface, not just slice B):**

  - **`secondary` Button variant** redefined — the borderless light fill read as "disabled"; it now carries a resting border (parity with `outline`), a tonal fill, a brand-ring hover, and a darker active, so a secondary action (login OTP «Отправить код», verify «Войти») reads as clearly enabled/clickable.
  - **Form field layout (no reflow on error)** — `FormMessage` now always renders a reserved one-line slot (`min-h`, `aria-hidden` while empty), so showing/hiding a validation message no longer grows the form; `FormItem` uses a clearer label→control gap so the focus ring never touches the label.
  - **`OtpFocusScreen` resend label** uses `tabular-nums` so the countdown digits don't jitter as the seconds tick (also applied to the `/verify` and `/reset` inline resend labels).
  - **`/reset` complete step** — the «Начать заново» + resend footer is separated from the password field with a top border + spacing (was jammed against the input).

### Patch Changes

- Updated dependencies [[`0c679fa`](https://github.com/doctor-school/ds-platform/commit/0c679faae7a1639341a575638316064c7592cb56)]:
  - @ds/schemas@0.8.0

## 0.3.0

### Minor Changes

- [#295](https://github.com/doctor-school/ds-platform/pull/295) [`8645614`](https://github.com/doctor-school/ds-platform/commit/8645614d9fe5dc194a65b619cb65ae58641309e4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(266): `OtpFocusScreen` gains a `resendNonce` prop that restarts the resend
  cooldown without a remount. The block previously re-seeded its countdown only
  when `cooldownSeconds` changed, so a resend re-issuing the same duration could
  not restart it — the portal login worked around this by remounting the verify
  form via `key={resendNonce}`. Consumers now bump `resendNonce` instead; the
  portal login drops the remount hack and clears the stale code explicitly on the
  same signal.

## 0.2.0

### Minor Changes

- [#287](https://github.com/doctor-school/ds-platform/pull/287) [`0df9312`](https://github.com/doctor-school/ds-platform/commit/0df9312d3333e81d49039146e4b23c8ca8ac777a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(285): WCAG-AA contrast on the auth surfaces (ADR-0013 §7). The filled primary `Button` no longer paints `primary` (blue.500 #2D84F2 — white only 3.69:1). A new accessible action-fill triad carries it: `primary-action` (blue.700 #114D9E, white 8.14:1, resting) → `primary-hover` / `primary-pressed` (blue.800 #0D3A77, 11.12:1), so every state clears AA while keeping a visible resting→hover interaction delta ([#270](https://github.com/doctor-school/ds-platform/issues/270) L1/L3). `primary` stays blue.500 as the brand anchor (link text, focus ring, icons, tints). `muted-foreground` darkens neutral.500 → neutral.600 (on `muted` neutral.100: 4.31:1 → 6.77:1), fixing the inactive Tabs-trigger contrast. The L4 axe-core scan on `/login` `/register` `/reset` is now green and promoted WARN → BLOCK.

- [#268](https://github.com/doctor-school/ds-platform/pull/268) [`83ff3fd`](https://github.com/doctor-school/ds-platform/commit/83ff3fd06559a24d73a0a8467a4d2ff6773c6ae0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(237): rebuild the portal auth surfaces on the design system — the reference vertical slice. login / register / verify / reset are re-skinned onto tokens + blocks from `@ds/design-system`, wrapped in the new `AuthLayout` split-screen block (shadcn `login-03`, re-skinned to tokens) with the Doctor School brand applied (Inter, SVG wordmark logo). The brand panel uses the new AA-safe `primary-surface` token (blue.700 `#114D9E`, white 8.14:1) — `primary` (blue.500) only clears AA for large/bold text, so a colour panel carrying normal-weight copy uses `primary-surface` (ADR-0013 §7). Logos ship as SVG (ADR-0013 §8): the clean white variant sits directly on the panel (no `bg-card` chip), and the form-column logo is `lg:hidden` so there is exactly one logo per viewport. Passwordless OTP login now renders the `OtpFocusScreen` block once a code is requested — masked destination + auto-submit + resend-with-cooldown + change-method — closing the [#192](https://github.com/doctor-school/ds-platform/issues/192)/[#196](https://github.com/doctor-school/ds-platform/issues/196)/[#200](https://github.com/doctor-school/ds-platform/issues/200)/[#211](https://github.com/doctor-school/ds-platform/issues/211)/[#212](https://github.com/doctor-school/ds-platform/issues/212)/[#227](https://github.com/doctor-school/ds-platform/issues/227) papercut class. Masked destinations also applied to the verify/reset code steps. App glue (BFF `/v1/auth/*`, EARS-16 generic errors, i18n, auto-submit) is unchanged — only the presentation layer moved onto the system.

- [#278](https://github.com/doctor-school/ds-platform/pull/278) [`74508d6`](https://github.com/doctor-school/ds-platform/commit/74508d69d293fb3ca418dee638e4719f2fb7b7e7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(272): global interaction-state base-reset in `globals.css` `@layer base` (ADR-0013 §7 layer 1). Restores `cursor: pointer` for enabled interactive elements (`button`, `[role="button"]`, `summary`, `label[for]`, `select`) and `cursor: not-allowed` for `:disabled` / `[aria-disabled="true"]` — fixing the Tailwind v4 Preflight regression that dropped the v3 `button { cursor: pointer }` reset — and adds a `@media (prefers-reduced-motion: reduce)` guard that neutralises transitions/animations platform-wide. One place; covers every current, future, and third-party element, so no component class needs to repeat it.

- [#281](https://github.com/doctor-school/ds-platform/pull/281) [`8b986ff`](https://github.com/doctor-school/ds-platform/commit/8b986ffcad8e39e592c3be5db4c565211c18d185) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(273): interaction-state contract on primitives (ADR-0013 §7 layer 2). A shared `interactiveBase` fragment (focus-visible ring + colour transition + disabled dim, token-only) is now composed into `Button`, `Input`, and `TabsTrigger` so the contract travels with the component. `Button` gains an `active:` press state per variant and a `loading` prop (renders a spinner, sets `aria-busy`, and blocks interaction; `asChild` keeps its single-child Slot contract and only forwards `aria-busy`). `TabsTrigger` gains a hover affordance on inactive tabs. `interactiveBase` is exported for app-authored interactive elements. Layer 1 ([#272](https://github.com/doctor-school/ds-platform/issues/272)) still owns cursor + `prefers-reduced-motion` globally.

### Patch Changes

- [#289](https://github.com/doctor-school/ds-platform/pull/289) [`2253f43`](https://github.com/doctor-school/ds-platform/commit/2253f43a8337e2b64fbeb138784035209007f0ee) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(237): brand panel left / form right — the recorded column-order decision. The `AuthLayout` split-screen shipped with the inherited shadcn `login-03` default (form-left / panel-right), but the [#237](https://github.com/doctor-school/ds-platform/issues/237) settled product-owner decision is brand-panel LEFT, form RIGHT. The form column stays first in source order (a11y — the interactive surface precedes the decorative panel) and is flipped visually on `lg+` via `lg:order-2` (panel `lg:order-1`); the `< lg` single-column layout (panel hidden, form fills) is unchanged.

## 0.1.0

### Minor Changes

- [#114](https://github.com/doctor-school/ds-platform/pull/114) [`0feefc5`](https://github.com/doctor-school/ds-platform/commit/0feefc5a37768db4f03042688b22b64908a449c9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(frontend): scaffold apps/portal + graduate packages/design-system (auth-form set)

  Graduates `@ds/design-system` from a stub to the Tailwind CSS 4 + shadcn/ui
  owned-code component set the 003 inline auth forms need (ADR-0004 §6): a single
  token sheet (`globals.css`) whose one `--radius` derives the whole radius scale
  via `@theme inline`, plus `Button`, `Input`, `Label`, `Card`, the RHF `<Form>`
  binding (ADR-0004 §9), and `InputOTP`. Components ship as source and are
  transpiled by consumers (`transpilePackages`).

  Scaffolds `@ds/portal` as a Next.js 16 App Router app (`output: 'standalone'`,
  no Vercel runtime — ADR-0004 §2.3/§3/§7): app shell + a sign-in page wiring the
  RHF + `@hookform/resolvers/zod` + `<Form>` + `<InputOTP>` stack end to end. The
  BFF calls and the OIDC silent-re-auth middleware land with feature 003. Closes
  [#82](https://github.com/doctor-school/ds-platform/issues/82).
