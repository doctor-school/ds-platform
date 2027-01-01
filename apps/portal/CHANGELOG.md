# @ds/portal

## 2.0.0

### Major Changes

- [#2711](https://github.com/doctor-school/ds-platform/pull/2711) [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Events storefront wave 2 ([#2028](https://github.com/doctor-school/ds-platform/issues/2028)), PR 2.4: both storefronts render the one events feed view of `@ds/events-storefront` per the events-feed canvas — the head with the «Прошедшие | Будущие» tense tabs, «Идёт сейчас» (at most two strips, bounded refresh, its own error and retry), the signed-in reader's three nearest «Мои события», and the day feed whose «Показать ещё N из M» (N the events the next step adds, M all that remain) widens the horizon in the URL («Будущие» forward, «Прошедшие» back) on every URL, the bare `/webinars` and `/webinars?tense=past` included. Cards show the kind and the format, «Коллег записались: N» on upcoming and live cards, «N Pul» only when Pul is required, «НМО» / city / seats when present; a past card reads «Запись · <длительность>» with «Смотреть запись» when a recording is published and «Без записи» otherwise; online and hybrid times follow the viewer zone. A legacy Academy listing URL (`tab`, `cursor`, `cursorTrail`, `page`) permanently redirects to its canonical feed URL. The doctor feed's own composition, live block and resume scroll are removed; the guest account band and the card action leave the feed (a card is one link to its event page).

  **Breaking (`@ds/events-storefront`):** `MAX_CURSOR_TRAIL`, `fetchEventListing`, `fetchEventListingWithCursorFallback`, `InvalidEventCursorError` and `EventListingInput` are removed (the feed reads the horizon, never a cursor trail); the `./adapters` page model requires `nextBatch`, and an Academy listing page without its horizon is refused as a failed read. **Breaking (`@ds/portal`, `@ds/doctor`):** the Academy `/webinars` cursor paging and the doctor feed's own composition are replaced by the shared feed view.

### Minor Changes

- [#5316](https://github.com/doctor-school/ds-platform/pull/5316) [`83ff066`](https://github.com/doctor-school/ds-platform/commit/83ff066c62000b5879586f393996766e79b0b85b) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 004 EARS-12 ([#5311](https://github.com/doctor-school/ds-platform/issues/5311)): every full date of an event carries its year, the current year included — the day headings and the cards of the lists, the day agenda of the month, «Мои события», the lists of an expert and a partner, the event card at the sign-in, the calendar leaf and the link name of an event in a course path, and the reschedule and cancellation letters. `formatEventTime` returns it as `fullDate` («16 июля 2026») and `dayLabel` («16 июля 2026, четверг»), without «г.». A month cell and a heading that already names the year do not change.

- [#5218](https://github.com/doctor-school/ds-platform/pull/5218) [`e0efb4a`](https://github.com/doctor-school/ds-platform/commit/e0efb4a5a2f684f68595dbc68eed8b9429982745) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 004 EARS-12 ([#5206](https://github.com/doctor-school/ds-platform/issues/5206)): the zone label beside every event time counts from Moscow time — «МСК», «МСК+7», «МСК−1» (the minus sign U+2212), «МСК+2:30» — and replaces «GMT±N» on both storefronts, in the sign-in card and in the room. `formatEventTime` takes the difference between the shown zone and Moscow at the start of the event, so a zone with daylight saving can read differently in July and in January. Which zone an event is shown in does not change.

- [#5249](https://github.com/doctor-school/ds-platform/pull/5249) [`3e39ff9`](https://github.com/doctor-school/ds-platform/commit/3e39ff99fe82497cee17e47f47e24777d04982e3) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 006 EARS-20, EARS-22…EARS-24, EARS-26 ([#5233](https://github.com/doctor-school/ds-platform/issues/5233)): the live room of both storefronts plays a Kinescope broadcast. `GET /v1/events/:idOrSlug/room` carries `stream.viewerToken` (`{ value, expiresInSec }`) for `kinescope` and `null` for every other provider or without a signing key; only a registered doctor in a `live` event gets it. Before the studio's signal and after a long loss of it the room shows a waiting state and brings the picture up by itself, with no reload; a failure keeps its two automatic retries and «Перезапустить плеер», and a minute of playback gives the retries back. The end of a stream, which the Kinescope player reports only as a pause, is read from its HLS playlist. A recording at the same link is never shown. A broadcast longer than its token goes on: the room reads its grant again before the next player. Attendance minutes and the other four providers are unchanged. Before the scheduled start the phone eyebrow «Эфир не начался» is muted.

- [#4321](https://github.com/doctor-school/ds-platform/pull/4321) [`e4a9c7e`](https://github.com/doctor-school/ds-platform/commit/e4a9c7e2d048fa1d727285fb35edf0216545aafa) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 029 EARS-1…EARS-3, EARS-5…EARS-9: the Academy home is the 029 composition — the split hero «Экспертам» / «Партнёрам» with count lines read live from the public projects, experts and organisations counts (Russian plural forms, a zero or failed segment dropped, «Прозрачная модель» alone without a partner count), «Кто мы» with «Миссия» and «Эволюционная цель», «Ближайшие эфиры» over the shared events feed, the materials rail and the persona entries «Экспертам» → `/apply` and «Инвесторам» → `/investors`. The home closes with the standard Academy storefront footer like every other page; the 013 fixture sections, its page-local footer and the interim partnership form are retired.

- [#4540](https://github.com/doctor-school/ds-platform/pull/4540) [`dbb6f0e`](https://github.com/doctor-school/ds-platform/commit/dbb6f0e82897f0c4bf1a7ab82a6da797bb10ec9f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 029 EARS-12…15: the Academy home shows «Кто стоит за Doctor.School» right after «Кто мы» — the published experts of the EARS-16 read in a 4 / 3 / 2-column grid closed by the «Здесь может быть ваше имя» invite to `/apply`, a dashed «Присоединиться» panel when no expert is published, a skeleton row while the read is pending, and no block when the read fails. New shared `ExpertCard` / `ExpertCardSkeleton` in `@ds/design-system/blocks` (`design-source/unit-expert-card.dc.html`): 3:4 photo or initials, name, role as a sentence line, optional credentials / affiliation, the plain-text participation line «Проект «<title>»»; no link, no figure.

- [#5109](https://github.com/doctor-school/ds-platform/pull/5109) [`a0f8575`](https://github.com/doctor-school/ds-platform/commit/a0f857524fc21d4802b7613e4c971fd0bdc924cd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 029 EARS-6 ([#5072](https://github.com/doctor-school/ds-platform/issues/5072)): «Кто мы» on the Academy home links to `/model`, the 3D model of the finished Doctor.School.

- [#4576](https://github.com/doctor-school/ds-platform/pull/4576) [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 030 EARS-14, 15, 16, 20, 21 ([#3507](https://github.com/doctor-school/ds-platform/issues/3507)): the Academy project page `/projects/{slug}`, built from `design-source/academy-project.dc.html`. New server-safe blocks `ProjectHero`, `ProjectResults`, `ProjectOrganisations`, `ProjectEntry` in `@ds/design-system/blocks`; the «Результаты» block reads on its own with loading / error + «Повторить» states; an unknown or non-public slug answers the Academy not-found page with a 404 (the catalog page and its loading state move into the `(catalog)` route group so they no longer wrap the project page).

- [#4585](https://github.com/doctor-school/ds-platform/pull/4585) [`5c15532`](https://github.com/doctor-school/ds-platform/commit/5c15532f4a520f3925465722d4852f9e30b28761) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 030 EARS-12 / EARS-22 ([#4564](https://github.com/doctor-school/ds-platform/issues/4564)): projects gain the mark «Показывать на главной» (`projects.show_on_home boolean not null default true`, migration 0086 — every existing project and every new one starts marked). The admin project form sets and clears it under the project's `If-Match` version; `GET /v1/public/projects?onHome=true` returns only the marked public projects in catalog order and item shape (any other `onHome` value `400`); no public item carries the mark. The Academy home's «Что мы делаем» block now reads that selection, while the hero's projects count keeps reading the full catalog.

- [#4563](https://github.com/doctor-school/ds-platform/pull/4563) [`442a170`](https://github.com/doctor-school/ds-platform/commit/442a1709749a067cca83b52f4d00a2f37a812c5d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Academy storefront: the «Все проекты» catalog at `/projects` (header with the scale line, cards in the operator's order, «Показать ещё», the closing invitation to `/apply` and `/investors`, loading / empty / error states), the home block «Что мы делаем» with the first three projects, and «Проекты» in the top navigation and the footer (030 EARS-10, EARS-12).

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

- [#4595](https://github.com/doctor-school/ds-platform/pull/4595) [`b6f9216`](https://github.com/doctor-school/ds-platform/commit/b6f9216f1e3d37a838fc4e8abfde5c06c82ce15b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-21 ([#4033](https://github.com/doctor-school/ds-platform/issues/4033)): the Academy «Подать заявку» page ends with «Пока не готовы?» — the first project of the 030 catalog as the shared project card and «Посмотреть проекты →» to `/projects` (an empty catalog or a failed read leaves the link only); the sent state shows «Пока ждёте — посмотрите» linking to `/projects`.

- [#4261](https://github.com/doctor-school/ds-platform/pull/4261) [`4cbb0a6`](https://github.com/doctor-school/ds-platform/commit/4cbb0a6fe354186f588a3a24830fa1da41e592b1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-1…5, 8, 9, 10: the Academy page «Заявка автора» at `/apply` — a guest gets the account gate «Войти / Регистрация» that returns to the open form after sign-in or registration; a signed-in expert sends topic, specialty, format, about and consent once per tap (a server failure keeps the input and retries with the same key), sees «Заявка отправлена», and on a later visit «Ваша предыдущая заявка в работе» from `GET /v1/me/applications?kind=author`.

- [#4264](https://github.com/doctor-school/ds-platform/pull/4264) [`b0f7a37`](https://github.com/doctor-school/ds-platform/commit/b0f7a37961a2b8d790105b225c3b4644e4db5ede) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 033 EARS-18: the Academy home's partnership form posts into the application queue (`POST /v1/public/applications/partnership`) with an idempotency key per attempt and the invisible SmartCaptcha token; the portal no longer writes the interim file store. The stage observer reads the queue row instead of a portal file. The form's SmartCaptcha notice is the shared `@ds/auth-flow` `BotProtectionDisclosure`, which gains an `on-primary` tone for the brand surface.

- [#4338](https://github.com/doctor-school/ds-platform/pull/4338) [`21ea4eb`](https://github.com/doctor-school/ds-platform/commit/21ea4eb8d4387c569ae402b938fd38db3a30cbfb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 034 EARS-1…5, 7, 8, 13: the Academy page «Инвесторам» at `/investors` — how participation works, what an investor gets and how the relationship is formalised, then «Обсудить проект — оставить заявку»: any visitor, without an account, sends organisation, full name, work email (role, phone and task optional) with the consent; errors sit next to their fields, a server failure keeps the input and retries with the same key, and «Запрос отправлен» offers «Отправить ещё одну заявку». The doctor storefront has no investor page.

- [#5067](https://github.com/doctor-school/ds-platform/pull/5067) [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 050 EARS-20, EARS-17, EARS-18, 030 EARS-10 ([#4824](https://github.com/doctor-school/ds-platform/issues/4824)): the Academy projects catalogue `/projects` stands on the list module: search by title and description, the facets «Стадия» and «Результат», the number of projects, «Показать ещё» by 12 and the state in the address. A failed read is told by the plate of the module. The project card of `FeedCard` takes the router's link as `linkComponent` for both of its links, so «назад» returns to the same place in the list. The three catalogues of the Academy share one `CardLink`. A card of the list module is never wider than its column: a long line without a break in it is cut by the card's own rule.

- [#5112](https://github.com/doctor-school/ds-platform/pull/5112) [`ef1a51a`](https://github.com/doctor-school/ds-platform/commit/ef1a51a8dcccd58df558c4faa5306176ed50761b) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 052 EARS-7, EARS-9 and EARS-10 ([#5027](https://github.com/doctor-school/ds-platform/issues/5027)), room part: a viewer who voted sees the results change without a reload. A room that lost its connection or its live channel catches up with the poll by itself, and without a live channel polls work by reads. A vote that got no answer is repeated once by the room when the poll closes or the broadcast ends; beside the end card a line says «Голос принят», «Эфир завершён, голос не принят» or, still without an answer, offers «Повторить». `WebinarRoomLayout` takes `playerNotice`, a line under the player. Polls stay switched off in production.

- [#5080](https://github.com/doctor-school/ds-platform/pull/5080) [`2757e35`](https://github.com/doctor-school/ds-platform/commit/2757e35e1be7eb30b9a268bf77e19b43c0e8edb1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 052 EARS-5, EARS-6, EARS-8 and EARS-11 ([#5026](https://github.com/doctor-school/ds-platform/issues/5026)), room part: the poll in the broadcast room of both storefronts. An open poll gets a tab beside the chat (three tabs on a phone), a dot on that tab and a line that calls to it; it never opens by itself, covers the player or takes the focus from the chat. The viewer chooses, votes once and sees the results in percent with the own choice marked; the vote is there after a reload. A closed poll stays with its results until the next one opens or the broadcast ends. The opening, the outcome of a vote and the closing are announced politely to assistive technology. A viewer who votes with the keyboard keeps the focus on the button while the vote is sent and repeated, and then goes on from the question. In the dark theme a closed tab of the room is `#AED4FB`, as on the canvas. `Button` takes `focusableWhenDisabled`. Polls stay switched off in production.

- [#5096](https://github.com/doctor-school/ds-platform/pull/5096) [`f2456af`](https://github.com/doctor-school/ds-platform/commit/f2456aff7a11c4986c4df22609142e41f8892de9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 053 EARS-1…EARS-13 ([#5072](https://github.com/doctor-school/ds-platform/issues/5072)): the Academy page `/model` shows the finished Doctor.School as a 3D model with three ways to look, «Вся картина», «Один случай» and «Чьими глазами», and with cards of its nine places. Every view has a link of its own in the `view` parameter. The page arrives as a picture and the whole story as text; the model takes their place when it is ready and gives it back where 3D cannot run. The model is loaded on this page only.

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

- [#3657](https://github.com/doctor-school/ds-platform/pull/3657) [`7068f13`](https://github.com/doctor-school/ds-platform/commit/7068f138748ccdda57597777f439c73794803999) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 materials feed ([#3514](https://github.com/doctor-school/ds-platform/issues/3514)): the reading page. New block `MaterialArticle` (`@ds/design-system/material-article`, from the Stage-A-approved canvas `design-source/academy-material.dc.html`) — kind label, title, byline «<author> · <day>», the partner mark «Партнёрский материал · <name>» under the byline only when the read carries a partner, the cover only when there is one, the body through `RichTextContent`, plus its loading and error («Повторить») states. The Academy route `/materials/{slug}` renders it over `GET /v1/public/materials/{slug}` with the material title as the document title and the Academy not-found page for a draft, unknown or non-public material; the admin material form gains «Предпросмотр», a full-screen `Sheet` with the same `MaterialArticle` from the unsaved form state under «Предпросмотр — материал не опубликован». The doctor storefront keeps no `/materials` route (EARS-17). The `Sheet` primitive gains `size="full"` on its root — a full-screen cover that is modal at every width.

- [#3973](https://github.com/doctor-school/ds-platform/pull/3973) [`f2a95be`](https://github.com/doctor-school/ds-platform/commit/f2a95befe89346d10265b9cea0ceb4c4cfe2396d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 048 EARS-13/14/15/16/19 ([#3516](https://github.com/doctor-school/ds-platform/issues/3516)): `@ds/design-system/blocks` adds `FeedCard` / `FeedCardSkeleton` (the shared content card) and `FeedRail` (the section «Новости, блог и видео» over a host-passed `loadPage`). The Academy home shows the rail right after the events block: it reads `GET /v1/public/feed` in the browser on every visit, shows placeholders while the first page loads, an honest empty state, an error with «Повторить», and loads older materials near the end of the rail.

- [#5208](https://github.com/doctor-school/ds-platform/pull/5208) [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 020 EARS-17 ([#4310](https://github.com/doctor-school/ds-platform/issues/4310)): on both storefronts a signed-in user sees the «Партнёры» block with the partners' logos at the end of the event page, in place of the text plate; a partner without a logo, or whose logo does not load, is shown by name. On the Academy a tile leads to the partner page where there is one. The admin hint of «Копировать» says that a copy keeps the partners.

  `@ds/design-system` gains `EventPartnersSection`; `EventSectionHeading` takes `headingId` and is then the section's `h2`. The `name` tone of `Link`, which only the plate used, is gone.

- [#5332](https://github.com/doctor-school/ds-platform/pull/5332) [`3c6335f`](https://github.com/doctor-school/ds-platform/commit/3c6335f0830d8ca0762028005697f765dd07fe06) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - The events pages of both sites run on the shared list module (050 EARS-10, EARS-23). The Academy page `/webinars` gets «Поиск по названию», which narrows the feed, the month, the month counts and «Идёт сейчас»; one wrong value in a link no longer changes the rest of it. The doctor reads ignore `city` until a read offers one, and a search no longer takes a kind out of the «Вид события» filter. On a desktop a result shorter than the filter panel stays in view beside it. The month grids stand under their toolbars at the distance of the canvas. `GET /v1/public/events`, `/month-counts` and `/live` take `q` and ignore a facet value that names no public record; the events reads answer `total` and the option names `value` / `label` beside the shipped fields, and refuse a search over 160 characters. `@ds/listing` gains `ListPanel`, `ListPanelSheet`, `HorizonMore` and `ListNavigationScope`. `@ds/design-system` no longer exports `EventsFilter` and its helpers: compose the fields of `./facet-fields` through `@ds/listing`.

- [#5296](https://github.com/doctor-school/ds-platform/pull/5296) [`ca9a3e4`](https://github.com/doctor-school/ds-platform/commit/ca9a3e4a643428296f1e9dc5396f53e29881722f) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 006 EARS-25 ([#5236](https://github.com/doctor-school/ds-platform/issues/5236)): when staff change the stream during a broadcast, every open room of both storefronts replaces its player by itself, without a page reload. The new player asks its provider to start playing at once. A room that missed the message follows with its next heartbeat, a hidden tab when it becomes visible. The same config saved again does not restart a playing video.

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

- [#4900](https://github.com/doctor-school/ds-platform/pull/4900) [`9f76b15`](https://github.com/doctor-school/ds-platform/commit/9f76b15097b18af1b86cb8e04ae3c96064049ba8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 019 EARS-2 ([#4803](https://github.com/doctor-school/ds-platform/issues/4803)): in-person, online and hybrid events read apart on every event surface by an icon and a word.

  - `@ds/design-system`: new `EventFormatMark` (`plate` and `row` looks, muted for past and cancelled) and `EventFormatCalendarIcon`. `WebinarCard` takes `format` + `formatLabel` and renders the mark under the time, the `city` inside it; the kind kicker carries `kindLabel` alone, and the `venueLabel` prop and the separate city chip are removed. `MonthGridPill` takes `format` + `formatLabel` (an icon before the time, the word for screen readers), the month legend takes `offline` / `hybrid` labels, and `DayAgendaRow` takes `formatMark`.
  - `@ds/events-storefront`: one format vocabulary — «Онлайн» / «Очно» / «Очно и онлайн» — for the card, the agenda and «Мои события» rows, the month grid and legend and the «Формат» filter; the city hint reads «Только для очных событий».

- [#5313](https://github.com/doctor-school/ds-platform/pull/5313) [`e38de39`](https://github.com/doctor-school/ds-platform/commit/e38de3977df1e2398bf49a125f6f170796f7ecb4) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 020 EARS-2, 014 EARS-26 ([#5214](https://github.com/doctor-school/ds-platform/issues/5214)): the event page of both storefronts shows an old broadcast correctly. Without a description there is no «О чём событие» section. Every date of the page — the hero, the sign-up card, the cancelled notice and its replacement, the readiness day of a recording — states its year. An archived event has the rows of an ended one: «Эфир завершён», «Эфир прошёл», no sign-up count and no «Участие».

- [#4542](https://github.com/doctor-school/ds-platform/pull/4542) [`6eba30d`](https://github.com/doctor-school/ds-platform/commit/6eba30df095949ac6fd1dab52a2c36dbc92de9c6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 029 EARS-2: the Academy hero «Экспертам» card heading reads «Поделитесь опытом — в эфире, советом, идеей или своим проектом» (owner decision, [#1799](https://github.com/doctor-school/ds-platform/issues/1799)).

- [#5068](https://github.com/doctor-school/ds-platform/pull/5068) [`667fac3`](https://github.com/doctor-school/ds-platform/commit/667fac32b2f6746beb230cd65278f5d942444268) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 031 EARS-5, EARS-7, EARS-9, EARS-16, EARS-20 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)): the expert page opens on doctor.school at `/experts/{slug}`. It is the page of the Academy, moved to `@ds/events-storefront/expert-page` and served by both sites from a host config; the Academy page looks and works as before. On doctor.school the names of an event's speakers, of a course author in the course header and in «Автор курса», and of a school's leading expert lead to it. There a broadcast for doctors opens on doctor.school, a broadcast for experts and a project on the Academy. The site has no experts catalogue, so `/experts` answers 404 and the page has no breadcrumb and no closing block.

  `GET /v1/storefront/doctor/events/{idOrSlug}` fills `links.speakerPages`, empty before, with the address of the expert page of each speaker. In `@ds/design-system/blocks`, `ExpertProjects` requires `projectPage`, the base of the project pages.

- [#5067](https://github.com/doctor-school/ds-platform/pull/5067) [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 050 EARS-19, EARS-20, 030 EARS-8 ([#4824](https://github.com/doctor-school/ds-platform/issues/4824)): `GET /v1/public/projects` answers on the list contract of 050 (`PUBLIC_PROJECT_LIST`): search by title and description, the facets `stage` and `output`, 12 projects by default and up to 1000, both totals and the options of the facets. `onHome=true` stays beside the contract as a fixed filter; any other parameter or value is `400`. The Academy home takes the number of running projects from the stage facet and three projects from the home selection, the application page takes one project; all of them show what they showed before.

- [#5109](https://github.com/doctor-school/ds-platform/pull/5109) [`a0f8575`](https://github.com/doctor-school/ds-platform/commit/a0f857524fc21d4802b7613e4c971fd0bdc924cd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 053 ([#5072](https://github.com/doctor-school/ds-platform/issues/5072)): the text of `/model` speaks of meetings with the heroes of a series in different formats instead of one podcast.

- [#5165](https://github.com/doctor-school/ds-platform/pull/5165) [`ed4f671`](https://github.com/doctor-school/ds-platform/commit/ed4f671a77e5ed27733a517d154a87758ee74485) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 053 EARS-12 ([#5154](https://github.com/doctor-school/ds-platform/issues/5154)): on the Academy page `/model` the visible names keep clear of one another from the first frame of a view. With reduced motion the name of a circle kept the size of the view before for a few frames and met the name of a place, and it was given room for a wrong size: at 360×640 one of the two circles had no name in the whole picture.

- [#3108](https://github.com/doctor-school/ds-platform/pull/3108) [`168d53e`](https://github.com/doctor-school/ds-platform/commit/168d53e80fabfdbe2a00af7754edf16d55f6dc0c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The doctor storefront's `/account` mounts `@ds/account` ([#2073](https://github.com/doctor-school/ds-platform/issues/2073), wave-4 PR 4.2), the one account cabinet the Academy already mounts; its fork `components/account-screen.tsx` is deleted. On the doctor storefront the header now picks up a changed display name right after the save. On the Academy the `/account` browser tab reads «Личный кабинет — Doctor.School», the same title as on the doctor storefront.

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

- [#2756](https://github.com/doctor-school/ds-platform/pull/2756) [`dd00ae7`](https://github.com/doctor-school/ds-platform/commit/dd00ae77470dd7d0b0df08960c8dc3c1af4e402f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The admin, portal and doctor servers keep an idle connection open 125 s, longer than the proxy in front of them and the api hint they forward, so a request no longer lands on a connection the server is closing ([#2682](https://github.com/doctor-school/ds-platform/issues/2682)).

- [#2790](https://github.com/doctor-school/ds-platform/pull/2790) [`6472a7a`](https://github.com/doctor-school/ds-platform/commit/6472a7af3faafdcc698722ef0cd349b54db13254) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The empty state of the events page follows the canvas rule on both storefronts and in both views (019 EARS-9, [#2786](https://github.com/doctor-school/ds-platform/issues/2786)): it names the first applied filter whose removal finds events of the open tab — «Без этого фильтра найдётся N эфиров» (a picked specialty: «В вашей и смежных специальностях найдётся N событий») — counted by one feed read per filter, in the canvas order, stopping at the first that finds any; when no single removal helps it reads «По выбранным фильтрам … нет» with no widening. Every filtered empty state carries «Сбросить фильтры» beside the widening, which is the primary action; a picked specialty is named «Специальность: <name>»; only the storefront's own filters are counted. The month view names a filter by its title, not its URL slug.

- [#2883](https://github.com/doctor-school/ds-platform/pull/2883) [`f76edf9`](https://github.com/doctor-school/ds-platform/commit/f76edf94b1f71a40595be2c295eb631cc3dc56e5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Events page «Повторить» re-reads only the failed block (019 EARS-9, [#2832](https://github.com/doctor-school/ds-platform/issues/2832)): the month grid, the day feed and «Мои события» each retry through the host's block-retry server action (`@ds/events-storefront/retry`, `renderEventsBlock`), which re-runs that block's read alone and re-renders that block in place — no route refresh re-reading every block. `EventsListingPage` takes the action as its required `retry` prop; both hosts wire theirs.

- [#2898](https://github.com/doctor-school/ds-platform/pull/2898) [`59ba497`](https://github.com/doctor-school/ds-platform/commit/59ba49768494c1dd54cd8f3a86ca38e745dfb1e5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Auth screens on both storefronts ([#2882](https://github.com/doctor-school/ds-platform/issues/2882), canvas `design-source/auth.dc.html`): the password fields — sign-in, registration and the reset «Новый пароль» — show no placeholder. Under the six code cells every code step states how long the code lives: «Код действует 1 час.» for the registration confirmation and the reset code, «Код действует 5 минут.» for sign-in by code; a mailed code adds «Не видите письмо — проверьте папку «Спам».». The line is the code field's description, so a screen reader reads it with the field. «Эл. почта» keeps its two words on one line (no-break space) in the channel switch and the SMS hint.

  Breaking (`@ds/design-system`): `LoginCardCopy.password.passwordPlaceholder` and `RegisterCardCopy.passwordPlaceholder` are removed. New optional `OtpField.hint`, `OtpFocusScreen.codeHint`, `EmailConfirmCardCopy.codeHint`, `LoginCardCopy.otp.codeHint` (per channel) and `PasswordRecoveryCardCopy.complete.codeHint` (per held identifier).

  Breaking (`@ds/auth-flow`): the copy keys `login.password.passwordPlaceholder` and `register.passwordPlaceholder` are removed; `login.otp.codeLifetimeHint`, `verify.codeLifetimeHint` and `reset.codeLifetimeHint` are new.

- [#2995](https://github.com/doctor-school/ds-platform/pull/2995) [`acf0843`](https://github.com/doctor-school/ds-platform/commit/acf08437deb632da918cb1a07c25f123fa65d15d) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Environment-agnostic storefront images ([#2981](https://github.com/doctor-school/ds-platform/issues/2981)): the SmartCaptcha site key is read from the runtime env `SMARTCAPTCHA_SITE_KEY` per request by the `@ds/auth-flow` server mounts instead of being baked as the `NEXT_PUBLIC_SMARTCAPTCHA_SITE_KEY` build arg, and `/__contour/app-paths-manifest.json` is served only when the runtime env sets `CONTOUR_MANIFEST=1`. `@ds/auth-flow` major: `AuthFlowHostConfig.botProtection` is now optional and resolved by the mounts — a host-stated value is replaced by the runtime one.

- [#3228](https://github.com/doctor-school/ds-platform/pull/3228) [`ede12bc`](https://github.com/doctor-school/ds-platform/commit/ede12bc93eeee678552e81aff9e11ccd818ad9dd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - A dark or light theme the visitor chose on either storefront now carries over to the sign-in page, which renders it from the first paint.

- [#3534](https://github.com/doctor-school/ds-platform/pull/3534) [`b7e60a5`](https://github.com/doctor-school/ds-platform/commit/b7e60a50f125a4c0e587a073d979b3dd0aa7b01a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3174](https://github.com/doctor-school/ds-platform/issues/3174): one sign-out everywhere (003 EARS-10 amended, EARS-65). `POST /v1/auth/back-channel-logout` serves the storefront clients' provisioned OIDC Back-Channel Logout URI: a verified logout token revokes every storefront session linked to its `sid` on both storefronts; an invalid one revokes nothing. Refresh-token reuse on a linked session (a refresh Zitadel refuses as `invalid_grant`) now ends every linked session too; any other refused refresh — an IdP outage, a locked person — ends only the presenting session and records no theft. An IdP admin or console lock (failed passwords never lock) ends the person's sessions inside Zitadel, which refuses their refresh; the API adds no revocation of its own. Revocations record their ADR-0001 §7.3 reason: `logout`, `force` (back-channel logout, a refused refresh) or `theft_detected` (the reuse cascade). The storefront sign-out runs through its own `/auth/sign-out` route (`storefrontSignOut`, both storefronts), which calls the API sign-out and sets the signed guest marker so the next navigation runs no silent check.

- [#3619](https://github.com/doctor-school/ds-platform/pull/3619) [`f59b872`](https://github.com/doctor-school/ds-platform/commit/f59b87288781778c66870bd8458d235172b1d7d6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 045 partner cabinet: on phones the «Открыть образовательный индекс →» button and the «в демо недоступно» hint wrap instead of pushing the page sideways.

- [#3594](https://github.com/doctor-school/ds-platform/pull/3594) [`7b480ac`](https://github.com/doctor-school/ds-platform/commit/7b480acebfbce63ded4cd4aff39505e6ca5618af) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - On phones, the partner-cabinet demo's section titles wrap onto a second line instead of pushing the page sideways.

- [#3628](https://github.com/doctor-school/ds-platform/pull/3628) [`8d35761`](https://github.com/doctor-school/ds-platform/commit/8d357616ef2b999b2103240d67adee9a99c9929c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 045 education-index demo: on a 320 phone the «Стать партнёром» block no longer pushes the index page sideways — the button text wraps onto two centred lines.

- [#3666](https://github.com/doctor-school/ds-platform/pull/3666) [`e14c930`](https://github.com/doctor-school/ds-platform/commit/e14c930bcf16cf120b706a1757fedb9aa0c822bb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Silent check on the other storefront ([#3660](https://github.com/doctor-school/ds-platform/issues/3660), 003 EARS-63): a browser prerender or navigational prefetch of a checkable page (`Sec-Purpose: prefetch` / `prefetch;prerender`, e.g. Chrome's address bar, also when the legacy `Purpose: prefetch` is sent beside it) is now refused with `503`, so the browser discards it and the real navigation runs the check — a doctor signed in on the Academy who types the doctor storefront's address now arrives signed in instead of on an unchecked guest page. The storefront proxy logs one line per check decision and the sign-in-host entry one line per entry decision (the record it met and how the entry ended), with no identifiers.

- [#3734](https://github.com/doctor-school/ds-platform/pull/3734) [`6e274d4`](https://github.com/doctor-school/ds-platform/commit/6e274d4a48c64fcfd74b068e873116068ac454e2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3733](https://github.com/doctor-school/ds-platform/issues/3733): the Academy footer «Документы и контакты» column lists «Политика персональных данных и согласия» → `/documents/privacy-policy` between «Документы» and «Контакты», as on the doctor host (008 EARS-14).

- [#3753](https://github.com/doctor-school/ds-platform/pull/3753) [`86f736e`](https://github.com/doctor-school/ds-platform/commit/86f736efeb16a1eef590cd4576d867d043c6e2d6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#3749](https://github.com/doctor-school/ds-platform/issues/3749) (003 EARS-73/74): a signed-in storefront tab that is returned to re-checks its session once (`GET /v1/auth/session`) and turns guest in place — or, on `/account/**`, takes that route's own guest bounce by document — when a sign-out on either storefront ended it; the profile chip and «Мои события» open the cabinet by a document request, so a revoked session no longer flashes an empty page before the sign-in host.

- [#4194](https://github.com/doctor-school/ds-platform/pull/4194) [`218bd42`](https://github.com/doctor-school/ds-platform/commit/218bd4271f37f675da6ff165dd96b81bbf6d9a40) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `FeedRail` (048, [#4191](https://github.com/doctor-school/ds-platform/issues/4191)): on a desktop the cards take one row in feed order and two rows only when even the two-row grid overflows the rail, so a few cards no longer leave half the section empty. ← / → move one page of whole visible columns in equal steps, and the last page stops with the last column at the right gutter.

- [#4231](https://github.com/doctor-school/ds-platform/pull/4231) [`a626964`](https://github.com/doctor-school/ds-platform/commit/a6269644e75601b6ec519d93fff60a3eb787216c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - `FeedRail` (048, [#4230](https://github.com/doctor-school/ds-platform/issues/4230)): a scroll that lands right after a later feed page arrives no longer requests that same page again, so the Academy home rail never shows the same cards twice.

- [#4418](https://github.com/doctor-school/ds-platform/pull/4418) [`0b5f860`](https://github.com/doctor-school/ds-platform/commit/0b5f8600b5a42537d70c54e938902b7092a81f29) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 017 EARS-9 / 029 EARS-7 ([#4411](https://github.com/doctor-school/ds-platform/issues/4411)): when no event is upcoming, the home's nearest-events block (Academy home and doctor home) shows the latest ended events of the same feed read in the past tense, newest first and capped to the host's limit, under the host's past-tense heading — «Последние эфиры» on the Academy home, «Последние события» on the doctor home. The empty state remains only when neither read finds an event; a failed read shows the error state with «Повторить», which re-runs the same reads and renames the heading by what it then shows.

- [#5357](https://github.com/doctor-school/ds-platform/pull/5357) [`7ecb3ee`](https://github.com/doctor-school/ds-platform/commit/7ecb3ee8017672a1b4a8cdcc6f264c88a5896e9f) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 004 EARS-6, 023 EARS-4 ([#4550](https://github.com/doctor-school/ds-platform/issues/4550)): the address of an event or a school that does not exist, or is not public, answers HTTP 404 instead of 200 on both storefronts, with the same not-found page as before. `EventPageGate` and `SchoolPageGate` answer it from the route's `layout.tsx`, above `loading.tsx`, so a real page keeps its skeleton.

- [#5135](https://github.com/doctor-school/ds-platform/pull/5135) [`f056564`](https://github.com/doctor-school/ds-platform/commit/f0565641447e7d51af8818b167d616e874420df6) Thanks [@bbm-academy-dev](https://github.com/bbm-academy-dev)! - 020 EARS-30 / 004 EARS-12 ([#4560](https://github.com/doctor-school/ds-platform/issues/4560)): the page of a cancelled event states every time in one zone. The sentence of the notice and the start of the replacement event now follow the rule of the rest of the page: online and hybrid events in the viewer's zone with its label, offline events in МСК. The replacement follows its own format, which the public read now carries as `cancellation.replacement.format`.

- [#4857](https://github.com/doctor-school/ds-platform/pull/4857) [`91ddb8a`](https://github.com/doctor-school/ds-platform/commit/91ddb8a3af9123e7e2c4ed30465f62920f2a6013) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 029 EARS-14 ([#4815](https://github.com/doctor-school/ds-platform/issues/4815)): `<ExpertCard>` follows its canvas. The name wraps by words without a hyphen; long words of the role, credentials and affiliation hyphenate instead of being cut; credentials equal to the role are shown once; the affiliation takes the muted text colour; a project title that starts with «Подкаст» or has its own «…» is shown as it is. `role` is optional.

- [#4851](https://github.com/doctor-school/ds-platform/pull/4851) [`eaf07a6`](https://github.com/doctor-school/ds-platform/commit/eaf07a6fbb742a2bcf3a446da59a1ccab8d96942) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 050 EARS-19 ([#4821](https://github.com/doctor-school/ds-platform/issues/4821)): `createPublicListContract` is the one contract of a public list — its read (`q`, facets, `limit`), its answer (`{ data, total, listTotal, facets }`) and its URL state. `GET /v1/public/experts` answers on it: search by name, the facet `project`, 24 experts by default and up to 1000; the cursor is gone. A bad value in a list link, the events pages' links included, is dropped alone instead of voiding the whole link.

  050 EARS-1…18, EARS-21 ([#4821](https://github.com/doctor-school/ds-platform/issues/4821)): `@ds/listing` is the one list module of both sites: the bar with search and facets, the removable chips, the count line, «Показать ещё» and the list states, with the URL as the only state. The fields stand in `@ds/design-system/facet-fields`; the events filter is composed of the same fields and looks as before.

- [#2247](https://github.com/doctor-school/ds-platform/pull/2247) [`5ef3dfe`](https://github.com/doctor-school/ds-platform/commit/5ef3dfe8f25ced62cf58270cc93f3a52341fc523) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The Academy's signed-in header carries «Мои события» again ([#2243](https://github.com/doctor-school/ds-platform/issues/2243), 008
  EARS-5/11). The canvas draws the link inside the auth cluster
  (`design-source/ds-shell.dc.html`, `user.links` line 209, rendered at line 33 on
  desktop and as an `≡` row at line 50); it was lost when the Academy moved onto
  the shared chrome in [#2198](https://github.com/doctor-school/ds-platform/issues/2198), because the owner's 2026-09-10 «Эфиры alone»
  decision — which is about the TOP NAV — was read as if it covered the cluster
  too.

  `ShellAuthState`'s signed-in branch gains an optional `links: ShellLink[]`, so
  the destination is a host VALUE like every other difference between the two
  storefronts: the Academy passes «Мои события» → `/account/events`, the Doctor
  showcase passes none (canvas `user.links` line 192 is empty) and its cluster is
  unchanged, byte for byte. The package decides where the link is drawn at each
  width — beside the chip on desktop, as a row after the nav rows in the `≡`
  menu — so exactly one auth cluster still reaches the DOM (017 EARS-1). The top
  nav is untouched on both hosts.

  `apps/portal/lib/navigation-model.ts` gains the matching row, so the derived
  navigation walk visits `/account/events` as the golden signed-in doctor.

- [#2371](https://github.com/doctor-school/ds-platform/pull/2371) [`1ee166f`](https://github.com/doctor-school/ds-platform/commit/1ee166fd3cc9d9f62d2de1d0561b2757eb787ba8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The Academy home shows the experts' new portrait photos ([#2370](https://github.com/doctor-school/ds-platform/issues/2370)). The six files
  in `apps/portal/public/experts/` are replaced under the same names, and the
  expert card anchors its 4:3 crop to the top of the portrait (`object-top`) so
  the whole head stays in frame instead of the centre crop cutting off hair and
  forehead.

- [#2282](https://github.com/doctor-school/ds-platform/pull/2282) [`1d24fe5`](https://github.com/doctor-school/ds-platform/commit/1d24fe59329d5dcf968229901e64b577dbf0ca0c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The Academy header reads the doctor's session on the server ([#2281](https://github.com/doctor-school/ds-platform/issues/2281)): the page
  arrives with the right auth cluster already drawn — «Войти / Регистрация» for a
  guest, «Мои события» and the profile chip for a signed-in doctor — instead of
  painting the guest cluster first and swapping after a client fetch.
  `apps/portal/lib/shell-auth.ts` resolves the shell's `auth` prop through
  `@ds/auth-flow/server` (one session read, plus one self-profile read for the
  initials chip); the client leaf `academy-shell-header-client.tsx` is gone.

  `@ds/storefront-shell` drops the `refreshShellAuth` client signal and its
  module: nothing needs it once the header is a server render. After login,
  verify, reset and logout the flow navigates, which renders the header anew;
  saving the profile name calls `router.refresh()` so the chip initials update
  in place. `/`, `/documents` and `/documents/[slug]` become dynamic routes,
  because their header now depends on the request's cookie.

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

- [#2401](https://github.com/doctor-school/ds-platform/pull/2401) [`e07356d`](https://github.com/doctor-school/ds-platform/commit/e07356d418754d8886f35ad485465fde731907de) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-40 ([#2394](https://github.com/doctor-school/ds-platform/issues/2394)): a `/verify` opened with no address — no `?email=` query and no `#email=` fragment — now replaces onto `/register`, carrying a same-origin `returnTo`, instead of rendering the step with «ваш аккаунт». The confirmation step always has an address, so the `fallbackDestination` / `missingIdentifier` copy and the address-less resend/submit branches are gone.
- Updated dependencies [[`2182895`](https://github.com/doctor-school/ds-platform/commit/21828953c57df005af31ac9ebc41f8dfa45330fa), [`2182895`](https://github.com/doctor-school/ds-platform/commit/21828953c57df005af31ac9ebc41f8dfa45330fa), [`83ff066`](https://github.com/doctor-school/ds-platform/commit/83ff066c62000b5879586f393996766e79b0b85b), [`e0efb4a`](https://github.com/doctor-school/ds-platform/commit/e0efb4a5a2f684f68595dbc68eed8b9429982745), [`b7b2f39`](https://github.com/doctor-school/ds-platform/commit/b7b2f3979a63ec6f923b09811473916cba2728b9), [`3e5d784`](https://github.com/doctor-school/ds-platform/commit/3e5d7841bb990d843bea6bc868f6ac01d67557e5), [`3e39ff9`](https://github.com/doctor-school/ds-platform/commit/3e39ff99fe82497cee17e47f47e24777d04982e3), [`7c69aa0`](https://github.com/doctor-school/ds-platform/commit/7c69aa082318b3513ec5b711ff16bda37b747137), [`b023c1e`](https://github.com/doctor-school/ds-platform/commit/b023c1eac43a77fd9c59bbc457571bdf204718ad), [`edcf6f2`](https://github.com/doctor-school/ds-platform/commit/edcf6f2b661479fdf6678d423a0dd72af8f54d10), [`2c6b386`](https://github.com/doctor-school/ds-platform/commit/2c6b386ec31fe60f214ee05502cd6089acd292c9), [`24e940f`](https://github.com/doctor-school/ds-platform/commit/24e940f36a1ee46b00902dd3dfc011dc5395f701), [`3d9502c`](https://github.com/doctor-school/ds-platform/commit/3d9502c7511ecfc6be80f9bed831106eea990bd1), [`e782e24`](https://github.com/doctor-school/ds-platform/commit/e782e24b5ed9144c2c8139b35fccd42c04703339), [`cfb91e6`](https://github.com/doctor-school/ds-platform/commit/cfb91e68017cca109c9c119beae25af930ad9d91), [`a2c54eb`](https://github.com/doctor-school/ds-platform/commit/a2c54eba0a7581171811371aa90f5d9967962db4), [`c0b6da8`](https://github.com/doctor-school/ds-platform/commit/c0b6da853401d23d93117224ef81b339a95f3e15), [`492f37a`](https://github.com/doctor-school/ds-platform/commit/492f37ae4de5086a7b6366c9b6d40a6283b10d1a), [`bb3eab5`](https://github.com/doctor-school/ds-platform/commit/bb3eab599c5154a8730787fceb87ff3e6dd97d1e), [`9f76b15`](https://github.com/doctor-school/ds-platform/commit/9f76b15097b18af1b86cb8e04ae3c96064049ba8), [`e38de39`](https://github.com/doctor-school/ds-platform/commit/e38de3977df1e2398bf49a125f6f170796f7ecb4), [`b899839`](https://github.com/doctor-school/ds-platform/commit/b89983936c3acb7da3f64ca5297ec8fce6bac3be), [`de75e02`](https://github.com/doctor-school/ds-platform/commit/de75e025388e442097f044877be389626b969aba), [`4349d38`](https://github.com/doctor-school/ds-platform/commit/4349d38b8190ef7f5807fc2c90779570549a1886), [`40352e8`](https://github.com/doctor-school/ds-platform/commit/40352e8b68517e820c010f3e986af0039470cb06), [`e671d42`](https://github.com/doctor-school/ds-platform/commit/e671d42a3993cf4903b5e430a274a9b3c63c0661), [`014853a`](https://github.com/doctor-school/ds-platform/commit/014853a9bbcd231d855fbd9a9c53ac99ba0be27f), [`5edb1b3`](https://github.com/doctor-school/ds-platform/commit/5edb1b37eed552944a93e87120d6ba88c7a45322), [`112cd7f`](https://github.com/doctor-school/ds-platform/commit/112cd7fb12b2b6f2e797eeacd7b3b605e24975b0), [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98), [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98), [`a7f0966`](https://github.com/doctor-school/ds-platform/commit/a7f0966240c116ef078743fc831a8574d5395359), [`e636202`](https://github.com/doctor-school/ds-platform/commit/e6362020b49e979916276d889cd42229f5b7add4), [`76adeca`](https://github.com/doctor-school/ds-platform/commit/76adeca3ac5a1ab227f78a284e78c74e66f64f2e), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`752ae8f`](https://github.com/doctor-school/ds-platform/commit/752ae8f6292c7b92962be27872389b63a3e96f14), [`0d6c948`](https://github.com/doctor-school/ds-platform/commit/0d6c9483e85cac3b3f9870a5e02344bbd9c0d67b), [`bc3cb0b`](https://github.com/doctor-school/ds-platform/commit/bc3cb0b8135a5e03dc50e4831dea24b31ef73c52), [`c7fc123`](https://github.com/doctor-school/ds-platform/commit/c7fc1234591c20ea4a3bb9b9445957bfc1f3a1bd), [`4b547e2`](https://github.com/doctor-school/ds-platform/commit/4b547e23a92079bd4881378b480efdf91a70844f), [`dbb6f0e`](https://github.com/doctor-school/ds-platform/commit/dbb6f0e82897f0c4bf1a7ab82a6da797bb10ec9f), [`62ef2e0`](https://github.com/doctor-school/ds-platform/commit/62ef2e0efaed1ca7b853a3fc99728a39cf570404), [`16577f6`](https://github.com/doctor-school/ds-platform/commit/16577f69d81c262b1375871ac13861d0bf350b57), [`e4a9c7e`](https://github.com/doctor-school/ds-platform/commit/e4a9c7e2d048fa1d727285fb35edf0216545aafa), [`0731e61`](https://github.com/doctor-school/ds-platform/commit/0731e61b027ae12c89aa9f0201a440b9fd41cb6f), [`442a170`](https://github.com/doctor-school/ds-platform/commit/442a1709749a067cca83b52f4d00a2f37a812c5d), [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af), [`5c15532`](https://github.com/doctor-school/ds-platform/commit/5c15532f4a520f3925465722d4852f9e30b28761), [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af), [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c), [`667fac3`](https://github.com/doctor-school/ds-platform/commit/667fac32b2f6746beb230cd65278f5d942444268), [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c), [`3e096ee`](https://github.com/doctor-school/ds-platform/commit/3e096ee48dff155248caa9cf2122f4db7d70bc8a), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd), [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd), [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643), [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c), [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c), [`76a7d69`](https://github.com/doctor-school/ds-platform/commit/76a7d694820ba6764341711aab83215395ec4770), [`0414416`](https://github.com/doctor-school/ds-platform/commit/04144165b50d7087a936735b16ec392db8260092), [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d), [`2afbe91`](https://github.com/doctor-school/ds-platform/commit/2afbe9163a349ed897b2ff7071de6801f8528ad3), [`b6f9216`](https://github.com/doctor-school/ds-platform/commit/b6f9216f1e3d37a838fc4e8abfde5c06c82ce15b), [`4cbb0a6`](https://github.com/doctor-school/ds-platform/commit/4cbb0a6fe354186f588a3a24830fa1da41e592b1), [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d), [`b0f7a37`](https://github.com/doctor-school/ds-platform/commit/b0f7a37961a2b8d790105b225c3b4644e4db5ede), [`a4ef875`](https://github.com/doctor-school/ds-platform/commit/a4ef875edfa5c30a77b4a4a65b47dbb1242212d4), [`09a5a9b`](https://github.com/doctor-school/ds-platform/commit/09a5a9b4e82677e928345451a76115da096e61ae), [`1c46e8f`](https://github.com/doctor-school/ds-platform/commit/1c46e8feb67aa2275cc53ac12da96750f5b1f058), [`1007607`](https://github.com/doctor-school/ds-platform/commit/100760758ea20b96c818a680730ad278372839bb), [`21ea4eb`](https://github.com/doctor-school/ds-platform/commit/21ea4eb8d4387c569ae402b938fd38db3a30cbfb), [`af1d32a`](https://github.com/doctor-school/ds-platform/commit/af1d32a7653fb42c07a7952e092f83ccc293a401), [`48cfb4f`](https://github.com/doctor-school/ds-platform/commit/48cfb4f9a16ceafb757770b56a164883fa9b14b7), [`c092e97`](https://github.com/doctor-school/ds-platform/commit/c092e976573859a4f038cecba5e536d9c280805f), [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e), [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e), [`18a00a2`](https://github.com/doctor-school/ds-platform/commit/18a00a2a7c2df9b6e08cc4b77763395586953305), [`337781d`](https://github.com/doctor-school/ds-platform/commit/337781deec3fa39a22bf0c7e56fbc273b65e3378), [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611), [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611), [`b8c6527`](https://github.com/doctor-school/ds-platform/commit/b8c6527a85019e0ce83e2bceccf81d035dad23c8), [`94e86cd`](https://github.com/doctor-school/ds-platform/commit/94e86cd43a44d16a9941d5eb8ce084d2462873ca), [`ef1a51a`](https://github.com/doctor-school/ds-platform/commit/ef1a51a8dcccd58df558c4faa5306176ed50761b), [`ef1a51a`](https://github.com/doctor-school/ds-platform/commit/ef1a51a8dcccd58df558c4faa5306176ed50761b), [`2757e35`](https://github.com/doctor-school/ds-platform/commit/2757e35e1be7eb30b9a268bf77e19b43c0e8edb1), [`ced3233`](https://github.com/doctor-school/ds-platform/commit/ced32333bb46d87eb82b5cb6b5a0f580072856af), [`cc7b085`](https://github.com/doctor-school/ds-platform/commit/cc7b085c00146833a6f7a638bdbe525fd961f56d), [`7c196df`](https://github.com/doctor-school/ds-platform/commit/7c196df34bf9d8b4299f1d6c8778f7e02eaae065), [`8b00db3`](https://github.com/doctor-school/ds-platform/commit/8b00db3c60da19c898605d39adaf403d51788b6b), [`ffcbc8b`](https://github.com/doctor-school/ds-platform/commit/ffcbc8b953769a71c4cce16d6540730125f1cc31), [`fff3810`](https://github.com/doctor-school/ds-platform/commit/fff3810709b487013c63846fc454674fe4803d3d), [`b196077`](https://github.com/doctor-school/ds-platform/commit/b1960779456bd91bc0906788c356f822140fa855), [`b697504`](https://github.com/doctor-school/ds-platform/commit/b697504df84a2278ea4151847ea444f84fcff516), [`2eba497`](https://github.com/doctor-school/ds-platform/commit/2eba4974e2bb45c98c591b47c803807ecd4b5459), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`ca26d35`](https://github.com/doctor-school/ds-platform/commit/ca26d355939be3305861d2124389e36aca298ba8), [`c9d821d`](https://github.com/doctor-school/ds-platform/commit/c9d821d314725927d7f20aacc04081f07f8629e7), [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336), [`5922a37`](https://github.com/doctor-school/ds-platform/commit/5922a373daa5fd617f2b3076cf7ea9be97f4c32b), [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336), [`ce4873c`](https://github.com/doctor-school/ds-platform/commit/ce4873c54d81d9677719abc2fc2a9fb74188be52), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`cb37f3f`](https://github.com/doctor-school/ds-platform/commit/cb37f3f9a9a381b99026d5424b06b9159f7cacf5), [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e), [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e), [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77), [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77), [`d343086`](https://github.com/doctor-school/ds-platform/commit/d34308684b0abd775bd38a6d79f8535a19d3ca53), [`8350915`](https://github.com/doctor-school/ds-platform/commit/835091584a7a9f2e44a3e5dbbc70bd27e7b17495), [`3cbb163`](https://github.com/doctor-school/ds-platform/commit/3cbb16363e5cda884853b49278a30d373507c408), [`c9f83ad`](https://github.com/doctor-school/ds-platform/commit/c9f83adaeb194a3d53f33a019c45a2e26ccdb489), [`4f6fb18`](https://github.com/doctor-school/ds-platform/commit/4f6fb1869cbf13a68d7433c7aaf798fac21af4ab), [`f4be8fc`](https://github.com/doctor-school/ds-platform/commit/f4be8fc90d07cd167141150a7c5bbcdf63426a0f), [`406ef0c`](https://github.com/doctor-school/ds-platform/commit/406ef0c73e1ceafe668f77422ad09cae2b3ad298), [`6524fa1`](https://github.com/doctor-school/ds-platform/commit/6524fa149d6feb1586f316004bf435d00469491e), [`6afe6e3`](https://github.com/doctor-school/ds-platform/commit/6afe6e336b15e8a0eaa9c502e72a17c9a1f09a99), [`44902f9`](https://github.com/doctor-school/ds-platform/commit/44902f9e0b23af2eb8e3227ed78392f3afaa891d), [`cea32b7`](https://github.com/doctor-school/ds-platform/commit/cea32b79bc496b99220c03bca8d072dfbde76a1b), [`22c8d1e`](https://github.com/doctor-school/ds-platform/commit/22c8d1ef07a7ebf501389b75ae8b1309eb3e0de9), [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085), [`d593496`](https://github.com/doctor-school/ds-platform/commit/d593496cf1f328e98a009b747e94bf9e011c3085), [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb), [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb), [`8c72f43`](https://github.com/doctor-school/ds-platform/commit/8c72f43cd72f8fad78a7952e6e71309ab055b2b0), [`8b3abd4`](https://github.com/doctor-school/ds-platform/commit/8b3abd4e224326a56958b0e8fb3a49f8465b1f3d), [`d2f3d91`](https://github.com/doctor-school/ds-platform/commit/d2f3d91dcae0e6be16cb50c9c598dfd000f4a678), [`3f5fb3e`](https://github.com/doctor-school/ds-platform/commit/3f5fb3efc32cb9b49e61662a57e79157e52fc2eb), [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2), [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2), [`4016b60`](https://github.com/doctor-school/ds-platform/commit/4016b60050758927b682d76baae9cddbfd2d9330), [`a8eed16`](https://github.com/doctor-school/ds-platform/commit/a8eed16a5c10884386df93c1af1fd650296ef2d9), [`0b41632`](https://github.com/doctor-school/ds-platform/commit/0b41632eda3cdbbf574fe202624bbdf6b1e754e3), [`0d8d973`](https://github.com/doctor-school/ds-platform/commit/0d8d973b1e42c3ec60635d8856c1f65dc2085265), [`d2df276`](https://github.com/doctor-school/ds-platform/commit/d2df276fae7fa13cedbd6c3ba22a628908b7b1d0), [`f7405fb`](https://github.com/doctor-school/ds-platform/commit/f7405fb4e9b9a68f3fa353d469056d188229b415), [`afb9041`](https://github.com/doctor-school/ds-platform/commit/afb90416e89733c738cca23832c98a741077d1ec), [`6472a7a`](https://github.com/doctor-school/ds-platform/commit/6472a7af3faafdcc698722ef0cd349b54db13254), [`6292dc0`](https://github.com/doctor-school/ds-platform/commit/6292dc0877aaf134d7161660330cb1602534b14d), [`0d4da1f`](https://github.com/doctor-school/ds-platform/commit/0d4da1f1f7cbdf106e09e1907dc2d07d5478591f), [`8c46e5a`](https://github.com/doctor-school/ds-platform/commit/8c46e5a7a9c912d43e9dbe69c46810cbbc2f5a1b), [`f76edf9`](https://github.com/doctor-school/ds-platform/commit/f76edf94b1f71a40595be2c295eb631cc3dc56e5), [`da58550`](https://github.com/doctor-school/ds-platform/commit/da585506e07514d57ce6fd8083a1c28c8b543cb5), [`65af6b1`](https://github.com/doctor-school/ds-platform/commit/65af6b1b8c7490cb0982233a3c41fa4bf0009da1), [`5c52004`](https://github.com/doctor-school/ds-platform/commit/5c52004c3403f167dd0d89a4544defd3a6a172c3), [`477fb14`](https://github.com/doctor-school/ds-platform/commit/477fb1436b9796becaf35b3f390576afc2e15bc0), [`d752f97`](https://github.com/doctor-school/ds-platform/commit/d752f970b3931bb6a5d2699800a1466254471145), [`59ba497`](https://github.com/doctor-school/ds-platform/commit/59ba49768494c1dd54cd8f3a86ca38e745dfb1e5), [`4fcb5c7`](https://github.com/doctor-school/ds-platform/commit/4fcb5c756b1b7fcb6cade20c32f1d4c96193ea2a), [`53e43e0`](https://github.com/doctor-school/ds-platform/commit/53e43e0d5ebdab6e93517e9b8cd149e487284a33), [`53e43e0`](https://github.com/doctor-school/ds-platform/commit/53e43e0d5ebdab6e93517e9b8cd149e487284a33), [`6d58229`](https://github.com/doctor-school/ds-platform/commit/6d58229bb05897b4e121b7e2f56a22dcf2f73de4), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`8735745`](https://github.com/doctor-school/ds-platform/commit/8735745144c3cee0815777dd4f72cce6d331e3e0), [`a96324a`](https://github.com/doctor-school/ds-platform/commit/a96324ad91d0598643e8dccedf71e41c7c6feed2), [`94e9c36`](https://github.com/doctor-school/ds-platform/commit/94e9c36ccdaa90005a9a9958279b6b521e5bbf8a), [`0614f2c`](https://github.com/doctor-school/ds-platform/commit/0614f2c6ac5c52fe7b7b107505c0fdcf2cd29d1b), [`0614f2c`](https://github.com/doctor-school/ds-platform/commit/0614f2c6ac5c52fe7b7b107505c0fdcf2cd29d1b), [`6040122`](https://github.com/doctor-school/ds-platform/commit/6040122fdbe6d98643612e1a3ad851b0861257a0), [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6), [`acf0843`](https://github.com/doctor-school/ds-platform/commit/acf08437deb632da918cb1a07c25f123fa65d15d), [`e712be2`](https://github.com/doctor-school/ds-platform/commit/e712be27b7564e1a925532377002638c1164489b), [`0212f80`](https://github.com/doctor-school/ds-platform/commit/0212f80678da2fb087688192404cf0c5447f1521), [`ede12bc`](https://github.com/doctor-school/ds-platform/commit/ede12bc93eeee678552e81aff9e11ccd818ad9dd), [`d8ab3cf`](https://github.com/doctor-school/ds-platform/commit/d8ab3cfd6532eec4e41db63a5953a4d114c50d82), [`c8c05f2`](https://github.com/doctor-school/ds-platform/commit/c8c05f2845da1edaf3376eeda5a8c0fa103ad8b7), [`b7e60a5`](https://github.com/doctor-school/ds-platform/commit/b7e60a50f125a4c0e587a073d979b3dd0aa7b01a), [`33bb5c4`](https://github.com/doctor-school/ds-platform/commit/33bb5c4db4266b22af15ab557e62c5a78f10e85d), [`efd124c`](https://github.com/doctor-school/ds-platform/commit/efd124c00c6194e5e965b4789b84acf017e74391), [`9e32b66`](https://github.com/doctor-school/ds-platform/commit/9e32b66fb30afe88e56afb74b3a5cdbf37e2f57d), [`6eb85b4`](https://github.com/doctor-school/ds-platform/commit/6eb85b467b431570d069a232582126bccefa24da), [`ee5f0d5`](https://github.com/doctor-school/ds-platform/commit/ee5f0d5cc4b86a1e6dc45722ff88cc03cf690dd5), [`fb38777`](https://github.com/doctor-school/ds-platform/commit/fb387779501473a8c19f1aaf19272b4b4bc3962e), [`7ac7bd1`](https://github.com/doctor-school/ds-platform/commit/7ac7bd1567b47af7d321d87b94a68eb171e2598b), [`0d505a0`](https://github.com/doctor-school/ds-platform/commit/0d505a0452c2579719f4d106978ec4504e6f553f), [`7ce803d`](https://github.com/doctor-school/ds-platform/commit/7ce803d52e9f4dd7df9f71d19d0e912030205174), [`95f8ef7`](https://github.com/doctor-school/ds-platform/commit/95f8ef7a0c9d1a2be9e0d2f530b6c2ad3452e27e), [`d67683f`](https://github.com/doctor-school/ds-platform/commit/d67683f69b9df535d13e9735e2931c1647d18e7f), [`b8e3b43`](https://github.com/doctor-school/ds-platform/commit/b8e3b4300efab5408ebccc70f9b6affdfe6e2eca), [`7068f13`](https://github.com/doctor-school/ds-platform/commit/7068f138748ccdda57597777f439c73794803999), [`f2a95be`](https://github.com/doctor-school/ds-platform/commit/f2a95befe89346d10265b9cea0ceb4c4cfe2396d), [`b35d573`](https://github.com/doctor-school/ds-platform/commit/b35d573a0e9e15c315cf9f8e0c641c5917f9a29f), [`459a4d7`](https://github.com/doctor-school/ds-platform/commit/459a4d750fa1ead35e69f247dbd0c2d342cd76c4), [`e14c930`](https://github.com/doctor-school/ds-platform/commit/e14c930bcf16cf120b706a1757fedb9aa0c822bb), [`75cd103`](https://github.com/doctor-school/ds-platform/commit/75cd103965f30efdb845bff8e26a01517c9aabf3), [`c0c5ca6`](https://github.com/doctor-school/ds-platform/commit/c0c5ca67601210283e4ca28d6619e881196ddcd5), [`1d044ef`](https://github.com/doctor-school/ds-platform/commit/1d044eff367955f42e720b8daede06456f7edafe), [`b4ef887`](https://github.com/doctor-school/ds-platform/commit/b4ef8870accda653433603550d8d4c1a3ccc91d8), [`83a6ac3`](https://github.com/doctor-school/ds-platform/commit/83a6ac363ff91b430a20dcff73b7032f74c22e80), [`93def2c`](https://github.com/doctor-school/ds-platform/commit/93def2ccacfc1543efac5bfa68d4f173110f2754), [`46d306f`](https://github.com/doctor-school/ds-platform/commit/46d306fe67fe63de6527ce6aed9eae7f6545c491), [`826cc75`](https://github.com/doctor-school/ds-platform/commit/826cc75e7b75a785dcd8f88652baf77ccd209bcb), [`84f9123`](https://github.com/doctor-school/ds-platform/commit/84f9123b525232a3e028e0acaf2979adeb078c79), [`4e438b3`](https://github.com/doctor-school/ds-platform/commit/4e438b35bd1ab456f7e0a33dc16a139521ee2ce0), [`55054a8`](https://github.com/doctor-school/ds-platform/commit/55054a8ee23840025ee7bc75cd0bf5da0139df63), [`027b52d`](https://github.com/doctor-school/ds-platform/commit/027b52d85873c669fdaec1c04ccc3b374ad4ddd6), [`dd1392f`](https://github.com/doctor-school/ds-platform/commit/dd1392f5d6f5cd0dc36ec520e9f1f953e6244644), [`9843583`](https://github.com/doctor-school/ds-platform/commit/98435837f4af21a6a4bd8432e85fef8e2284fc00), [`b786f15`](https://github.com/doctor-school/ds-platform/commit/b786f1510cb9b47fb8c03593d0ce49b60da953b4), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`a130564`](https://github.com/doctor-school/ds-platform/commit/a1305649303530f120c97ab77f0589bce0b8ecad), [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055), [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055), [`0387fbe`](https://github.com/doctor-school/ds-platform/commit/0387fbeb2e073e0eed2399531e046462ce0f6629), [`0165568`](https://github.com/doctor-school/ds-platform/commit/01655687edcec8436f0bfe39907d9f592da49c7a), [`d47dab4`](https://github.com/doctor-school/ds-platform/commit/d47dab4959aa16ccdb711e577707f24f933c7fe9), [`e029ee1`](https://github.com/doctor-school/ds-platform/commit/e029ee1295f9d27be72f4c4982d037b80e9f7e16), [`4b40464`](https://github.com/doctor-school/ds-platform/commit/4b40464653dd5dcfec7ebc08be252670cd651c8f), [`218bd42`](https://github.com/doctor-school/ds-platform/commit/218bd4271f37f675da6ff165dd96b81bbf6d9a40), [`a626964`](https://github.com/doctor-school/ds-platform/commit/a6269644e75601b6ec519d93fff60a3eb787216c), [`e4a9c7e`](https://github.com/doctor-school/ds-platform/commit/e4a9c7e2d048fa1d727285fb35edf0216545aafa), [`582571d`](https://github.com/doctor-school/ds-platform/commit/582571de2440d10bb4ec4a2d7bb65326e46daea9), [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d), [`974546f`](https://github.com/doctor-school/ds-platform/commit/974546f8f1b6e3d9b590019138b5f19a4e2ea32d), [`cc92f0e`](https://github.com/doctor-school/ds-platform/commit/cc92f0ea2b9f0f10672a00a232413a33a2f027cf), [`0b5f860`](https://github.com/doctor-school/ds-platform/commit/0b5f8600b5a42537d70c54e938902b7092a81f29), [`c926824`](https://github.com/doctor-school/ds-platform/commit/c926824c5c7de6847ba23b47d9ce2f0ec70852ef), [`7ecb3ee`](https://github.com/doctor-school/ds-platform/commit/7ecb3ee8017672a1b4a8cdcc6f264c88a5896e9f), [`f056564`](https://github.com/doctor-school/ds-platform/commit/f0565641447e7d51af8818b167d616e874420df6), [`423ea8e`](https://github.com/doctor-school/ds-platform/commit/423ea8ed3459fa6c8f1e2f47ba5b7f6850a2f4e2), [`18010a5`](https://github.com/doctor-school/ds-platform/commit/18010a5c55d7463f7bc71918f6bc4438d1cc7967), [`1414aa6`](https://github.com/doctor-school/ds-platform/commit/1414aa60bc31765a8ef3900653b65e8a3b2e4efb), [`a131d18`](https://github.com/doctor-school/ds-platform/commit/a131d18bd386f04e261cf7ae65f748578ce1ffe1), [`07c580f`](https://github.com/doctor-school/ds-platform/commit/07c580ffb677467a9e9cc3954a13524f55ff0c81), [`1ecd8d7`](https://github.com/doctor-school/ds-platform/commit/1ecd8d742da488cb36a8ee9ae6375ec2b961bc81), [`611a7ad`](https://github.com/doctor-school/ds-platform/commit/611a7ad8d82896b4cec5595f9902e15248186251), [`26fc9e7`](https://github.com/doctor-school/ds-platform/commit/26fc9e7c312b3f5a2793fdf4c87f0d465acea284), [`807ef52`](https://github.com/doctor-school/ds-platform/commit/807ef5262ccca61160eb97770819f3491f5a098e), [`a87b36f`](https://github.com/doctor-school/ds-platform/commit/a87b36f47dede4e9c7ebb2509d4a8a11a2e0c695), [`b5a8ead`](https://github.com/doctor-school/ds-platform/commit/b5a8eadc11e92de4c6ee048527173f8d8fb51d73), [`5989849`](https://github.com/doctor-school/ds-platform/commit/59898495b4092111a9f2b19f66b506fde7e154ce), [`fa9238d`](https://github.com/doctor-school/ds-platform/commit/fa9238df95f2a1917f49a3f88645c44a765374e2), [`6ee14be`](https://github.com/doctor-school/ds-platform/commit/6ee14be5fbb3dc90fed3535326d04b87b51b8487), [`91ddb8a`](https://github.com/doctor-school/ds-platform/commit/91ddb8a3af9123e7e2c4ed30465f62920f2a6013), [`35c640c`](https://github.com/doctor-school/ds-platform/commit/35c640c64547c9963608fa361514a5e15c1c1f35), [`eaf07a6`](https://github.com/doctor-school/ds-platform/commit/eaf07a6fbb742a2bcf3a446da59a1ccab8d96942), [`3c6335f`](https://github.com/doctor-school/ds-platform/commit/3c6335f0830d8ca0762028005697f765dd07fe06), [`80329fe`](https://github.com/doctor-school/ds-platform/commit/80329fe41681498c9833477200ed5719f0cca06b), [`ba703cf`](https://github.com/doctor-school/ds-platform/commit/ba703cfbd495ad3b732f43a68ca87fc796ad64f4), [`2d53b9c`](https://github.com/doctor-school/ds-platform/commit/2d53b9ce24edcfdd5232b687f9a378bab8678fde), [`9525710`](https://github.com/doctor-school/ds-platform/commit/95257108d5d6824dd51880f44e310f2144620db8), [`3c48092`](https://github.com/doctor-school/ds-platform/commit/3c48092b9728e1bc5e1ef18c27d1f76c1ee50a4f), [`95a69d9`](https://github.com/doctor-school/ds-platform/commit/95a69d9992029d0b1fbae6e41888d733d11372c0), [`ca9a3e4`](https://github.com/doctor-school/ds-platform/commit/ca9a3e4a643428296f1e9dc5396f53e29881722f), [`ca9a3e4`](https://github.com/doctor-school/ds-platform/commit/ca9a3e4a643428296f1e9dc5396f53e29881722f), [`5ef3dfe`](https://github.com/doctor-school/ds-platform/commit/5ef3dfe8f25ced62cf58270cc93f3a52341fc523), [`1d24fe5`](https://github.com/doctor-school/ds-platform/commit/1d24fe59329d5dcf968229901e64b577dbf0ca0c), [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0), [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0), [`1e9079e`](https://github.com/doctor-school/ds-platform/commit/1e9079e249f094046a38edadc50ae9b8ec709d6e), [`5064784`](https://github.com/doctor-school/ds-platform/commit/506478497fa1b6879a8f26eb60c01db32d145113), [`7f0019a`](https://github.com/doctor-school/ds-platform/commit/7f0019a99e5aa438e65e8b2bbcd6eee4d144d9b6), [`8ae9c15`](https://github.com/doctor-school/ds-platform/commit/8ae9c15f908d94e49a857121c70a4e9390f1ca14), [`247b352`](https://github.com/doctor-school/ds-platform/commit/247b3524c9addd7e7ebf83a19ac8615a79b3e306), [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0), [`c754a6d`](https://github.com/doctor-school/ds-platform/commit/c754a6d5a11e8d72ef26d7cc756cc26cafda3977), [`ed94b36`](https://github.com/doctor-school/ds-platform/commit/ed94b36260d4ef98d16a9d8f0f1e1bdbd33c8449), [`dbc5624`](https://github.com/doctor-school/ds-platform/commit/dbc5624ef3cacf00d7fb60119f5045248fe22299), [`87e7143`](https://github.com/doctor-school/ds-platform/commit/87e7143dd89b7d6d9942f7008f92c64899dd8431), [`1853c46`](https://github.com/doctor-school/ds-platform/commit/1853c46b619aa78d69e4da96c6d5e1a7a02d517d), [`b7e535c`](https://github.com/doctor-school/ds-platform/commit/b7e535c34ce4bbd750c5167f750c3e88dd7b381d), [`61543e5`](https://github.com/doctor-school/ds-platform/commit/61543e5e9ee265515f5eb49ec136d5fa948422f0), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`096f73f`](https://github.com/doctor-school/ds-platform/commit/096f73ff412db2ac636cd04cb624209e7613da93), [`b1e5396`](https://github.com/doctor-school/ds-platform/commit/b1e5396f7a3516895a1e1dcd10a7fd62090d9f61), [`a4c37d2`](https://github.com/doctor-school/ds-platform/commit/a4c37d24812727cbfad64cd969446b0ee234848a), [`e26551d`](https://github.com/doctor-school/ds-platform/commit/e26551d777b683079f7dbed7f68e9ab8475a4508), [`7bb7040`](https://github.com/doctor-school/ds-platform/commit/7bb7040046f9ee2f2f4f0b3c007918bc9d2cba84), [`3ae7607`](https://github.com/doctor-school/ds-platform/commit/3ae7607a52c1143dcd1fae78b854ce627cf94b6b), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`1d53550`](https://github.com/doctor-school/ds-platform/commit/1d535508dc5f0bcb0b82964b12ecc1f74d58b52a), [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0), [`b2aff14`](https://github.com/doctor-school/ds-platform/commit/b2aff149c351d8fb23b197d4816f1cb33289385d), [`5734653`](https://github.com/doctor-school/ds-platform/commit/57346537ff53a3e42223da952d86f50f30eb592e), [`026327e`](https://github.com/doctor-school/ds-platform/commit/026327eb09f34c722b68a6a50e0e2b4a3018003c), [`e33baab`](https://github.com/doctor-school/ds-platform/commit/e33baab31e3f594a62470977270848e733a20fcc), [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd), [`b0d5750`](https://github.com/doctor-school/ds-platform/commit/b0d57504a82e638ebc4475fee62943e90bd85d40), [`37982db`](https://github.com/doctor-school/ds-platform/commit/37982dbaf703cfe17ce5f42e9035bec2dc1717f5), [`0f0ad57`](https://github.com/doctor-school/ds-platform/commit/0f0ad57d1e3223ab7124ff38b1363be43eb579d2), [`2680028`](https://github.com/doctor-school/ds-platform/commit/26800282aa5c1ec2e30bc099b836f8aab06b9c18), [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd), [`103c74d`](https://github.com/doctor-school/ds-platform/commit/103c74deb7f6e51c0467c520ebfd1813272000bb), [`1cb4407`](https://github.com/doctor-school/ds-platform/commit/1cb4407ad373d69480b4c8ebded47bb82161912a), [`bc6cc00`](https://github.com/doctor-school/ds-platform/commit/bc6cc0013ce4aeee6fe3b4e990030a7718a0703f), [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6), [`f497914`](https://github.com/doctor-school/ds-platform/commit/f4979144b471764dc32748ef614dcd4100dde15e), [`5912916`](https://github.com/doctor-school/ds-platform/commit/5912916deaab5efea847a94fada3f0ea232634b1), [`972ccca`](https://github.com/doctor-school/ds-platform/commit/972ccca5d12e9bbe83f2be7c0c4ca90aa9401e9e), [`070ffbb`](https://github.com/doctor-school/ds-platform/commit/070ffbb2c417d824f902b049e0dfcf7d7dcdb088), [`02891dd`](https://github.com/doctor-school/ds-platform/commit/02891ddabcc0dabe65c912e0a8c038cb90e66d9a), [`82697f8`](https://github.com/doctor-school/ds-platform/commit/82697f8e81fdc31989757c83b93a96547eed06a9), [`1c38da8`](https://github.com/doctor-school/ds-platform/commit/1c38da8e126b799f2a8e439942aff81f533dc611), [`5dc1a61`](https://github.com/doctor-school/ds-platform/commit/5dc1a617adcb66eb5716d498b4223a133e6947db), [`e07356d`](https://github.com/doctor-school/ds-platform/commit/e07356d418754d8886f35ad485465fde731907de), [`10b79df`](https://github.com/doctor-school/ds-platform/commit/10b79df97b15616247eb2999b49359c1d6889cda), [`4053361`](https://github.com/doctor-school/ds-platform/commit/40533617334ba73a7d9e53b3bf6c6af38c56d744)]:
  - @ds/auth-flow@1.0.0
  - @ds/design-system@6.0.0
  - @ds/schemas@7.0.0
  - @ds/api-client@3.0.0
  - @ds/events-storefront@1.0.0
  - @ds/event-page@0.2.0
  - @ds/room@1.0.0
  - @ds/room-page@0.2.0
  - @ds/listing@0.2.0
  - @ds/storefront-shell@1.0.0
  - @ds/legal-content@0.2.0
  - @ds/applications@0.2.0
  - @ds/account@0.1.1
  - @ds/product-model@0.1.1

## 1.0.0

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

- [#2008](https://github.com/doctor-school/ds-platform/pull/2008) [`06209df`](https://github.com/doctor-school/ds-platform/commit/06209df8a40e21749ebfac76cc118e65934e2c84) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 028 EARS-2,3,4,5 — the Academy host gains «Документы и контакты» (`/documents`) and the document route `/documents/[slug]`, both thin projections of the shared legal-document blocks: one policy row, the support mailbox with its channel chips and caption, and the operator requisites line. The design system gains the standalone `LegalDocumentList` export the index composes, alongside the `LegalDocument` block that already used it internally.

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

- [#1832](https://github.com/doctor-school/ds-platform/pull/1832) [`439e749`](https://github.com/doctor-school/ds-platform/commit/439e74902873f9c3bb0900e73ad393f7c192be1e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 020 EARS-1: one shared event page on both storefronts (doctor `/events/[slug]`, academy `/webinars/[slug]`)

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

- [#2039](https://github.com/doctor-school/ds-platform/pull/2039) [`da36c9d`](https://github.com/doctor-school/ds-platform/commit/da36c9d42859c3f6baaddca43df55c5746101a39) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 028 EARS-15 — the Academy's `/documents`, `/documents/[slug]` and the segment's
  not-found shell each render a single `main` landmark. The root layout renders
  `{children}` straight into `<body>` and the shared `LegalDocument` block owns
  only its own container, so the content landmark is page-owned on this host; these
  three routes were the only Academy pages missing it. Semantic wrapper only — no
  class, copy, order or layout change.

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

- [#1964](https://github.com/doctor-school/ds-platform/pull/1964) [`c120660`](https://github.com/doctor-school/ds-platform/commit/c1206608e95b365e77ff47563926452287243f32) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Doctor storefront `/account`: the shell's signed-in «Личный кабинет» action now
  resolves to a real route instead of a 404. The account-profile composition (003
  EARS-27/28) is lifted out of the Academy page into the shared
  `@ds/design-system/blocks` `<AccountProfileCard>`, and both storefronts mount that
  one block — the Academy keeps its `next-intl` copy and routes, the doctor host
  passes RU literals, its own `/v1` transport and a storefront landing on sign-out.
  A `null` href hides its row, so no host renders a link it cannot serve. The
  showcase catalogues the new block; the Academy surface itself is unchanged.

- [#1957](https://github.com/doctor-school/ds-platform/pull/1957) [`bf0c6d8`](https://github.com/doctor-school/ds-platform/commit/bf0c6d8b2afebfe00ebe879da0aada0a1c631c3f) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 003 EARS-38 — the login, registration and reset-complete password fields render the show-password toggle, with its copy supplied from the RU message catalog.

- [#1870](https://github.com/doctor-school/ds-platform/pull/1870) [`f3ad99f`](https://github.com/doctor-school/ds-platform/commit/f3ad99fdf399cf7cfec87292ca2d0ed22fb34cfc) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Room composition moved into `@ds/room/ui`: the six room components, the presence channel and the two server reads now live in the shared package, parameterised on a host-injection contract (copy, room API, link component + routes, user-cluster slot). The academy route at `/webinars/[slug]/room` is re-seated as a thin server host projection over `RoomShell` with no render delta.

- [#1878](https://github.com/doctor-school/ds-platform/pull/1878) [`38d7952`](https://github.com/doctor-school/ds-platform/commit/38d79529862e9ef5bf47fbf628500b0042d6dfd7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Interim Academy home mounts the standard app-shell header on / ([#1877](https://github.com/doctor-school/ds-platform/issues/1877)). The
  `@chrome` root slot returned `null`, so `/` was the one portal route without
  the 008 `AppShellHeader`; the interim landing stub carried a bespoke header of
  its own whose «Войти» and `≡` controls were permanently `disabled`. The slot
  now mounts `AppShellHeader` unchanged — logo → `/webinars`, «Эфиры», «Мои
  события», the theme toggle and the real «Войти» → `/login` (avatar → `/account`
  for a signed-in doctor), plus the mobile `≡` dropdown — and the stub's bespoke
  header and its local theme toggle are deleted. This moves the interim page onto
  the canonical 013 design §7 / EARS-16 behaviour; no navigation entry is added
  for a route that does not exist yet (LD-10).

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

- [#1938](https://github.com/doctor-school/ds-platform/pull/1938) [`21eaccf`](https://github.com/doctor-school/ds-platform/commit/21eaccf91069eb31d1c5904dda3b76441d3408d9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 006 EARS-7 — an already-open room degrades to an ended state instead of keeping
  a dead live stream on screen. `RoomApiError` now carries the lifecycle `state`
  parsed from a refusal body; the presence heartbeat promotes a `409` refusal
  whose state is present and not `live` to a one-way `onRoomClosed` latch and
  stops beating. The room shell lifts that phase, so the player slot is replaced
  by the «Эфир завершён» end card (no iframe, no live badge, no restart button),
  the header pill goes neutral without a duration, and the chat composer is
  replaced by a truthful status strip while the message ledger stays readable.
  Both hosts map the four new RU copy keys.

- [#1868](https://github.com/doctor-school/ds-platform/pull/1868) [`f9d3e5b`](https://github.com/doctor-school/ds-platform/commit/f9d3e5b6eec35814298f2a843b209b60f4fb4177) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Extract the webinar room's pure model and browser transport into the shared `@ds/room` package. The portal keeps its room components and re-export shims, so there is no behaviour or render change; only import paths move.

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
- Updated dependencies [[`4e48d2a`](https://github.com/doctor-school/ds-platform/commit/4e48d2a98cb2c288db9c589bc6fc96da43f00401), [`09bd1d8`](https://github.com/doctor-school/ds-platform/commit/09bd1d88842c7faf45db3fc5aae189fd05144c2c), [`bd198c3`](https://github.com/doctor-school/ds-platform/commit/bd198c33d326750623b73ecea4e9cd6239abab32), [`7aba7ae`](https://github.com/doctor-school/ds-platform/commit/7aba7aef5843d34245b07b7fd52b021ff297eaa8), [`68f69b3`](https://github.com/doctor-school/ds-platform/commit/68f69b3bae1407c506891d046919583becc0ac63), [`034671c`](https://github.com/doctor-school/ds-platform/commit/034671c37e60bfd8193e9b8fb1288ed2b7afdf2d), [`98d9509`](https://github.com/doctor-school/ds-platform/commit/98d9509a65216edfd8d6c99a9074b82d011e4cd9), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`c120660`](https://github.com/doctor-school/ds-platform/commit/c1206608e95b365e77ff47563926452287243f32), [`f93d81c`](https://github.com/doctor-school/ds-platform/commit/f93d81c444ebf021f0562c18e8b76b3dc4354bd2), [`e926d75`](https://github.com/doctor-school/ds-platform/commit/e926d75c9c71037687fc25de37e41539a3ba3d6d), [`06209df`](https://github.com/doctor-school/ds-platform/commit/06209df8a40e21749ebfac76cc118e65934e2c84), [`6484a11`](https://github.com/doctor-school/ds-platform/commit/6484a11ff00db3e4ced30227c64ed5b251bf5c4d), [`654f3ba`](https://github.com/doctor-school/ds-platform/commit/654f3baaf2dd8772de1820e2199baa982d539102), [`a846acd`](https://github.com/doctor-school/ds-platform/commit/a846acd36863bcd6b6ad0c6aad5ba477e6f6c839), [`8c54c06`](https://github.com/doctor-school/ds-platform/commit/8c54c06f7f4ce452eb2665d4680d1ce80fe87ad1), [`f3ad99f`](https://github.com/doctor-school/ds-platform/commit/f3ad99fdf399cf7cfec87292ca2d0ed22fb34cfc), [`ec001b1`](https://github.com/doctor-school/ds-platform/commit/ec001b1c6cce81169ef056c3c09dffec5df3460b), [`04fa58f`](https://github.com/doctor-school/ds-platform/commit/04fa58f9dcbbc0131e30bdb3cd0bb52413c05d9d), [`d565d04`](https://github.com/doctor-school/ds-platform/commit/d565d049c4597b7ab2e30d34ec673f110abcfaf7), [`a846acd`](https://github.com/doctor-school/ds-platform/commit/a846acd36863bcd6b6ad0c6aad5ba477e6f6c839), [`bc18826`](https://github.com/doctor-school/ds-platform/commit/bc188260cc26a6781c4fe1ff9f3bb4f7ae73a727), [`d32a070`](https://github.com/doctor-school/ds-platform/commit/d32a07089ea8b9c36f8cb085cc610d238042a70e), [`e6f4eba`](https://github.com/doctor-school/ds-platform/commit/e6f4eba29b04faac067a62ad4ce9b7fcdb09cb32), [`9ea994f`](https://github.com/doctor-school/ds-platform/commit/9ea994fb52a731be7a183181f8753367386de3bf), [`57ef112`](https://github.com/doctor-school/ds-platform/commit/57ef11212e6cab3c3dde3029775688ff9cc74ed4), [`d04e10a`](https://github.com/doctor-school/ds-platform/commit/d04e10a0c24dce99c573cc33862e8ef8bc64e823), [`0e0f1cf`](https://github.com/doctor-school/ds-platform/commit/0e0f1cf895748b9185ab44e5055044ba36a37a57), [`bf0c6d8`](https://github.com/doctor-school/ds-platform/commit/bf0c6d8b2afebfe00ebe879da0aada0a1c631c3f), [`8f5ea39`](https://github.com/doctor-school/ds-platform/commit/8f5ea39ead9446fef812425d5f4e3ae9bd723495), [`71f382c`](https://github.com/doctor-school/ds-platform/commit/71f382ce9b17e97ad947da94773143c378f9179e), [`29aca1e`](https://github.com/doctor-school/ds-platform/commit/29aca1efe2e468cd5ab02ea87176e5e64ea2c3c6), [`6ac683b`](https://github.com/doctor-school/ds-platform/commit/6ac683b8bf94663a55cb6dbab542aa851220bba5), [`0e0f1cf`](https://github.com/doctor-school/ds-platform/commit/0e0f1cf895748b9185ab44e5055044ba36a37a57), [`b6f0fcd`](https://github.com/doctor-school/ds-platform/commit/b6f0fcde0872ac1c9517498cfb101cac3c42fd09), [`21eaccf`](https://github.com/doctor-school/ds-platform/commit/21eaccf91069eb31d1c5904dda3b76441d3408d9), [`f9d3e5b`](https://github.com/doctor-school/ds-platform/commit/f9d3e5b6eec35814298f2a843b209b60f4fb4177), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`439e749`](https://github.com/doctor-school/ds-platform/commit/439e74902873f9c3bb0900e73ad393f7c192be1e), [`5a8e03f`](https://github.com/doctor-school/ds-platform/commit/5a8e03f0746ffcc3b8fb7260d906785f4b7b9a0e), [`cdd7b52`](https://github.com/doctor-school/ds-platform/commit/cdd7b52c9c64d27c976c08f4060b64f0c54830bd), [`dad13c3`](https://github.com/doctor-school/ds-platform/commit/dad13c3628625ef2ac5b67bcb4cc144b299ebb71), [`dfe3a50`](https://github.com/doctor-school/ds-platform/commit/dfe3a5098073a4d57d4656d21dd8e5b801748970), [`836cad8`](https://github.com/doctor-school/ds-platform/commit/836cad87fd5691ddfbcea3614cf1c3df4ca6b321), [`df90729`](https://github.com/doctor-school/ds-platform/commit/df9072929a7084b3b259d727f7081e45c68cdb30), [`c734f7b`](https://github.com/doctor-school/ds-platform/commit/c734f7b8df04c6514550da38894ffd681f702f86), [`222667b`](https://github.com/doctor-school/ds-platform/commit/222667baccba9cfcf0b7671a582f68127db4c99c), [`68ba282`](https://github.com/doctor-school/ds-platform/commit/68ba2821bfede1afd2d10cef8e62974450e2c889)]:
  - @ds/design-system@5.4.0
  - @ds/events-storefront@0.1.0
  - @ds/room@0.1.0
  - @ds/schemas@6.0.0
  - @ds/legal-content@0.1.0

## 0.20.0

### Minor Changes

- [#1685](https://github.com/doctor-school/ds-platform/pull/1685) [`ea28861`](https://github.com/doctor-school/ds-platform/commit/ea2886168662925eb58ad522633e4a9f2bca40da) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Platform-wide post-login return-to-origin (014 EARS-6): a visitor who authenticates from a login-gated page is landed back on the page they were trying to consume — through registration, email verification and sign-in alike — and the target is consumed exactly once. Hostile targets (absolute, protocol-relative and backslash-escaped hosts) are dropped to the surface default landing rather than followed.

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

### Patch Changes

- [#1697](https://github.com/doctor-school/ds-platform/pull/1697) [`e987b7c`](https://github.com/doctor-school/ds-platform/commit/e987b7cb853b614bef9f901b9dba7adfd3db233b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 014 EARS-7 — the «запись готовится» plaque and an honest player failure boundary. An ended event whose recording is not published yet now shows the plaque in the player position, carrying the operator's own readiness day («до 18 июля», year appended across a year boundary) or an honest date-free line when no day was committed; it clears itself the moment something is published, because it derives purely from the recording projection state on a per-request render. Adds the `WebinarRecordingPlaque` design-system primitive. Also adds the portal's recording-player failure boundary: an embed that errors or delivers nothing within 12s is replaced by an explicit «Запись временно недоступна» message plus a retry that re-creates the frame — no silent dead or forever-spinning player. The boundary component is mounted by the player slice ([#1343](https://github.com/doctor-school/ds-platform/issues/1343)).
- Updated dependencies [[`f8cb3f9`](https://github.com/doctor-school/ds-platform/commit/f8cb3f93c6c2512433a5840afcbdbbb0ef28a712), [`ea28861`](https://github.com/doctor-school/ds-platform/commit/ea2886168662925eb58ad522633e4a9f2bca40da), [`77d8a33`](https://github.com/doctor-school/ds-platform/commit/77d8a3369f6e5fb0cd4d8e6d2df692367d76c793), [`e987b7c`](https://github.com/doctor-school/ds-platform/commit/e987b7cb853b614bef9f901b9dba7adfd3db233b)]:
  - @ds/schemas@5.0.0
  - @ds/design-system@5.3.0

## 0.19.0

### Minor Changes

- [#1651](https://github.com/doctor-school/ds-platform/pull/1651) [`1ec641e`](https://github.com/doctor-school/ds-platform/commit/1ec641e59b849a2e728c4bdbfdf7486a31fd6825) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Give cursor-paged feeds an honest paging control. `<Pagination>` gains an additive `mode="cursor"` shape — «Назад» / current page / «Вперёд», rendered only where a page actually exists — alongside the unchanged default numbered mode, and `<EventList>` passes it through (`paginationMode="cursor"` with `hasPrevious` / `hasNext`). The portal's webinar archive, a cursor feed with no knowable total, stops fabricating a page count and rendering page numbers that did nothing when clicked; its `?cursorTrail=` is now a bounded window of the cursors «Назад» can use instead of growing with every page forward.

- [#1625](https://github.com/doctor-school/ds-platform/pull/1625) [`89e24a2`](https://github.com/doctor-school/ds-platform/commit/89e24a2b49f59887977271210b7ea5b333e339ad) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Add the shared, controlled `EventList` and the Academy `/webinars` upcoming/past tabs. The public event feed now exposes an opaque cursor page with tab counts; ended events are newest-first and carry the canonical batch-resolved recording state. Academy keeps URL state for tabs, facets, cursor/page and week/month view while preserving its registered-event overlay.

- [#1650](https://github.com/doctor-school/ds-platform/pull/1650) [`583f56d`](https://github.com/doctor-school/ds-platform/commit/583f56d0e9e5f8a5c47461a2b123fe57848007a8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - [#1640](https://github.com/doctor-school/ds-platform/issues/1640): the public `/webinars` listing no longer 500s on a malformed `?cursor=`.
  A cursor the api rejects (the published `CURSOR_INVALID` code) is treated as "start
  from the first page" instead of throwing, via the new `InvalidEventCursorError` /
  `fetchEventListingWithCursorFallback` exports in `apps/portal/lib/public-events.ts`.
  The listing then redirects to the canonical `/webinars` URL, so `cursor`,
  `cursorTrail` and `page` all clear together and the visitor is left on a clean,
  shareable link rather than a stale deep link.

### Patch Changes

- Updated dependencies [[`de51447`](https://github.com/doctor-school/ds-platform/commit/de5144764860d6e3c009330d7ea4d667316be367), [`3833f11`](https://github.com/doctor-school/ds-platform/commit/3833f1177f9fc93d47cdc75469582069a0eb9a4b), [`1ec641e`](https://github.com/doctor-school/ds-platform/commit/1ec641e59b849a2e728c4bdbfdf7486a31fd6825), [`3a13d7c`](https://github.com/doctor-school/ds-platform/commit/3a13d7cca9ec57062a8c102ef811471a7eb86651), [`89e24a2`](https://github.com/doctor-school/ds-platform/commit/89e24a2b49f59887977271210b7ea5b333e339ad), [`e1b771f`](https://github.com/doctor-school/ds-platform/commit/e1b771fdeddc55990c67a5f903aba280d7d174b4), [`2d76e79`](https://github.com/doctor-school/ds-platform/commit/2d76e794ab7ef5d6ea937f2755d9819ef833042e), [`16dfd8b`](https://github.com/doctor-school/ds-platform/commit/16dfd8bb0388caff1a91032ee44d6c3ade0528ad), [`2883a90`](https://github.com/doctor-school/ds-platform/commit/2883a90d978fe1aa51edcb409ef9984fabdc585e), [`f9b61ce`](https://github.com/doctor-school/ds-platform/commit/f9b61ce678f906c31abcba507f3eff8e639e2c54), [`ba859b3`](https://github.com/doctor-school/ds-platform/commit/ba859b3d90fe7a9436dd677f92045ccbd79e8dbb), [`9ee8b78`](https://github.com/doctor-school/ds-platform/commit/9ee8b78b7b3c575a5cf8ae425517040baaaf8cae), [`dc0fcf9`](https://github.com/doctor-school/ds-platform/commit/dc0fcf9f5c7ef1569003552b244be654229c9f06), [`b1533e3`](https://github.com/doctor-school/ds-platform/commit/b1533e318780e09c96689bb7de54283bf09c0e69)]:
  - @ds/design-system@5.2.0
  - @ds/schemas@4.0.0

## 0.18.6

### Patch Changes

- Updated dependencies [[`efb730f`](https://github.com/doctor-school/ds-platform/commit/efb730f3fce255c9cbd9eee0de7cfd4ac4791d13), [`d2237c2`](https://github.com/doctor-school/ds-platform/commit/d2237c2f75e308574a7e6f1b01f8b3c1fa265a5c)]:
  - @ds/schemas@3.4.0
  - @ds/design-system@5.1.3

## 0.18.5

### Patch Changes

- Updated dependencies [[`f1a6062`](https://github.com/doctor-school/ds-platform/commit/f1a606231c5c3c5ead47465023db479fb4d3b416)]:
  - @ds/schemas@3.3.0
  - @ds/design-system@5.1.2

## 0.18.4

### Patch Changes

- Updated dependencies [[`f81468d`](https://github.com/doctor-school/ds-platform/commit/f81468d52165898f8c7b1f0de553917f4d0ed18b), [`2226016`](https://github.com/doctor-school/ds-platform/commit/222601672d17079eb06914a34dd894b6993dc4c3), [`d388a70`](https://github.com/doctor-school/ds-platform/commit/d388a70455b8c04eb9fe69fbb534da2765fe25a5)]:
  - @ds/schemas@3.2.0
  - @ds/design-system@5.1.1

## 0.18.3

### Patch Changes

- Updated dependencies [[`f17dca0`](https://github.com/doctor-school/ds-platform/commit/f17dca0366368a3b59dedb6e8c7aa604081eaca5), [`1789e78`](https://github.com/doctor-school/ds-platform/commit/1789e785c2e129a8876389215cf67e9a8d72bb63)]:
  - @ds/schemas@3.1.0
  - @ds/design-system@5.1.0

## 0.18.2

### Patch Changes

- [#1408](https://github.com/doctor-school/ds-platform/pull/1408) [`1c7c856`](https://github.com/doctor-school/ds-platform/commit/1c7c856a177f1592d3e781ba2a4390a5eec74e48) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Pin `next` to 16.3.0 in the portal and admin apps. Next 16.3.1 bumps its `@swc/helpers`
  dependency to 0.5.23, whose export map adds a `module-sync` condition that Node ≥22.10
  honours in `require()` — the runtime then resolves `@swc/helpers/_/*` to `esm/*.js`, while
  Next's output-file tracing still copies only the `cjs/*.cjs` variants into
  `.next/standalone`. The standalone production images therefore crash-loop at boot with
  `MODULE_NOT_FOUND` before serving a single request.
- Updated dependencies [[`74a1731`](https://github.com/doctor-school/ds-platform/commit/74a173134347ad1bafad8b54e3e16d62a4d8ec33), [`717921a`](https://github.com/doctor-school/ds-platform/commit/717921ab7da5745cff5f833bbbc049736b6a96d3)]:
  - @ds/schemas@3.0.0
  - @ds/design-system@5.0.0

## 0.18.1

### Patch Changes

- [#1369](https://github.com/doctor-school/ds-platform/pull/1369) [`b0a2e9a`](https://github.com/doctor-school/ds-platform/commit/b0a2e9a913cb5bac48e20b9670459e8ce42be4f1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 013 EARS-15 — post-login landing is the visitor's return target, `/webinars` by default. Fixes the live US-10 regression: `/` now serves the Academy landing instead of redirecting to the discovery listing, so a doctor completing login, registration or verification with no valid return target was stranded on marketing copy. A captured safe same-origin target still wins; a cross-origin or protocol-relative target is rejected in favour of the default.
- Updated dependencies [[`fde1591`](https://github.com/doctor-school/ds-platform/commit/fde1591457f63310d24ad5867b08695c7c263da2)]:
  - @ds/schemas@2.3.0
  - @ds/design-system@4.2.0

## 0.18.0

### Minor Changes

- [#1313](https://github.com/doctor-school/ds-platform/pull/1313) [`272c53e`](https://github.com/doctor-school/ds-platform/commit/272c53efe500d086b8e1e076d32e0144763745ad) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Publish the approved static Academy home at the public portal root.

- [#1318](https://github.com/doctor-school/ds-platform/pull/1318) [`e556fbf`](https://github.com/doctor-school/ds-platform/commit/e556fbfd119d19f5940a5f4dc83aec0501359cd7) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Enable the Academy partnership form with accessible validation and private, idempotent JSON persistence.

### Patch Changes

- Updated dependencies [[`e556fbf`](https://github.com/doctor-school/ds-platform/commit/e556fbfd119d19f5940a5f4dc83aec0501359cd7)]:
  - @ds/design-system@4.1.0

## 0.17.1

### Patch Changes

- Updated dependencies [[`823f0d3`](https://github.com/doctor-school/ds-platform/commit/823f0d319994754e6eb24092508ff5c76189cb88), [`d6b365f`](https://github.com/doctor-school/ds-platform/commit/d6b365fbeb28732c2b561f78b420ea060e96970b), [`40f50a8`](https://github.com/doctor-school/ds-platform/commit/40f50a8d316a17b00642d78de8bc64439ab0464d), [`2114512`](https://github.com/doctor-school/ds-platform/commit/2114512b17822587280804a012b875e1512d4343)]:
  - @ds/schemas@2.2.0
  - @ds/design-system@4.0.2

## 0.17.0

### Minor Changes

- [#1179](https://github.com/doctor-school/ds-platform/pull/1179) [`ad8edb2`](https://github.com/doctor-school/ds-platform/commit/ad8edb2bd7e5a942c70f9c729f073032a2e97878) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Enable Yandex SmartCaptcha on the production authentication surfaces: the portal now renders the widget and the API validates its token on protected actions.

### Patch Changes

- [#1183](https://github.com/doctor-school/ds-platform/pull/1183) [`8a50824`](https://github.com/doctor-school/ds-platform/commit/8a5082410c6638411ec1a6d15a28af760aeb3e10) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Keep the production SmartCaptcha site key available when deploying a clean portal tree.

- [#1187](https://github.com/doctor-school/ds-platform/pull/1187) [`2526447`](https://github.com/doctor-school/ds-platform/commit/25264470e8bf4d36c9522d9219842633ba655d48) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Run SmartCaptcha invisibly on demand, follow the portal theme, and show truthful retry feedback without repeating checks on code-confirmation steps.

## 0.16.1

### Patch Changes

- [#1163](https://github.com/doctor-school/ds-platform/pull/1163) [`5e7a53e`](https://github.com/doctor-school/ds-platform/commit/5e7a53e4192f8983b6c661e2607481111fc891f6) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - In-room player failure states — watchdog + truthful status + bounded retry (006 EARS-18, [#1162](https://github.com/doctor-school/ds-platform/issues/1162)).

  A webinar stream that mounts but never starts playing (a provider CDN-edge stall, an
  embedding-disabled video) no longer leaves the doctor staring at a silent black
  frame. The room runs a provider-agnostic **watchdog** (a cross-origin iframe is
  opaque, and `iframe.onload` fires even on a provider error page, so it is never a
  success signal), and grades a stall so the status is never untruthful:

  - **CONFIRMED** — an observed provider error, or a stall AFTER the provider handshake
    was established (a real signal loss). The room covers the embed with a specific
    truthful overlay, **auto-retries a bounded number of times** (`PLAYER_MAX_AUTO_RETRIES`),
    then offers an in-room **«Перезапустить плеер»**.
  - **SUSPECTED** — a watchdog stall with no positive signal ever seen (vk + cdnvideo
    always — no parent API; youtube/rutube when no handshake arrived). The room can NOT
    prove the stream failed, so it shows a **non-covering advisory banner** beside the
    still-visible, still-interactive embed and does **not** auto-retry (an auto re-create
    would interrupt a possibly-healthy stream) — manual restart only.

  Both remedies stay in the room — **never** a full page reload, **never** an off-platform
  link. Where a provider exposes a parent-observable API the room layers its signals on
  top: **youtube** (IFrame Player API) establishes the handshake, clears the watchdog on
  the playing state, and maps `onError` to distinct copy — 101/150 «встраивание отключено
  владельцем» vs 100 «видео недоступно»; **rutube** (postMessage JSON API) establishes on
  `player:ready`, clears on `player:changeState(playing)`, surfaces a generic confirmed
  failure on `player:error`. A playing signal at any point clears the status (provider
  self-heal / CDN failover). Presence capture (EARS-4/5) is fully decoupled — a
  failed/retrying/suspected player never pauses or resets the heartbeat.

## 0.16.0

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

### Patch Changes

- Updated dependencies [[`88bc412`](https://github.com/doctor-school/ds-platform/commit/88bc412cb3620e83202979c9026e8505d3a696d1), [`7355ade`](https://github.com/doctor-school/ds-platform/commit/7355adea6c7d76b471deecdee774f339ce049750)]:
  - @ds/schemas@2.1.0
  - @ds/design-system@4.0.1

## 0.15.0

### Minor Changes

- [#1153](https://github.com/doctor-school/ds-platform/pull/1153) [`326df3c`](https://github.com/doctor-school/ds-platform/commit/326df3cce477af6792d9f282e594888784cab69a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(006): show viewer display names in the webinar-room live chat (EARS-17, [#1121](https://github.com/doctor-school/ds-platform/issues/1121))

  A chat message now carries the poster's own display name so every participant sees who is speaking, instead of the anonymized «Участник <tag>» label (owner decision 2026-07-23, Option A — a reversal of the earlier «visible only to you» stance for names collected under the JIT room-entry prompt).

  - **`@ds/schemas`** (major — chat-identity field-semantics change): `RoomChatMessageSchema` gains `authorName: z.string().min(1).nullish()`. The field is **nullish** (nullable + optional) so a poster with no name set carries `null` and legacy history minted before the field existed (the key absent) still parses — the portal coalesces both to the tag fallback. No migration/backfill; the `users.display_name` column already ships (EARS-14).
  - **`@ds/api`**: the `PostChatMessage` path resolves the poster's own `display_name` alongside their `authorTag` and stamps it into the fanned-out payload; `authorName: null` when unset — never a name fabricated from email/roster identity. The stable non-PII `authorTag` still rides every payload as the self-identity key.
  - **`@ds/portal`**: the chat row renders the author's real name for others, «Вы» for the reader's own message, and «Участник <tag>» when `authorName` is null/absent. The JIT «Имя и фамилия» prompt copy now discloses «Ваше имя будут видеть участники чата эфира», replacing the old «видно только вам» promise.

- [#1151](https://github.com/doctor-school/ds-platform/pull/1151) [`807887e`](https://github.com/doctor-school/ds-platform/commit/807887e60668264b467e943f61d2e7e30ebbb335) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(006): Twitch-model webinar room — maximized player, viewport-bounded shell, collapsible minimal chat ([#1123](https://github.com/doctor-school/ds-platform/issues/1123))

  `WebinarRoomLayout` is reworked from the `1fr 400px` page-flow grid to a viewport-bounded flex shell: the page no longer scrolls, the player region is maximized (the embed iframe fills a dark letterbox, no custom player chrome — EARS-9), a one-line context strip sits under it, and the desktop chat is a 340px aside that collapses to a 44px rail with a live unread badge. The chat ledger becomes Twitch-minimal — borderless single-paragraph rows (no timestamps/avatars), `flex-col-reverse` stick-to-bottom with a «Новые сообщения ↓» chip, composer pinned. BREAKING: the primitive's props changed (new required `contextStrip`, `chatHeading`, `collapseLabel`, `expandLabel`; `context` now the mobile info-tab block; `player` is region content, not its own aspect box).

### Patch Changes

- Updated dependencies [[`326df3c`](https://github.com/doctor-school/ds-platform/commit/326df3cce477af6792d9f282e594888784cab69a), [`807887e`](https://github.com/doctor-school/ds-platform/commit/807887e60668264b467e943f61d2e7e30ebbb335)]:
  - @ds/schemas@2.0.0
  - @ds/design-system@4.0.0

## 0.14.4

### Patch Changes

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

- Updated dependencies [[`f09fecd`](https://github.com/doctor-school/ds-platform/commit/f09fecd905942d611f80717fdf69c465d4efa244)]:
  - @ds/design-system@3.1.0

## 0.14.3

### Patch Changes

- [#1132](https://github.com/doctor-school/ds-platform/pull/1132) [`9bd781f`](https://github.com/doctor-school/ds-platform/commit/9bd781ff5ca08e17437f6993b1b1bce250a74159) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(room): the live chat survives a full webinar instead of falling back to the empty-state ~78 min in ([#1124](https://github.com/doctor-school/ds-platform/issues/1124)). A dropped or terminated Centrifugo connection is now truthful — a transient drop shows a reconnecting banner while the SDK retries, a terminal disconnect prompts a reload — and an established conversation is never silently replaced by «Пока нет сообщений». Paired with raising the Centrifugo `room` history retention to span a full webinar + margin (both dev-stand and prod configs), a mid-webinar reload/resubscribe hydrates the recent conversation instead of an empty pane over a live room.

- [#1136](https://github.com/doctor-school/ds-platform/pull/1136) [`3954bef`](https://github.com/doctor-school/ds-platform/commit/3954befff03dace5190d621883325d77e6389c08) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Room live «N врачей в комнате» presence count (006 EARS-5, [#1122](https://github.com/doctor-school/ds-platform/issues/1122)): lock the client
  ack→header refresh path with a component regression test (increment, decrement, and
  the inter-beat cadence gap that read as "frozen without a reload"), and stop the
  heartbeat loop swallowing a failed beat with zero signal — a refused beat, schema
  drift, or a transport failure now leaves a dev-visible `console.debug` breadcrumb
  (best-effort loop unchanged: no user-facing error, no retry, last count held).

## 0.14.2

### Patch Changes

- [#1114](https://github.com/doctor-school/ds-platform/pull/1114) [`2a93282`](https://github.com/doctor-school/ds-platform/commit/2a93282821814ce2d0b08f6cdf96e9f21df76739) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(portal): the logged-in «Участвовать» one-tap CTA now registers via a real
  `<form>` + server action, so it works before hydration — on a weak network where
  the JS bundle is slow or fails to load, the button is no longer dead. The hydrated
  path keeps today's in-place one-tap (client POST + `router.refresh()`, no
  navigation); both arms are server-side idempotent (005 EARS-1/EARS-3).

- [#1116](https://github.com/doctor-school/ds-platform/pull/1116) [`62892f6`](https://github.com/doctor-school/ds-platform/commit/62892f683c34885bb02b760480f4fb68b0283c7e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix: the alphanumeric registration / password-reset verification code no longer traps mobile users on a digits-only keyboard ([#1110](https://github.com/doctor-school/ds-platform/issues/1110)). `OtpField` (and `OtpFocusScreen`, which forwards it) gain a **required** `charset: "alphanumeric" | "numeric"` prop: the slotted variant now requests `inputMode="text"` + `autoCapitalize="characters"` for alphanumeric codes so a phone shows the full keyboard, and `inputMode="numeric"` for the digit login OTP. `/verify` and `/reset` pass `charset="alphanumeric"`; `/login` passes `charset="numeric"`.

  BREAKING (`@ds/design-system`): `charset` is a required prop on `OtpField` and `OtpFocusScreen` — every slotted call site must declare its code's character set (no silent default, so no surface can inherit the wrong mobile keypad).

- Updated dependencies [[`62892f6`](https://github.com/doctor-school/ds-platform/commit/62892f683c34885bb02b760480f4fb68b0283c7e), [`c717a70`](https://github.com/doctor-school/ds-platform/commit/c717a70e3c587ffbec36239bc030d64dc724f765)]:
  - @ds/design-system@3.0.0

## 0.14.1

### Patch Changes

- [#1081](https://github.com/doctor-school/ds-platform/pull/1081) [`7bc26d2`](https://github.com/doctor-school/ds-platform/commit/7bc26d26c61faa1ba39ce331eebb7e93c9bf8321) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(portal): /verify «Не удалось определить аккаунт» error now says «Зарегистрируйтесь заново, чтобы получить новый код, или войдите в существующий аккаунт» — the old «Откройте ссылку из письма» wording contradicted the code-only verification contract (003-design §13).

- [#1106](https://github.com/doctor-school/ds-platform/pull/1106) [`ed20987`](https://github.com/doctor-school/ds-platform/commit/ed20987d218db527e1b419a6843521fe032c8adf) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Unify the discovery front-door on one canonical route (owner verdict [#7](https://github.com/doctor-school/ds-platform/issues/7) follow-up, [#1105](https://github.com/doctor-school/ds-platform/issues/1105)). `/` now permanent-redirects to `/webinars`, and nav «Эфиры» + the logo point straight at `/webinars` — a single listing route with the «Неделя / Месяц» switchers, retiring the second, switcher-less front-door hero.

- [#1079](https://github.com/doctor-school/ds-platform/pull/1079) [`5b725d7`](https://github.com/doctor-school/ds-platform/commit/5b725d733f653a6d45cc8c2bffaba85764aaad26) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Month view Stage-B rework [#2](https://github.com/doctor-school/ds-platform/issues/2) ([#1075](https://github.com/doctor-school/ds-platform/issues/1075), owner verdict [#2](https://github.com/doctor-school/ds-platform/issues/2) at [#1052](https://github.com/doctor-school/ds-platform/issues/1052)): a day cell's muted background now marks weekends and out-of-month filler ONLY — an empty weekday keeps the card surface (the date ink keeps the canvas past/weekend/empty rule); the legend's bottom-right month link is always-on and always targets the displayed month + 1 (year boundary included), no longer derived from per-month event counts.

- [#1083](https://github.com/doctor-school/ds-platform/pull/1083) [`4e09ff2`](https://github.com/doctor-school/ds-platform/commit/4e09ff212b6fb808f4e0c7b70cf72f1b84cc3f8c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Month view Stage-B rework [#3](https://github.com/doctor-school/ds-platform/issues/3) ([#1080](https://github.com/doctor-school/ds-platform/issues/1080), owner verdict [#3](https://github.com/doctor-school/ds-platform/issues/3) at [#1052](https://github.com/doctor-school/ds-platform/issues/1052)): the calendar surfaces (month grid, week listing, hero inner bands) span the full canvas 1240px content column at desktop, and the app-shell header renders the canvas light-theme blue `#2D84F2` — one continuous band with the hero poster (both via `@ds/design-system` tokens, no component change); the month-fidelity e2e pins the 1240px grid content width, the header/hero colour seam in both themes, and the live pill's 700 text weight. AA on the light blue.500 band (owner pick, Mode-a): the desktop nav links enlarge to the WCAG large-text tier (`text-xl` 20px, weight 700 — the ≥3:1 large/bold carve-out; underline-active treatment unchanged), and the white header chips (Войти / avatar / mobile ≡) switch their ink from `header` to the new `header-chip-foreground` canvas navy `#114D9E` (8.14:1 on white, both themes).

- [#1101](https://github.com/doctor-school/ds-platform/pull/1101) [`6b6b36f`](https://github.com/doctor-school/ds-platform/commit/6b6b36f4267a96bb696a98acdf53024a7037d3cd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Month view Stage-B rework [#4](https://github.com/doctor-school/ds-platform/issues/4) (004, [#1098](https://github.com/doctor-school/ds-platform/issues/1098)): the «Неделя» and «Месяц» panes of
  `/webinars` now share one static `CalendarShell` — a single navy hero + 1240px
  content column — so switching views no longer jumps the header band or column
  edges (owner verdict [#3](https://github.com/doctor-school/ds-platform/issues/3)). The month toolbar's picker trigger, ‹ › pager and
  «Сегодня» adopt the DS `Button` `outline` states; the view switcher's inactive
  segment adopts the `Button` `ghost` states (owner verdicts [#1](https://github.com/doctor-school/ds-platform/issues/1)/[#2](https://github.com/doctor-school/ds-platform/issues/2)). The month picker
  now pages years in place across a displayed-year ±1 window (owner verdict [#4](https://github.com/doctor-school/ds-platform/issues/4)), and a
  future month shows a «← <prev month>» return link (owner verdict [#5](https://github.com/doctor-school/ds-platform/issues/5)). The `/`
  front-door listing is unchanged.

- [#1104](https://github.com/doctor-school/ds-platform/pull/1104) [`2ff3a77`](https://github.com/doctor-school/ds-platform/commit/2ff3a77344b9f691603f8f433a57d4a7a3adbaf3) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Month view Stage-B rework [#5](https://github.com/doctor-school/ds-platform/issues/5) (004, [#1102](https://github.com/doctor-school/ds-platform/issues/1102), owner verdict [#6](https://github.com/doctor-school/ds-platform/issues/6)): three fixes. (1) The
  month toolbar's four controls (picker trigger, ‹, ›, «Сегодня») now render one equal
  height. (2) The «Неделя» pane's list body gains desktop top clearance so its first
  day-group heading no longer rides up onto the navy hero band — a regression from
  [#1098](https://github.com/doctor-school/ds-platform/issues/1098)'s shared-`CalendarShell` unification; the shell geometry (hero/column/switcher)
  is unchanged. (3) The picker year ‹ › stepper now pages in place for ≥3 consecutive
  steps in either direction before any edge (window widened to displayed year ±3), and
  the edge-fallback navigation re-centres on the year just BEYOND the edge so the step
  always advances instead of re-centring on the year already displayed.

- [#1094](https://github.com/doctor-school/ds-platform/pull/1094) [`77931ba`](https://github.com/doctor-school/ds-platform/commit/77931bae0b435ae6af9238a9d195c95b8ab5638e) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Navy light-theme top ([#1085](https://github.com/doctor-school/ds-platform/issues/1085), owner verdict [#4](https://github.com/doctor-school/ds-platform/issues/4) at [#1052](https://github.com/doctor-school/ds-platform/issues/1052)): the desktop app-shell nav links revert from the [#1083](https://github.com/doctor-school/ds-platform/issues/1083) large-text tier (`text-xl`) to their pre-[#1083](https://github.com/doctor-school/ds-platform/issues/1083) size — `font-bold` (700) inheriting the nav container's `text-sm` (14px). On the now-navy blue.700 header band the inactive `opacity-80` tier composites to ≥6:1 (the historical AA-clean state), so the reds the [#1083](https://github.com/doctor-school/ds-platform/issues/1083) flip introduced on the resting nav tier and the theme-toggle glyph dissolve. No behavioural change beyond size/weight; press-state re-anchoring ([#1007](https://github.com/doctor-school/ds-platform/issues/1007)) untouched.

- Updated dependencies [[`6e69dca`](https://github.com/doctor-school/ds-platform/commit/6e69dca014cddd58fe3d3fb3948dfe1b24143540), [`5b725d7`](https://github.com/doctor-school/ds-platform/commit/5b725d733f653a6d45cc8c2bffaba85764aaad26), [`4e09ff2`](https://github.com/doctor-school/ds-platform/commit/4e09ff212b6fb808f4e0c7b70cf72f1b84cc3f8c), [`6b6b36f`](https://github.com/doctor-school/ds-platform/commit/6b6b36f4267a96bb696a98acdf53024a7037d3cd), [`2ff3a77`](https://github.com/doctor-school/ds-platform/commit/2ff3a77344b9f691603f8f433a57d4a7a3adbaf3), [`77931ba`](https://github.com/doctor-school/ds-platform/commit/77931bae0b435ae6af9238a9d195c95b8ab5638e)]:
  - @ds/design-system@2.0.0

## 0.14.0

### Minor Changes

- [#1058](https://github.com/doctor-school/ds-platform/pull/1058) [`036ad36`](https://github.com/doctor-school/ds-platform/commit/036ad361041800f28509077c53c5f2abc4fb0651) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(portal): 004 EARS-19 — month-calendar view at `/webinars?view=month` (desktop 7-column grid, mobile dot-grid + selected-day agenda). Adds the display-only `MonthCalendarGrid`, `MonthDotGrid`, and `DayAgenda` presentation blocks to `@ds/design-system` (token-only, catalogued in the showcase), and wires the portal pane: current-МСК-month projection read, live pill/dot from `EventLifecycleState`, muted past-day notes, today outline, state legend, and the «Неделя / Месяц» switcher ([#1050](https://github.com/doctor-school/ds-platform/issues/1050)).

- [#1060](https://github.com/doctor-school/ds-platform/pull/1060) [`952645b`](https://github.com/doctor-school/ds-platform/commit/952645b4ea780989996d4a1e00a18ec8e0718fde) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(portal): 004 EARS-17/18 — month navigation (‹ › paging + 12-month picker) and the «Неделя / Месяц» view switcher on `/webinars?view=month`. Adds the display-only `MonthPicker` presentation block to `@ds/design-system` (native `<details>` disclosure, year ‹ › stepper, per-month event counts, past months muted «прошёл»; token-only, catalogued in the showcase) and wires the portal month toolbar: server-component query-param paging (validated `month`, absent/malformed → current МСК month), the `MonthlyEventCount` picker feed, a «Сегодня» reset, and the shared `ViewSwitcher` that carries the displayed month so the week↔month round-trip is loss-free ([#1051](https://github.com/doctor-school/ds-platform/issues/1051)).

### Patch Changes

- [#1062](https://github.com/doctor-school/ds-platform/pull/1062) [`a6a5f9b`](https://github.com/doctor-school/ds-platform/commit/a6a5f9bd00d79da0433d50ee5e6dba721154ed33) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(portal): /account «Сменить пароль» helper now says «Отправим код для сброса пароля на email» — the old «ссылку» wording contradicted the code-only reset contract (003-design §13.4).

- [#1007](https://github.com/doctor-school/ds-platform/pull/1007) [`1981366`](https://github.com/doctor-school/ds-platform/commit/198136699afedd5f1718d5e38efcf0e441cf9483) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Portal header: immediate post-login auth affordance (no hard reload) + silhouette avatar fallback for no-display-name doctors

- [#1034](https://github.com/doctor-school/ds-platform/pull/1034) [`acd1f38`](https://github.com/doctor-school/ds-platform/commit/acd1f388bae4b39e02f46d6409ef07bd27b404b8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The /login, /register and /reset page titles now render as a real `h1` heading (exactly one per page) instead of a plain `div`, so screen readers and assistive tech see the page structure. Purely semantic — the visual rendering is unchanged.

- [#1072](https://github.com/doctor-school/ds-platform/pull/1072) [`3f9cca7`](https://github.com/doctor-school/ds-platform/commit/3f9cca7cead1783cf956f9d6fa6249e9246d52e4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Month view canvas-parity rework ([#1065](https://github.com/doctor-school/ds-platform/issues/1065), Stage-B verdict at [#1052](https://github.com/doctor-school/ds-platform/issues/1052)): 1240px calendar column, toolbar overlapping the hero band, kicker-free hero on the `hero` token with the canvas tagline (shared with the week listing), 3-pill day cap with the «+N ещё» link into the week listing's new per-day anchors, next-month legend link, and the canvas mobile toolbar arrangement.

- [#1037](https://github.com/doctor-school/ds-platform/pull/1037) [`ce1efe0`](https://github.com/doctor-school/ds-platform/commit/ce1efe039ac0443c926e6a5263c34e8141c375ff) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - The /verify page title now renders as a real `h1` heading (exactly one on the page) instead of a plain `div`, matching the /login, /register and /reset fix — screen readers and assistive tech now see the page structure. Purely semantic — the visual rendering is unchanged.

- Updated dependencies [[`036ad36`](https://github.com/doctor-school/ds-platform/commit/036ad361041800f28509077c53c5f2abc4fb0651), [`3f9cca7`](https://github.com/doctor-school/ds-platform/commit/3f9cca7cead1783cf956f9d6fa6249e9246d52e4), [`952645b`](https://github.com/doctor-school/ds-platform/commit/952645b4ea780989996d4a1e00a18ec8e0718fde), [`0cbe990`](https://github.com/doctor-school/ds-platform/commit/0cbe9904884bcf6d6b2e4801e3f85726be549cc7)]:
  - @ds/design-system@1.3.0
  - @ds/schemas@1.4.0

## 0.13.2

### Patch Changes

- [#921](https://github.com/doctor-school/ds-platform/pull/921) [`b9d81e6`](https://github.com/doctor-school/ds-platform/commit/b9d81e60ee711e37f5940743db54c75eb09174e9) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fix the verification email's CTA dead-end ([#904](https://github.com/doctor-school/ds-platform/issues/904)): the button now points at `/verify#email=<address>` — the identifier rides the URL fragment (never sent to the server, so the [#869](https://github.com/doctor-school/ds-platform/issues/869) mail-scanner-prefetch invariant holds), so a cold email-button open seeds the account and the code submits. The portal `/verify` screen now seeds the email from the fragment (query `?email=` kept as a same-tab/backward-compat fallback) and a validation-blocked submit (e.g. no identifier) surfaces a visible localized error instead of a silent no-op.

## 0.13.1

### Patch Changes

- [#850](https://github.com/doctor-school/ds-platform/pull/850) [`41419d3`](https://github.com/doctor-school/ds-platform/commit/41419d369f3403b0bb736223d5878e6a215a876c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix: [#843](https://github.com/doctor-school/ds-platform/issues/843) live surfaces track lifecycle in real time — public event-page and upcoming-broadcasts SSR reads drop the 30s timer cache (`cache: "no-store"`; any future cache must be invalidated ON the lifecycle transition, never by timer), and the room-chat pane shows a distinct loading skeleton while the history bootstrap is in flight instead of flashing «Пока нет сообщений» over an active conversation

## 0.13.0

### Minor Changes

- [#818](https://github.com/doctor-school/ds-platform/pull/818) [`0a49a96`](https://github.com/doctor-school/ds-platform/commit/0a49a9678325f66e56b5ea4c35c28d8a2d5a9344) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat: [#770](https://github.com/doctor-school/ds-platform/issues/770) account profile v1 — `GET /v1/me/profile` (EARS-27: session-scoped self-read of `{email, emailVerified, phone, phoneVerified, displayName}`, nullable-and-present wire shape) + the real `/account` profile surface (EARS-28: canvas «Разделы» render — avatar initials + inline display-name edit, email row with verified badge, read-only phone with explicit empty state, password-reset handoff, «Мои события» link, sign-out; raw session claims removed from the DOM)

### Patch Changes

- Updated dependencies [[`0a49a96`](https://github.com/doctor-school/ds-platform/commit/0a49a9678325f66e56b5ea4c35c28d8a2d5a9344)]:
  - @ds/schemas@1.3.0
  - @ds/design-system@1.2.1

## 0.12.0

### Minor Changes

- [#807](https://github.com/doctor-school/ds-platform/pull/807) [`e51330a`](https://github.com/doctor-school/ds-platform/commit/e51330a7b72920589fcac3a3a1ea8203fc8559ef) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Facade re-point ([#769](https://github.com/doctor-school/ds-platform/issues/769)): the portal front door `/` now forwards to the real public
  upcoming-broadcasts listing (`/webinars`) instead of the 003-era «Каркас приложения»
  scaffold card, and the default post-login landing (no `returnTo`) is «Мои события»
  (`/account/events`) instead of the `/account` session dump. The guard-validated
  `?returnTo=/webinars/:slug` registration-resume path is unchanged.

### Patch Changes

- [#781](https://github.com/doctor-school/ds-platform/pull/781) [`325fef7`](https://github.com/doctor-school/ds-platform/commit/325fef762d4f36db282d2d6d07905145584673f8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Room-header AA contrast ([#713](https://github.com/doctor-school/ds-platform/issues/713)): the live presence count and the desktop exit-link label in the webinar-room header are now plain `text-header-foreground` (white) rendered directly on the `bg-header` band, matching the canvas layout with no plate. The AA fix is delivered by deepening the shared `header` band to blue.700 (white = 8.14:1, genuine WCAG-AA in both themes) — the earlier `primary-surface` plate treatment is reverted. The room-route axe e2e scan now includes the `.bg-header` band (no longer excluded).

- Updated dependencies [[`33f2156`](https://github.com/doctor-school/ds-platform/commit/33f2156dfb2da61cfd5e7657d7a158eaa25122eb), [`325fef7`](https://github.com/doctor-school/ds-platform/commit/325fef762d4f36db282d2d6d07905145584673f8)]:
  - @ds/schemas@1.2.0
  - @ds/design-system@1.2.0

## 0.11.0

### Minor Changes

- [#747](https://github.com/doctor-school/ds-platform/pull/747) [`3dd3039`](https://github.com/doctor-school/ds-platform/commit/3dd303994ae9f7b439bd85282938940fbde36ab4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Portal-wide light/dark theming (006 EARS-12/13, [#702](https://github.com/doctor-school/ds-platform/issues/702)): the theme is the `.dark` class on `<html>` resolved from the `ds-theme` localStorage choice → system `prefers-color-scheme` (an explicit choice always wins, and is followed live while none is stored), applied before first paint by an inline FOUC-guard script in the root layout; the webinar-room header gains the portal's only visible theme toggle — the canvas 44×44 icon-button (`aria-pressed`, glyph ☾ light / ☀ dark, `header-hairline` border) — which flips the theme live and persists the choice; the portal axe e2e suites now sweep both themes.

### Patch Changes

- Updated dependencies [[`3dd3039`](https://github.com/doctor-school/ds-platform/commit/3dd303994ae9f7b439bd85282938940fbde36ab4)]:
  - @ds/design-system@1.1.0

## 0.10.0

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

- Updated dependencies [[`29ae731`](https://github.com/doctor-school/ds-platform/commit/29ae731096a929745d64800e97d059bded702605), [`54e425d`](https://github.com/doctor-school/ds-platform/commit/54e425dda80c41de342e87c3b405bc7c1606197f)]:
  - @ds/schemas@1.1.0
  - @ds/design-system@1.0.0

## 0.9.1

### Patch Changes

- [#697](https://github.com/doctor-school/ds-platform/pull/697) [`2e8e20c`](https://github.com/doctor-school/ds-platform/commit/2e8e20c5c4c2f9d490d814d40adae679179b1b08) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(auth): redirect authenticated sessions away from auth surfaces to their destination ([#675](https://github.com/doctor-school/ds-platform/issues/675))

  An already-authenticated visitor could still open the portal auth surfaces
  (`/login`, `/register`, `/reset`, `/verify`) and the admin `/login`, and re-walk
  the whole register→verify→login flow. Now an authenticated visitor hitting any of
  those surfaces is redirected to their destination (portal → `/account`, admin →
  the `events` root) with no auth form rendered: the portal wires a single session
  guard into the shared `<AuthShell>`, and the admin wraps its login form in Refine's
  `<Authenticated>`.

## 0.9.0

### Minor Changes

- [#629](https://github.com/doctor-school/ds-platform/pull/629) [`f27ecbf`](https://github.com/doctor-school/ds-platform/commit/f27ecbf5cf35ab6b4d8bc853086886c5ee8b8642) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 004 EARS-3 — single «Участвовать» CTA + event-context handoff to 005/003

  The public event page (`/webinars/:slug`) now carries exactly **one** primary
  «Участвовать» CTA that routes the visitor into the registration flow (feature 005) through auth (feature 003), carrying the event context so it survives the
  round-trip (feature 004, EARS-3; realizes US-3).

  - `@ds/portal` — the CTA is the adopted `@ds/design-system` `Button` (filled
    blue.700 primary action, [#270](https://github.com/doctor-school/ds-platform/issues/270)) linking to a same-origin registration href
    (`lib/registration-handoff`): `/register?returnTo=/webinars/:slug`. The event
    context rides as a **safe, same-origin** `returnTo` (no PII, no credential, no
    open-redirect — the slug is escaped and always anchored under `/webinars/`),
    matching the intent contract 005's design pins (§3.2). The CTA is present for a
    participable event (`published` / `live`) and **absent** for `ended` (never a
    dead link, EARS-3 invariant). Copy resolves through the 003 message catalog
    (EARS-13); DS tokens only (EARS-14).

  004 owns the CTA and the context handoff only — the registration mechanics and
  the guest→auth→registered round-trip are owned by 005/003 (a tracked seam, parent
  [#549](https://github.com/doctor-school/ds-platform/issues/549); the handoff target is stubbed in 004's E2E). The full per-state affordance
  swap (badge / time plate / room-routing / footer band) is EARS-4; the archived
  notice EARS-5.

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

- [#638](https://github.com/doctor-school/ds-platform/pull/638) [`51d7e66`](https://github.com/doctor-school/ds-platform/commit/51d7e6673d52c765f6c2886a7aeea3c30faafce5) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 004 EARS-5 — archived direct-link public «в архиве» notice (no CTA)

  A previously-distributed direct link to an event that has since been `archived`
  now degrades gracefully in place instead of dead-ending (feature 004, EARS-5;
  realizes US-6, US-5; owner decision, variant «а»).

  - `@ds/portal` — the public event page (`/webinars/:slug`) renders the archived
    «мероприятие в архиве» notice as the **fourth** render mode on the same
    `WebinarStatusCard` shell (beyond the canvas's `upcoming | live | ended`): a
    plain text notice replaces the status card's CTA column — **no** participation
    CTA, **no** dead link, **no** new geometry (design §5.1). The hero badge reads
    «В архиве» and the footer conversion band is absent. All copy resolves through
    the 003 message catalog (`statusCard.archived.*`, EARS-13); DS tokens only, the
    notice using the card-safe `text-primary-action` (blue.700) on `bg-card`
    (the [#270](https://github.com/doctor-school/ds-platform/issues/270) precedent), never `text-primary` (EARS-14).

  The API side is unchanged: `GET /v1/public/events/:idOrSlug` already resolves an
  `archived` event to a `200 PublicEventPage {state: archived}` (never a 404, never
  a redirect) — the archived-link contract is now pinned by a dedicated Vitest e2e
  (`archived.e2e-spec.ts`) and driven end-to-end on the live stand by the portal
  Playwright coverage. Event authoring / lifecycle transitions remain feature 007
  (a tracked seam, parent [#549](https://github.com/doctor-school/ds-platform/issues/549); archived events are seeded until 007 lands).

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

- [#647](https://github.com/doctor-school/ds-platform/pull/647) [`4b7ef74`](https://github.com/doctor-school/ds-platform/commit/4b7ef743f3be8f39fd5807ccb70242b18adead19) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(events): 005 EARS-4 — per-user EventRegistrationState on the event page (no public-page contamination)

  The webinar event page now reflects the **authenticated** doctor's true
  registration state (feature 005, EARS-4; realizes US-3). A registered doctor sees
  a «вы записаны» confirmation + a join-signpost placeholder **replacing** the
  register CTA — never the «Участвовать» CTA as if unregistered; an unregistered
  doctor (and a guest) sees the shipped 004 register CTA unchanged.

  - `@ds/portal` — the SSR `/webinars/:slug` route composes the per-user state onto
    the 004 page via a **separate authenticated read** (`lib/registration-state` →
    `GET /v1/events/:idOrSlug/registration`), forwarding the request's session
    cookie **and** its fingerprint surface (`user-agent` + `accept-language`, the
    ADR-0001 §6 session binding) so the api resolves the `__Host-` session
    server-side. It is `cache: "no-store"` and never folded into the public
    `GetPublicEventPage` projection or its shared data cache — 004's public page
    stays byte-for-byte content-identical for guest and principal (a guest never
    issues the read). The registered swap replaces only the `register` CTA
    (upcoming), suppressing the footer «Записаться» band too; the `live` room route
    and `ended`/`archived` renders are untouched (the registered `live` onward path
    is EARS-5, [#569](https://github.com/doctor-school/ds-platform/issues/569)).

  The full join-signposting content is EARS-5 ([#569](https://github.com/doctor-school/ds-platform/issues/569)); the live browser E2E for the
  end-to-end registered journey is batched at the 005 portal-integration slice
  ([#574](https://github.com/doctor-school/ds-platform/issues/574)). Verified live on the dev stand (registered doctor: confirmation + no
  register CTA; guest: 004 register CTA + public page uncontaminated).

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

- [#685](https://github.com/doctor-school/ds-platform/pull/685) [`46f6b9f`](https://github.com/doctor-school/ds-platform/commit/46f6b9fbfd5c2a31bbb22586aa386358383abf77) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(room): 006 EARS-6 — denied-access routing (auth/register/not-live front door)

  When a caller reaches `/webinars/:slug/room` but is not admissible, the room now
  routes them TRUTHFULLY per the server-side gate outcome (EARS-1) — never a soft
  wall over a rendered player (feature 006, EARS-6; realizes US-1, US-5). The room
  adds no auth or registration primitive; it consumes the shipped 003 auth and 005
  register flows and makes each denied branch a complete, guided front door.

  - Unauthenticated → through the 003 auth flow carrying a `returnTo` back to the
    ROOM url, so on login (or signup) the gate RE-RUNS on return and admits a
    registered doctor to a live room. New `lib/room-return.ts` guard parses the
    room-return target (`/webinars/<slug>/room`) reusing the hardened `@ds/schemas`
    slug validation (open-redirect-safe); `completeReturnTarget` routes a room
    return to the room and fires NO registration (a visitor is never silently joined
    to the roster), and `withReturnTarget` carries it through the signup hop.
  - Authenticated-but-unregistered → guided to the 005 register front door on the
    event page (`?from=room`), which surfaces catalog-sourced access-branch guidance
    (EARS-10) above the one-tap register CTA; on register the doctor re-enters the
    room, admitted.
  - Event not `live` → the truthful 004 lifecycle state on the event page, with no
    watchable room and no register banner.

  All copy resolves through the typed message catalog (new `room.accessGuidance`,
  EARS-10). Verified end-to-end on the live stand
  (`e2e/room-access-branches.spec.ts`, all three branches) — no branch renders the
  player, chat, or room composition. The 006↔007 lifecycle seam (live/ended driven
  by seeded events until 007 lands) is unchanged; Stage-B canvas fidelity is batched
  at [#584](https://github.com/doctor-school/ds-platform/issues/584).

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

- [#648](https://github.com/doctor-school/ds-platform/pull/648) [`d1f8e15`](https://github.com/doctor-school/ds-platform/commit/d1f8e154938b8a66d95fbb55353bb22ce4476b62) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 005 EARS-5 — registered-doctor join signposting on the webinar event page. For a
  registered doctor the page now signposts how/when they join, layered on the 004
  lifecycle CTA: `upcoming` shows the broadcast start (date/time МСК) + a «вы
  записаны» confirmation replacing the register CTA; `live` shows the confirmation

  - an obvious onward path to the room (feature 006 route). Built to the vendored
    `webinar-page.dc.html` registered states from `@ds/design-system` tokens (EARS-13),
    with МСК presentation and no viewer-local drift (EARS-11).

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

- [#673](https://github.com/doctor-school/ds-platform/pull/673) [`8d1c9bb`](https://github.com/doctor-school/ds-platform/commit/8d1c9bb0f488e524b08f3ff504be50b3a9b99e76) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 005 portal integration + browser-E2E slice ([#574](https://github.com/doctor-school/ds-platform/issues/574)). User-facing: a logged-in
  doctor now registers for a webinar in ONE action on the event page — the
  «Участвовать» CTA becomes a one-tap command that records the registration and
  swaps the page to the registered state, instead of routing an already-authenticated
  doctor through the guest signup flow (EARS-1). Ships with the all-states
  registration JOURNEY translated to `playwright-bdd` (guest → «Участвовать» → 003
  auth → returns registered → «мои события» → back to the event page, plus logged-in
  one-tap and ended/archived gating — the requirements Verification `all` row), the
  surface-wide cross-cutting assertions (EARS-10 `doctor_guest` authz, EARS-11 МСК
  no-drift under a non-Moscow browser timezone, EARS-12 no-hardcoded-strings), and an
  axe-core WCAG 2 A/AA scan of the touched webinar surfaces.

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

- Updated dependencies [[`774f018`](https://github.com/doctor-school/ds-platform/commit/774f01864032e0f95d5f11d56ec7e784ebc8d70a), [`70f5e3e`](https://github.com/doctor-school/ds-platform/commit/70f5e3e80c90a1738096c2909165a682dd6ee9c7), [`67b3da5`](https://github.com/doctor-school/ds-platform/commit/67b3da505dcfc35fac2b7ba7dd13e6d8d0bcec1e), [`ce4b05d`](https://github.com/doctor-school/ds-platform/commit/ce4b05dd06d5d0c2ed39e04b87f7cca2d396185b), [`1547fa4`](https://github.com/doctor-school/ds-platform/commit/1547fa4afa1ffcf84290e28a9b2eef368743763c), [`31b97f2`](https://github.com/doctor-school/ds-platform/commit/31b97f246adfad18d56c336a6559234b1a26c26a), [`e3ce9eb`](https://github.com/doctor-school/ds-platform/commit/e3ce9eb7780d283d52e32321e1fc145ec1720981), [`59bbc2e`](https://github.com/doctor-school/ds-platform/commit/59bbc2ed5ff990402c97f755b230a03696c84ff3), [`f20f1da`](https://github.com/doctor-school/ds-platform/commit/f20f1da596fce75b03c6696b968e52f95566934c), [`b46b15a`](https://github.com/doctor-school/ds-platform/commit/b46b15ad2e7b37d0129db0461240979544438c10), [`2993933`](https://github.com/doctor-school/ds-platform/commit/29939330ee4c3e904842e699e512fe632d8deb9f), [`1b80b39`](https://github.com/doctor-school/ds-platform/commit/1b80b39a7e69c490425d96fd0eedab1bb63d24e7), [`c99ba53`](https://github.com/doctor-school/ds-platform/commit/c99ba534eb7b7e3b1816b43baa7b645edec98550), [`074d2e7`](https://github.com/doctor-school/ds-platform/commit/074d2e78c828fe86687c31038ed61e7285e681d9), [`ae1465d`](https://github.com/doctor-school/ds-platform/commit/ae1465d24c3aa4e9cabe13e8f5036bebb3852180), [`bac9f1e`](https://github.com/doctor-school/ds-platform/commit/bac9f1eaceca4fb20da17b4e1bdba5fe8effdd66), [`05f0964`](https://github.com/doctor-school/ds-platform/commit/05f0964d92f288ba58e05364e82ae01076afb9e2), [`da579b0`](https://github.com/doctor-school/ds-platform/commit/da579b0450b90ea48e40c37f5c7051b3e32e6f75), [`6bdb1c3`](https://github.com/doctor-school/ds-platform/commit/6bdb1c308506b5a5394cfa38fb6c7fd600a4e87a), [`c959008`](https://github.com/doctor-school/ds-platform/commit/c9590083f62c08b274311dbfe101ba914425d873), [`9d5fc7c`](https://github.com/doctor-school/ds-platform/commit/9d5fc7c14cc44a0e4db071329e8581ddc3d5a211)]:
  - @ds/design-system@0.8.0
  - @ds/schemas@1.0.0

## 0.8.1

### Patch Changes

- Updated dependencies [[`73dcd7f`](https://github.com/doctor-school/ds-platform/commit/73dcd7f1c9b16d7b008f9e5015fe34531eac66fa)]:
  - @ds/design-system@0.7.0

## 0.8.0

### Minor Changes

- [#540](https://github.com/doctor-school/ds-platform/pull/540) [`6ae9995`](https://github.com/doctor-school/ds-platform/commit/6ae99952fc7a23e506597c8182b3c1b423b47d1b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Re-skin the `/login` surface to the neo-brutalist language ([#518](https://github.com/doctor-school/ds-platform/issues/518)). The screen now
  composes the already-re-skinned design-system blocks (`AuthCard`, `AuthLayout`,
  `OtpFocusScreen`, `Tabs`, `Button` — [#512](https://github.com/doctor-school/ds-platform/issues/512)/[#517](https://github.com/doctor-school/ds-platform/issues/517)) into the canvas `auth.dc.html`
  composition: the brand panel gains an eyebrow caps-label above a heavier headline +
  sub-copy (the shared `AuthShell` aside, mirrored by the showcase `NeutralAside`), the
  password ⇄ one-time-code segment control and the «Эл. почта | SMS» channel selector
  read in the canvas language and split the row into equal halves. Purely visual — no
  form logic, BFF call, resend cooldown, OTP length (still 8), or behaviour changed.

- [#541](https://github.com/doctor-school/ds-platform/pull/541) [`5d2f1b2`](https://github.com/doctor-school/ds-platform/commit/5d2f1b2fb0251b045f7ffae0733af0f86250d12b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Re-skin the `/register`, `/verify` and `/reset` surfaces to the neo-brutalist
  language ([#519](https://github.com/doctor-school/ds-platform/issues/519)). Each screen now composes the already-re-skinned design-system blocks
  (`AuthCard`, `AuthLayout`, `OtpFocusScreen`, `Alert`, `Button` — [#512](https://github.com/doctor-school/ds-platform/issues/512)/[#513](https://github.com/doctor-school/ds-platform/issues/513)/[#517](https://github.com/doctor-school/ds-platform/issues/517)) into
  the canvas `auth.dc.html` composition, matching the merged `/login` re-skin ([#518](https://github.com/doctor-school/ds-platform/issues/518)):

  - register: canvas title/description/consent copy.
  - verify: the two co-equal sections gain the canvas eyebrow caps-labels; the accepted
    code shows a «Код принят — входим…» success row (the DS `Alert` success variant)
    while the auto-login replay routes; «Войти» reads as the primary action.
  - reset: the card title tracks the stage («Сброс пароля» → «Новый пароль»), canvas
    code/label copy, and the «← Вернуться ко входу» back link.

  Purely visual — no form logic, BFF call, resend cooldown, OTP length (verify/reset
  still 6), or consent semantics changed.

### Patch Changes

- [#543](https://github.com/doctor-school/ds-platform/pull/543) [`63e72ce`](https://github.com/doctor-school/ds-platform/commit/63e72ce6667e233eb05e3733a73778f31a216298) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Fix the resend-cooldown row overflowing the auth card frame ([#542](https://github.com/doctor-school/ds-platform/issues/542)). The `Button` base carries `whitespace-nowrap`, so the longer verify/reset resend copy («Отправить повторно можно через N с») could neither wrap nor shrink in the `justify-between` row and pushed past the card's right border (owner-reported on /reset). Two changes: (1) the verify + reset resend copy now matches the canvas canonical form the login OTP screen already uses — «Отправить снова» / «Отправить снова · N с»; (2) the resend control on the shared `<OtpFocusScreen>` block and the inline reset/verify rows gains `min-w-0 whitespace-normal text-right` (with `shrink-0` on the neighbouring change-method / start-over control) so the cooldown label wraps instead of overflowing at any width, both themes. Cooldown timing/logic unchanged.

- Updated dependencies [[`2dbd927`](https://github.com/doctor-school/ds-platform/commit/2dbd927442738b81d533492563482da36a811b93), [`63e72ce`](https://github.com/doctor-school/ds-platform/commit/63e72ce6667e233eb05e3733a73778f31a216298), [`8ae9f6f`](https://github.com/doctor-school/ds-platform/commit/8ae9f6f448896e6aca92f24cee2264dc95bbf796), [`2e95bcd`](https://github.com/doctor-school/ds-platform/commit/2e95bcd2892b4fe56895d5561a0980b9aaf75a69), [`42ce21f`](https://github.com/doctor-school/ds-platform/commit/42ce21f6999cea3f784d5d051cb53ce43dbd2031), [`d7327b4`](https://github.com/doctor-school/ds-platform/commit/d7327b440490d50e8e146b6649e6778f18b01cf9), [`3812ebb`](https://github.com/doctor-school/ds-platform/commit/3812ebb910ff24efc7012b3e44cdf0b477f29e53), [`c58320b`](https://github.com/doctor-school/ds-platform/commit/c58320b97509472f15fbc5e73406ba758855e76d)]:
  - @ds/design-system@0.6.0

## 0.7.2

### Patch Changes

- Updated dependencies [[`88514b6`](https://github.com/doctor-school/ds-platform/commit/88514b60c93d47805dcc71539e84f89f8b2edda8)]:
  - @ds/schemas@0.9.0
  - @ds/design-system@0.5.2

## 0.7.1

### Patch Changes

- Updated dependencies [[`18de7ef`](https://github.com/doctor-school/ds-platform/commit/18de7ef2a24bbbe5b69d73ca6a1837e864d53437)]:
  - @ds/design-system@0.5.1

## 0.7.0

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

### Patch Changes

- Updated dependencies [[`25a22ca`](https://github.com/doctor-school/ds-platform/commit/25a22ca0b71961ce599cf8b891595d59736c87a6)]:
  - @ds/design-system@0.5.0

## 0.6.0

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

- Updated dependencies [[`c7fa09f`](https://github.com/doctor-school/ds-platform/commit/c7fa09fc53432c338ec99aed8725d110a670cba3), [`e909b86`](https://github.com/doctor-school/ds-platform/commit/e909b861843e28dc0fee68e24f96774437bc39ea), [`0c679fa`](https://github.com/doctor-school/ds-platform/commit/0c679faae7a1639341a575638316064c7592cb56)]:
  - @ds/design-system@0.4.0
  - @ds/schemas@0.8.0

## 0.5.1

### Patch Changes

- [#295](https://github.com/doctor-school/ds-platform/pull/295) [`8645614`](https://github.com/doctor-school/ds-platform/commit/8645614d9fe5dc194a65b619cb65ae58641309e4) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(266): `OtpFocusScreen` gains a `resendNonce` prop that restarts the resend
  cooldown without a remount. The block previously re-seeded its countdown only
  when `cooldownSeconds` changed, so a resend re-issuing the same duration could
  not restart it — the portal login worked around this by remounting the verify
  form via `key={resendNonce}`. Consumers now bump `resendNonce` instead; the
  portal login drops the remount hack and clears the stale code explicitly on the
  same signal.
- Updated dependencies [[`8645614`](https://github.com/doctor-school/ds-platform/commit/8645614d9fe5dc194a65b619cb65ae58641309e4)]:
  - @ds/design-system@0.3.0

## 0.5.0

### Minor Changes

- [#268](https://github.com/doctor-school/ds-platform/pull/268) [`83ff3fd`](https://github.com/doctor-school/ds-platform/commit/83ff3fd06559a24d73a0a8467a4d2ff6773c6ae0) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(237): rebuild the portal auth surfaces on the design system — the reference vertical slice. login / register / verify / reset are re-skinned onto tokens + blocks from `@ds/design-system`, wrapped in the new `AuthLayout` split-screen block (shadcn `login-03`, re-skinned to tokens) with the Doctor School brand applied (Inter, SVG wordmark logo). The brand panel uses the new AA-safe `primary-surface` token (blue.700 `#114D9E`, white 8.14:1) — `primary` (blue.500) only clears AA for large/bold text, so a colour panel carrying normal-weight copy uses `primary-surface` (ADR-0013 §7). Logos ship as SVG (ADR-0013 §8): the clean white variant sits directly on the panel (no `bg-card` chip), and the form-column logo is `lg:hidden` so there is exactly one logo per viewport. Passwordless OTP login now renders the `OtpFocusScreen` block once a code is requested — masked destination + auto-submit + resend-with-cooldown + change-method — closing the [#192](https://github.com/doctor-school/ds-platform/issues/192)/[#196](https://github.com/doctor-school/ds-platform/issues/196)/[#200](https://github.com/doctor-school/ds-platform/issues/200)/[#211](https://github.com/doctor-school/ds-platform/issues/211)/[#212](https://github.com/doctor-school/ds-platform/issues/212)/[#227](https://github.com/doctor-school/ds-platform/issues/227) papercut class. Masked destinations also applied to the verify/reset code steps. App glue (BFF `/v1/auth/*`, EARS-16 generic errors, i18n, auto-submit) is unchanged — only the presentation layer moved onto the system.

### Patch Changes

- [#289](https://github.com/doctor-school/ds-platform/pull/289) [`2253f43`](https://github.com/doctor-school/ds-platform/commit/2253f43a8337e2b64fbeb138784035209007f0ee) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - fix(237): brand panel left / form right — the recorded column-order decision. The `AuthLayout` split-screen shipped with the inherited shadcn `login-03` default (form-left / panel-right), but the [#237](https://github.com/doctor-school/ds-platform/issues/237) settled product-owner decision is brand-panel LEFT, form RIGHT. The form column stays first in source order (a11y — the interactive surface precedes the decorative panel) and is flipped visually on `lg+` via `lg:order-2` (panel `lg:order-1`); the `< lg` single-column layout (panel hidden, form fills) is unchanged.

- Updated dependencies [[`0df9312`](https://github.com/doctor-school/ds-platform/commit/0df9312d3333e81d49039146e4b23c8ca8ac777a), [`2253f43`](https://github.com/doctor-school/ds-platform/commit/2253f43a8337e2b64fbeb138784035209007f0ee), [`83ff3fd`](https://github.com/doctor-school/ds-platform/commit/83ff3fd06559a24d73a0a8467a4d2ff6773c6ae0), [`74508d6`](https://github.com/doctor-school/ds-platform/commit/74508d69d293fb3ca418dee638e4719f2fb7b7e7), [`8b986ff`](https://github.com/doctor-school/ds-platform/commit/8b986ffcad8e39e592c3be5db4c565211c18d185)]:
  - @ds/design-system@0.2.0

## 0.4.0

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

## 0.3.0

### Minor Changes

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

- [#168](https://github.com/doctor-school/ds-platform/pull/168) [`f1e21ff`](https://github.com/doctor-school/ds-platform/commit/f1e21ffffdecdc26712fc6ae9ef92c19f1c53d01) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - feat(portal): [#131](https://github.com/doctor-school/ds-platform/issues/131) wire the portal auth journeys against the live BFF (003 F7)

  Feature 003 shipped the auth BFF (`apps/api`, all `/v1/auth/*` routes live) but
  NO portal wiring — the login page only `console.log`ged, there was no
  register/verify/OTP/reset surface, the OTP input was a visual stub, and the form
  re-declared its own zod schema. No auth journey was completable in a browser.
  This is the milestone-completing vertical slice: the integrating UI layer plus a
  real browser E2E so the slice works end to end.

  **Same-origin BFF proxy (mandatory).** The session is the `__Host-ds_session`
  cookie, which `__Host-` locks to the exact origin that set it (no Domain). So the
  portal serves the BFF under its OWN origin: a Next `rewrites()` maps `/v1/:path*`
  to an env-driven upstream (`API_PROXY_TARGET`), and every form fetches the
  relative `/v1/auth/*` path with `credentials: "include"`. No CORS, no
  cross-origin cookie, and the access/refresh tokens never reach client JS (EARS-8).

  **Surfaces.** `/register` (EARS-1/2, email|phone toggle + consent + bot-protection
  → pending_verification), `/verify` (EARS-3/4, OTP from Mailpit), `/login` —
  password (EARS-5, single `identifier` box matching `LoginRequestSchema`, NOT the
  old `email` field) AND passwordless OTP (EARS-6 email / EARS-7 SMS, channel
  selector + request/verify), `/reset` (EARS-11/12, initiate → complete), and an
  `/account` session shell that reads `GET /v1/auth/session`, attempts one silent
  `POST /refresh`-then-retry on a 401 (EARS-9) before redirecting to `/login`, and
  logs out (EARS-10).

  **Schemas SSOT.** Every form validates with the `@ds/schemas` zod schemas via
  `@hookform/resolvers/zod`; the re-declared `signInSchema` is deleted. A small
  `lib/auth-client.ts` carries the token-free same-origin fetch surface typed by
  the `@ds/schemas` request/response types.

  **Browser E2E (real-Zitadel tier).** A new Playwright suite mirrors the api
  `zitadel-otp-login.e2e-spec.ts` pattern exactly: it drives a real browser through
  register→verify→login(password)→session→logout and the email-OTP journey, reading
  the REAL codes from Mailpit (never the FakeIdpClient `424242`), and asserts the
  no-token invariant (only `__Host-ds_session`, HttpOnly; no access/refresh token in
  `document.cookie`/`localStorage`/`sessionStorage`/JWT-shaped blob). It is gated on
  the dev-stand env (`IDP_*` + `E2E_PORTAL_URL`) and `test.skip`s otherwise, so it is
  NOT wired into CI or `pnpm test` — a manual dev-stand gate, same posture as the api
  LIVE_OIDC specs. SMS-OTP has no dev-stand provider: the UI is built but the E2E
  declares it a parity-only skip, not faked green.

### Patch Changes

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

- Updated dependencies [[`1e45957`](https://github.com/doctor-school/ds-platform/commit/1e45957ac70d20c67b80b7f612d85d8421fafb67), [`a381363`](https://github.com/doctor-school/ds-platform/commit/a38136342b366df2dcbac73f674e8f806cd3b6e9)]:
  - @ds/schemas@0.7.0

## 0.2.0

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

### Patch Changes

- Updated dependencies [[`0feefc5`](https://github.com/doctor-school/ds-platform/commit/0feefc5a37768db4f03042688b22b64908a449c9)]:
  - @ds/design-system@0.1.0
