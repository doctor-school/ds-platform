# 020 — The event page for both storefronts — scenarios
# Tags map every scenario to the flat EARS clauses in 020-requirements-en.md.
# This is a user-facing spec: guest and doctor journeys run through Playwright BDD
# against the real apps/doctor -> NestJS -> Postgres stack, with the Academy route
# covered by its own cross-host scenarios against apps/portal. Lifecycle, room
# state, registrations and recordings come from features 004 / 005 / 006 / 014,
# never from a seeded stand-in.
# Stage-A picks in force: F-020-1 = А (one right column, the sticky sign-up card
# only, «Ведёт» in the left flow), F-020-2 = Б (hybrid as two tabs «очно / онлайн»),
# F-020-3 = Б (offline seats gone: hybrid switches to online, pure offline states
# «мест нет»), F-020-4 = А (the mini-survey follows the rating — wave-2 shape only).
# Scenarios tagged @deferred assert an ABSENCE: the release-3 proof of a wave-2
# clause is that nothing at all is rendered in its place (LD-8), never a stub.

@host:both
Feature: One event page serves the doctor storefront and the Academy, and a doctor decides in seconds

  Rule: Remaining event composition and participation contracts

    Background:
      Given feature 017's doctor storefront shell is in place
      And feature 004's public event read, EventLifecycleState machine and one-CTA contract are in place
      And features 005 / 021 own registration and its consents, feature 006 owns the room and feature 014 owns recordings
      And the event «Ведение пациентов с остеоартритом» is published with a description, a programme, a teaser, three specialty chips, an НМО badge and two speakers
      And the event is readable at the same stable slug on doctor.school and on academy.doctor.school

    # --- Happy path: the whole doctor funnel on one host ---

    @EARS-5 @EARS-1 @EARS-2 @EARS-6 @EARS-7 @happy
    Scenario: A guest reads the whole event, participates, returns to the same page and enters the room on the doctor host
      Given a guest with no account opens «#d-event» on doctor.school at "/events/vedenie-osteoartrit?mode=online"
      Then the page renders server-side with no authentication required
      # Amended 2026-10-02 (#2537) and 2026-12-29 (#2547): the zone, its label and the range of days follow the one rule, 004 EARS-12 read under 004 «Amendment — 2026-12-29».
      And the open part shows the title, the school kicker, the start date and time labelled «МСК», the duration, «О чём событие», the programme, the teaser, the specialty chips, the НМО badge and both speakers
      And each speaker name links to their expert page and the school kicker links to the school page
      And the right column holds the sticky sign-up card and no other card
      And the sticky card shows the conditions line and exactly one primary CTA «Участвовать»
      When the guest activates «Участвовать»
      Then the guest enters feature 021's registration on doctor.school
      And the registration carries the event and the return URL "/events/vedenie-osteoartrit?mode=online"
      When the guest completes feature 021's registration
      Then the doctor lands back on "/events/vedenie-osteoartrit?mode=online" with the participation intent resumed
      And the sticky card reads «Вы записаны» and offers no other control
      And no «Участвовать» CTA is rendered anywhere on the page
      When feature 006 opens the room for the event
      Then the sticky card offers room entry with the presence count of colleagues already there
      And the room entry href is a route of doctor.school over the shared room UI unit
      And no academy.doctor.school URL is present anywhere in the rendered page

    # --- Failure branches ---


    @EARS-9 @failure
    Scenario: A pure offline event with no seats left states «мест нет» and offers no control
      Given the offline event «Мастер-класс по артроскопии» has seatsTotal 40 and seatsLeft 0
      When a signed-in doctor without a registration opens the event page
      Then the participation policy resolves to "sold-out"
      And the format block states «мест нет» in plain words
      And no participation CTA exists anywhere in the DOM — not enabled, not disabled and not visually hidden
      And no waiting-list affordance is offered and no waiting-list field exists in the response body
      And the doctor never discovers that seats are gone only after registering

    @EARS-7 @failure
    Scenario Outline: An unregistered reader on a live event gets the participation path and never a room URL
      Given feature 006 reports an open room for the event
      And the reader is "<reader>" and holds no registration on the event
      When the reader opens the event page on doctor.school
      Then the sticky card offers the participation path, not room entry
      And the participation policy resolves to "register"
      And no room URL is present in the response body or in the rendered DOM
      When the reader requests the room route directly
      Then the room refuses entry and the reader is sent to "<room refusal>"

      Examples:
        | reader               | room refusal                                           |
        | an anonymous visitor | this host's /login carrying a returnTo to the room URL |
        | a signed-in doctor   | the participation path on the event page (?from=room)  |

    # Amendment 2026-10-21 (#3006): the host's /login is an entry that renders no form and
    # redirects to the sign-in host; returnTo becomes the return path stored in the
    # server-side sign-in transaction, and the storefront callback lands on it (003 EARS-43/62).
    @EARS-7
    Scenario: A guest bounced from the doctor room signs in and lands back in the room
      Given feature 006 reports an open room for the event
      And the visitor is not signed in and holds a registration on the event under their account
      When the visitor opens the room URL /events/<slug>/room on doctor.school
      Then the server redirects to /login on doctor.school with returnTo set to /events/<slug>/room
      And no academy.doctor.school URL is reached
      When the visitor signs in
      Then the visitor lands back on /events/<slug>/room and the room entry is evaluated again
      And no registration is created on the visitor's behalf

    @EARS-9 @failure
    Scenario: A hybrid event whose offline seats are gone moves the doctor to online participation
      Given the hybrid event «Конгресс по травматологии» has seatsLeft 0 on its offline part
      When a signed-in doctor without a registration opens the event page with no mode in the URL
      Then the participation policy resolves to "switch-to-online"
      And the format block opens on the «онлайн» tab without a client-side redirect
      And the format block says in plain words that offline seats are gone and participation continues online
      And exactly one participation CTA is rendered
      And no waiting list is offered on either tab

    @EARS-19 @failure
    Scenario: A rendered block with neither content, a skeleton, an honest statement nor an error fails review
      Given a build in which the programme block renders an empty labelled box when the programme is unpublished
      When the page-state scan runs over every state of both routes
      Then the scan reports a block that is neither content, a skeleton, an honest statement nor an error with a working retry
      And the build fails review

    # --- Cross-host identity and one account ---

    # Amendment 2026-10-21 (#3006): «already signed in» is the Academy's server-side silent
    # check against the shared sign-in-host session, with no guest render first (EARS-22);
    # the return after registration is the transaction's stored return path (003 EARS-61/62).
    @EARS-18 @happy
    Scenario: A doctor signed in on the doctor storefront opens the Academy page already signed in
      Given a doctor signed in on doctor.school
      When the doctor opens the same event on academy.doctor.school
      Then the doctor is already signed in through the one-account cross-host sign-in
      And the doctor is never asked for a second sign-in
      When the doctor starts a registration from academy.doctor.school
      Then the return after registration lands on the academy.doctor.school page it started on
      And no link, string or navigation element on «#d-event» leads into the Academy backstage

    # --- Layout, format, proof, gate, purity, a11y ---

    @EARS-4 @happy
    Scenario: The page lays out to F-020-1 А with exactly one CTA
      When a doctor opens the event page at 1440
      Then the right column contains exactly one card and it is the sticky sign-up card
      And the «Ведёт» speaker card is in the left flow and scrolls away with the content
      # Amended 2026-10-02 (#2537) and 2026-12-29 (#2547): the zone, its label and the range of days follow the one rule, 004 EARS-12 read under 004 «Amendment — 2026-12-29».
      And the conditions line above the CTA reads the format, the start time labelled «МСК», the duration, the НМО value and the cost in Pul
      And exactly one primary CTA exists in the DOM
      And no «купить», «оставить заявку» or «скачать» affordance exists in any state

    @EARS-8 @happy
    Scenario: The hybrid tab is URL state that survives sharing, reload and the back button
      Given the hybrid event «Конгресс по травматологии» has offline seats available
      When a doctor opens the event page and switches to the «очно» tab
      Then the URL carries "mode=offline"
      And the offline sub-block shows the address, the map and «как добраться»
      When the doctor reloads the page
      Then the «очно» tab is still selected
      When the doctor presses the browser back button
      Then the «онлайн» tab is selected and the page has not been left
      And the same link opened by another doctor reproduces the same tab

    @EARS-8 @happy
    Scenario Outline: Only the format block differs between formats
      Given an event of format "<format>"
      When a doctor opens the event page
      Then everything outside the format block renders identically to the other formats
      And the format block carries "<carries>"

      Examples:
        | format  | carries                                                      |
        | online  | the room block and when the room opens relative to the start |
        | offline | the address, the map, «как добраться» and the seat count     |
        | hybrid  | two tabs «очно / онлайн» switchable at any time              |

    @EARS-3 @happy
    Scenario: The sign-up proof is the same for a guest and a signed-in doctor and absent when there are none
      Given 37 doctors of the event's specialty and 14 of adjacent specialties are registered
      When a guest opens the event page
      Then the sticky card states the count of registered colleagues and, separately, the count from adjacent specialties
      And the same counts render for a signed-in doctor
      And the counts come from the same registration count feature 019's card renders
      Given a second event with no sign-ups at all
      When a doctor opens that event page
      Then no sign-up count is rendered and no zero-shaped placeholder appears

    @EARS-10 @happy
    Scenario Outline: Every lifecycle state renders from the one machine on both hosts
      Given the event is in the "<state>" lifecycle state
      When a doctor opens the event page on either storefront
      Then the page renders "<render>"
      And no dead or disabled CTA is rendered

      # Amended 2026-12-01 (#4412): the cancelled-or-moved row is replaced by 020 EARS-30 — the state is `cancelled` (from `published` only), the page shows the cancellation notice, the public text and the replacement link; a moved date is an in-place edit. Read under 020 «Amendment — 2026-12-01».
      Examples:
        | state             | render                                                                       |
        | upcoming          | the participation CTA                                                        |
        | live              | the live signal and room entry for a registered doctor                       |
        | ended             | no participation CTA, plus the recording and materials feature 014 published |
        | archived          | feature 004's public «мероприятие в архиве» notice, not a 404 or a redirect  |
        | cancelled-or-moved| a plain statement that the event is cancelled or moved and a new date will be announced |

    # Amended 2026-12-01 (#4412): the cancelled-or-moved state is `cancelled` and its page is 020 EARS-30, which also renders no points statement. Read under 020 «Amendment — 2026-12-01».
    @EARS-10 @happy
    Scenario: The cancelled state carries no points statement in release 3
      Given the event is in the cancelled-or-moved lifecycle state
      When a doctor who paid Pul for a comparable event opens the page
      Then the page states that the event is cancelled or moved
      And no statement about the doctor's points, refund or balance is rendered
      And no such statement is derived from configuration

    @EARS-11 @happy
    Scenario: The medical-status gate closes only the gated material and explains itself
      Given the event carries material that requires a confirmed medical-professional status
      When an unverified doctor opens the event page
      Then the rest of the page stays fully readable
      And the closed part explains the reason in words rather than by an unlabelled lock
      And the verification-status line offers a working route to confirm the status against feature 009
      And the gated material is absent from the response body rather than delivered and hidden in the client
      And the closed part renders neither a blank area nor a «скоро» marker

    @EARS-19 @happy
    Scenario: The page is pure — no financing statement, no commerce, no НМО headline
      When a full-text scan runs over every state, breakpoint, theme and host of the event page
      Then no rendered string or response field states who finances the event
      And no price in roubles, cart, subscription or payment affordance appears
      And «партнёр» is never used as the money-carrier and «проект» appears in no doctor-facing string
      And НМО appears only as a badge and as a conditions-line value, never as a heading
      # Amended 2026-11-10 (#2534): a zero cost renders no participation-cost row and no wording in its place; a positive cost reads «N Pul». Read under 020 «Amendment — 2026-11-10».
      And a zero cost reads «бесплатно для врача»
      # Amended 2026-10-02 (#2537) and 2026-12-29 (#2547): the zone, its label and the range of days follow the one rule, 004 EARS-12 read under 004 «Amendment — 2026-12-29».
      And every date and time renders in Europe/Moscow labelled «МСК»
      And no user-facing string is hardcoded outside the typed message catalog

    @EARS-20 @happy
    Scenario Outline: Both routes are accessible at both breakpoints in both themes
      When the event page is rendered on "<host>" at "<width>" in the "<theme>" theme
      Then the axe scan reports no violations
      And the single CTA is a real labelled control with visible focus
      And the F-020-2 Б tabs are keyboard-operable and their selection is announced
      And the live signal is announced to a screen reader rather than conveyed by colour alone
      And at 390 the sticky sign-up card reflows without trapping focus and without hiding the CTA

      Examples:
        | host                  | width | theme |
        | doctor.school         | 1440  | light |
        | doctor.school         | 390   | dark  |
        | academy.doctor.school | 1440  | dark  |
        | academy.doctor.school | 390   | light |

    # --- Release-3 absence proofs for the wave-2 clauses (LD-8) ---

    @EARS-12 @deferred @failure
    Scenario: No points economy beyond the cost parameter ships in release 3
      When a full-text scan runs over every state of the event page
      Then the Pul cost of the event renders as a conditions-line value
      And no balance, no shortfall message, no advance and no accrual is rendered
      And no placeholder, disabled control or «скоро» marker stands in for any of them

    @EARS-13 @deferred @failure
    Scenario: No live-эфир interaction ships in release 3
      Given feature 006 reports an open room for the event
      When a registered doctor opens the event page
      Then no question box, poll, vote control, advertising marking field or inline reminder is rendered
      And no placeholder for any of them is rendered

    @EARS-14 @deferred @failure
    Scenario: No НМО check-in surface ships in release 3
      When a doctor opens the event page in any lifecycle state
      Then no check-in control and no credit-outcome statement is rendered
      And НМО appears only as a badge and a conditions-line value

    @EARS-15 @deferred @failure
    Scenario: No ticket, QR or door scan ships in release 3
      Given a registered doctor holds a registration on an offline event and on a hybrid event
      When the doctor opens either event page
      Then the offline block carries the address, the map, «как добраться» and the seats
      And no ticket, QR code or door-scan affordance is rendered on either page

    @EARS-16 @deferred @failure
    Scenario: No feedback block ships in release 3
      Given the event is in the ended lifecycle state and feature 014 has published the recording
      When a doctor who attended opens the event page
      Then the recording and the materials are rendered
      And no rating control, review form or partner mini-survey is rendered

    @EARS-17 @rule @happy @proof:api
    # Amended 2026-12-22 (#4985): only a signed-in user sees the partners. Read under 020 «Amendment — 2026-12-22».
    Scenario: The event page names its partner organisations to a signed-in user, the primary first
      Given an event linked to two published organisations, the second of them marked as the primary partner
      And a third linked organisation that hides its name
      When a signed-in user opens the event page on either storefront
      Then the page names the two organisations, the primary first
      And the organisation that hides its name is not named
      And nothing on the page says who pays for the event

    @EARS-17 @rule @failure @proof:api
    Scenario: A guest never sees an event's partners
      Given an event linked to a published organisation that shows its name
      When a guest opens the event page on either storefront
      Then the page renders no «Партнёры» block and names no partner
      And the public event read names no partner, with or without a session
      And the partners read refuses the guest

    @EARS-17 @rule @happy @proof:app-e2e
    # Amended 2026-12-29 (#4310): the «Партнёры» block with logos replaces the partner plate. Read under 020 «Amendment — 2026-12-29».
    Scenario: A signed-in user sees the partners of an event as tiles with logos
      Given an event linked to several published organisations, some with a logo and some without
      And one of them has a logo that its logo rule hides
      When a signed-in user opens the event page on either storefront
      Then the last section of the main column is «Партнёры» with the mark «Партнёрский материал»
      And a partner with a shown logo has a tile with the logo, named by the partner
      And every other partner has a tile with its name
      And on the Academy the tile of a partner with a public page leads to that page
      And on doctor.school no tile is a link

    @EARS-17 @rule @failure @proof:unit
    Scenario: A logo that does not load gives way to the name
      Given a partner whose logo file is missing from the storage
      When a signed-in user opens the event page
      Then the tile of the partner shows its name

    # Amended 2026-10-02 (#2537): add to calendar leaves this deferral — the registered card carries «Вы записаны» plus 005 EARS-14's add-to-calendar control (see the amendment scenario at the end of this file); the add-to-calendar absence step below no longer holds once #2545 lands. Read under 020 «Amendment — 2026-10-02».
    @EARS-6 @deferred @failure
    Scenario: The registered card promises no cancel, calendar, reminder or «Мои события» link in release 3
      Given a signed-in doctor holds a registration on an upcoming event
      When the doctor opens the event page
      Then the sticky card reads «Вы записаны» and offers no other control
      And no cancel-sign-up affordance is rendered
      And no add-to-calendar affordance is rendered
      And no reminder promise, reminder setting or reminder placeholder is rendered
      And no «Мои события» link is rendered on the card
      And no «Участвовать» CTA is rendered anywhere on the page

    # --- Process gate ---

    @EARS-21 @happy
    Scenario: The ownership matrix and the canvas gate precede implementation
      Given an implementation Issue for any 020 surface is about to start
      Then the cross-front ownership and extraction matrix in 020-design.md is verified against repository reality and updated
      And the build-ui-from-design-system gate is run against the vendored canvas «archive/archive-event-page-variant-a.dc.html» and the reused canvas files
      And every canvas state is covered at 1440 and 390, in both themes, on both hosts
      And the recorded Stage-A picks F-020-1 А, F-020-2 Б, F-020-3 Б and F-020-4 А are treated as decisions rather than re-opened questions
      And the canvas «board» fork stand is not built
      And the rendered result is re-confirmed with the product owner on the live stand before merge

    # --- Amendment 2026-10-02 (#2537): event time in the viewer's timezone and add to calendar on the registered card ---

    # Amended 2026-12-29 (#2547): the label counts from Moscow time — "21:00 МСК+2" — and the offline event of this scenario stores no city; the step below keeps the live label until the code slice changes both.
    @EARS-2 @EARS-19 @happy
    Scenario: An online event's open part and conditions line read in the viewer's zone, an offline event's in МСК
      Given an online event and an offline event, both starting at 19:00 МСК
      And a viewer whose browser timezone is Asia/Yekaterinburg
      When the viewer opens each event page on doctor.school
      Then the server-rendered page shows each start as "19:00 МСК"
      And after hydration the online event's open part and conditions line read "21:00 GMT+5" without a layout shift
      And the offline event's open part and conditions line still read "19:00 МСК"

    @EARS-6 @happy
    Scenario: The registered card offers add to calendar and promises no cancel, reminder or «Мои события» link
      Given a signed-in doctor holds a registration on an upcoming event
      When the doctor opens the event page
      Then the sticky card reads «Вы записаны» with an .ics download and a Google Calendar link (005 EARS-14) and offers no other control
      And no cancel-sign-up affordance is rendered
      And no reminder promise, reminder setting or reminder placeholder is rendered
      And no «Мои события» link is rendered on the card
      And no «Участвовать» CTA is rendered anywhere on the page

    @EARS-3 @happy
    Scenario: An event with the hide option on shows no sign-up proof
      Given an event whose «Скрыть число записавшихся» option is on and which has registrants
      When a guest or a signed-in doctor opens the event page
      Then the event-page read carries no sign-up proof
      And the sticky card renders no registrant count, no zero and no empty slot

    # --- Amendment 2026-10-21 (#3006): signed in on both storefronts through the sign-in host, one sign-out on both ---

    @EARS-22 @EARS-18 @happy
    Scenario Outline: A doctor signed in on one storefront opens the event on the other signed in, with no guest flash
      Given a doctor signed in on "<signed-in host>" in this browser
      When the doctor's browser requests the same event page on "<other host>" as a document
      Then the first response from "<other host>" is a redirect into its silent check, before any page renders
      And the event page on "<other host>" renders signed in with no form and no second sign-in
      And no guest render of the event page reached the browser before the signed-in one

      Examples:
        | signed-in host        | other host            |
        | doctor.school         | academy.doctor.school |
        | academy.doctor.school | doctor.school         |

    @EARS-22 @failure
    Scenario: With no shared session the other storefront's event page is the guest page, with no form
      Given a browser with no session on either storefront
      When the browser requests an event page on academy.doctor.school as a document
      Then the event page renders as a guest with the participation path
      And no sign-in form is shown and no second redirect follows

    @EARS-18 @happy
    Scenario: A registration started on the Academy event page returns to that page from the sign-in host
      Given a guest on the Academy event page of an upcoming hybrid event with the «онлайн» tab selected
      When the guest activates «Участвовать»
      Then the Academy renders no form and the browser reaches the sign-in host's registration form
      When the guest completes the registration and its code step there
      Then the browser lands on the same Academy event page with the «онлайн» tab, signed in
      And the doctor storefront's event page for the same event also renders signed in on its next document request

    @EARS-23 @happy
    Scenario Outline: Sign-out on one storefront signs the doctor out of the other
      Given a doctor signed in on both storefronts in this browser
      And the event page is open on "<other host>"
      When the doctor signs out on "<sign-out host>"
      Then the next request of the event page on "<other host>" renders it as a guest
      And no live session remains on either storefront

      Examples:
        | sign-out host         | other host            |
        | doctor.school         | academy.doctor.school |
        | academy.doctor.school | doctor.school         |

    # --- Amendment 2026-10-28 (#2911): the room-entry CTA carries the presence count only where the event shows it ---

    @EARS-24 @EARS-7 @happy
    Scenario: The room-entry CTA shows no participant count while the event's setting is off
      Given a live event whose «Показывать зрителям число участников» setting is off and doctors are in the room
      When a registered doctor opens the event page
      Then the participation read carries no presence count
      And the sticky card offers room entry with no participant count, no zero and no empty slot

    @EARS-24 @EARS-7 @happy
    Scenario: The room-entry CTA shows the participant count while the event's setting is on
      Given a live event whose «Показывать зрителям число участников» setting is on and doctors are in the room
      When a registered doctor opens the event page
      Then the sticky card offers room entry with the number of doctors in the room

  Rule: Owned public event originals remain complete and private

    @EARS-10 @failure @public-event-originals @editor-write
    Scenario: A draft event is not found on either storefront
      Given the event «Закрытый разбор клинических случаев» is in the draft lifecycle state
      When any visitor requests that event by its slug on doctor.school
      Then the response is not-found and is indistinguishable from a non-existent event
      When any visitor requests that same event by its slug on academy.doctor.school
      Then the response is not-found and is indistinguishable from a non-existent event
      And no title, description, programme, speaker or date of the draft event appears in either response body

  Rule: Public cross-host event identity

    @public-read-boundaries
    @EARS-1 @EARS-18 @happy
    Scenario: The two storefronts render the same event from one core under their own headers
      When an anonymous reader requests the event on doctor.school
      And an anonymous reader requests the same event on academy.doctor.school
      Then the two public bodies are content-identical
      And the two renders differ only in the storefront header, the route envelope and copy defaults
      And a component-tree scan finds no second page composition, read model or CTA resolver in either application
      And no import from apps/portal exists in apps/doctor and none from apps/doctor in apps/portal

  # --- Amendment 2026-11-09 (#3014): the post-live page — timecodes, bottom CTA, «К записи ↓», end line, no social proof ---

  Rule: The post-live page follows the canvas «прошло» phase

    Background:
      Given the event «PRP при гонартрозе» of the school «Школа ортопедии» has ended
      And the event is readable at the same stable slug on doctor.school and on academy.doctor.school

    @EARS-25 @EARS-26 @happy
    Scenario Outline: A signed-in doctor jumps to a chapter of the recording on either storefront
      Given the event's edited recording is published on youtube with the chapters
        | start | title                                                |
        | 00:00 | Показания и доказательная база PRP при гонартрозе    |
        | 25:10 | Протокол приготовления и введения: клинический случай |
      And a signed-in doctor reads the event on <host>
      When the doctor presses the chapter «Перейти к 25:10 — Протокол приготовления и введения: клинический случай»
      Then the main player is sought to 1510 seconds
      And that chapter row is marked as the current chapter
      And the player is scrolled into view

      Examples:
        | host                  |
        | doctor.school         |
        | academy.doctor.school |

    @EARS-25 @happy
    Scenario: The list follows the main-player recording's kind
      Given only the raw recording is published, with its own chapters
      And a signed-in doctor reads the event on doctor.school
      Then the timecode list shows the raw recording's chapters
      When the edited recording with its own chapters is published
      And the doctor reloads the page
      Then the timecode list shows the edited recording's chapters

    @EARS-25 @failure
    Scenario: A guest's chapter press leads to the sign-in gate and seeks nothing
      Given the event's edited recording is published with chapters
      And an anonymous reader reads the event on doctor.school
      When the reader presses a chapter row
      Then the player position with the sign-in invitation is scrolled into view
      And no player source is requested

    @EARS-25 @EARS-26 @failure
    Scenario: A provider without a seek adapter shows the chapters as a plain list
      Given the event's edited recording is published on cdnvideo with chapters
      And a signed-in doctor reads the event on doctor.school
      Then the timecode list renders with no chapter button

    @EARS-25 @failure
    Scenario: No chapters, no block
      Given the event's edited recording is published with no chapters
      And a signed-in doctor reads the event on doctor.school
      Then no timecode list, heading or empty box is rendered
      And no «Доступна ещё» text is rendered anywhere on the page

    @EARS-27 @happy
    Scenario Outline: The bottom CTA band follows the recording state and the session
      Given the school «Школа ортопедии» has its next published event on 11 September readable on doctor.school
      And the event's recording state is <state>
      And <reader> reads the event on doctor.school
      Then the bottom CTA band reads «<title>» with the action «<action>»

      Examples:
        | state     | reader              | title                          | action       |
        | montage   | an anonymous reader | Войдите — и смотрите целиком.  | Войти ↗      |
        | montage   | a signed-in doctor  | Понравился разбор?             | Записаться ↗ |
        | preparing | a signed-in doctor  | Запись готовится.              | Записаться ↗ |

    @EARS-27 @failure
    Scenario: No next event of the school on this storefront leaves only the guest sign-in band
      Given the school's only upcoming event is readable on academy.doctor.school only
      And the event's recording state is montage
      When a signed-in doctor reads the event on doctor.school
      Then no bottom CTA band is rendered
      When an anonymous reader reads the event on doctor.school
      Then the bottom CTA band reads «Войдите — и смотрите целиком.» with the action «Войти ↗»

    @EARS-28 @EARS-29 @EARS-3 @happy
    Scenario: The post-live hero leads to the recording, states the actual end and shows no sign-up count
      Given the online event was scheduled at 19:00 МСК on 28 August with a duration of 92 minutes
      And the director closed the room at 20:47 МСК on 28 August
      And the event has 37 sign-ups
      And a viewer whose browser timezone is Europe/Moscow
      When the viewer reads the event on doctor.school as an anonymous reader
      Then the hero carries the «К записи ↓» link
      And pressing it moves focus to the player position without a navigation
      And the page states «Эфир завершился 28 августа в 20:47 МСК»
      And no sign-up count is rendered and the read carries no sign-up proof

    @EARS-29 @happy
    Scenario: Closing the room stamps the end instant once
      Given the event is live
      When the director closes the room
      Then the event's ended_at is the instant of the live → ended transition, written in the transaction of its event.ended audit entry
      And the public event read serves that instant as endedAt

    @EARS-29 @failure
    Scenario Outline: An ended event with no recorded end instant states the date only
      Given <event> scheduled at 19:00 МСК on 28 August with a duration of 92 minutes and no recorded end instant
      When an anonymous reader reads the event on doctor.school
      Then the page states «Эфир завершился 28 августа.»
      And no clock time derived from the schedule is rendered in the end line

      Examples:
        | event                                                  |
        | a platform event that ended before ended_at existed    |
        | a legacy in_archive event                              |

    @EARS-28 @happy
    Scenario: «К записи ↓» also leads to the plaque while the recording is in preparation
      Given the event's recording state is preparing
      When an anonymous reader reads the event on doctor.school
      Then the hero carries the «К записи ↓» link
      And pressing it moves focus to the recording-in-preparation plaque at the player position without a navigation

    @EARS-28 @failure
    Scenario Outline: «К записи ↓» is absent before the event has ended
      Given the event «Новый эфир» of the school «Школа ортопедии» is <state>
      When an anonymous reader reads «Новый эфир» on doctor.school
      Then the hero carries no «К записи ↓» link

      Examples:
        | state     |
        | published |
        | live      |

    @EARS-25 @EARS-26 @failure
    Scenario: A guest's chapter press on a provider without a seek adapter still leads to the sign-in gate
      Given the event's edited recording is published on cdnvideo with chapters
      And an anonymous reader reads the event on doctor.school
      When the reader presses a chapter row
      Then the player position with the sign-in invitation is scrolled into view
      And no player source is requested

  Rule: Amendment 2026-12-01 (#4412) — a cancelled event's page states the cancellation and points to its replacement once it is public

    @EARS-30 @journey @happy @event-page-cancelled
    Scenario: A registered doctor opens a cancelled event's page and follows the link to its replacement
      Given a published event cancelled with the public text «Спикер заболел, мероприятие пройдёт позже»
      And a doctor holding a registration on it is signed in
      When the doctor opens the event page on either storefront
      Then the page shows the event's title and date with the cancellation notice and the public text in place of the participation area
      And the page shows no participation CTA, no room entry, no «Вы записаны», no add-to-calendar control and no points statement
      And no reason category appears anywhere on the page
      Given the operator has copied the event as its replacement and published the copy
      When the doctor reloads the cancelled event page
      Then the page shows «перенесено →» with the replacement's title and start
      When the doctor activates «перенесено →»
      Then the doctor lands on the replacement's event page showing its title

    @EARS-30 @rule @edge
    Scenario: A replacement that is still a draft is not linked from the cancelled page
      Given a cancelled event whose replacement is a draft
      When a guest opens the cancelled event page
      Then the page shows the cancellation notice and no «перенесено →» link

    @EARS-30 @rule @edge
    Scenario: The cancelled page reads the same for a guest and a signed-in doctor on both hosts
      Given a published event cancelled with no public text
      When a guest and a signed-in doctor open its page on doctor.school and on academy.doctor.school
      Then all four render the same cancellation notice with no public-text line and no participation affordance

    @EARS-31 @journey @happy @my-events-cancelled
    Scenario: A registered doctor sees the cancelled event marked in «Мои события»
      Given a doctor holding registrations on an upcoming event and on a published event cancelled before its start
      When the doctor opens «Мои события»
      Then «Предстоящие» lists both events in their order, the cancelled one marked «Отменено» with no room or calendar control
      And the «Предстоящие» count is two
      And «Записи» does not list the cancelled event
      When the doctor activates the cancelled row
      Then the doctor lands on the cancelled event page showing the cancellation notice
