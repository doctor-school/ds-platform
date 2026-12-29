# 004 — Public event page & upcoming-broadcasts listing scenarios
# Gherkin for the read side of the Webinars epic (public event page + listing: week view,
# month-calendar view, and the «Неделя / Месяц» switcher — wave-2 slice #701).
# Happy paths + failure branches. Translated to Playwright via playwright-bdd — this is a
# user-facing spec, so the browser run is a required deliverable (owned + tracked by the 004
# portal-integration + E2E child Issue, open-ears-issues step 3a), not a bare footnote.
# Tags map scenarios to EARS handlers in 004-requirements-en.md; each EARS realizes a US-N in 004-product.md.

@host:academy
Feature: Public webinar discovery — a doctor reads an event page and scans upcoming broadcasts

  Rule: Public listing cards identify the event they open

    @EARS-7 @EARS-8 @happy
    Scenario: A guest discovers a golden upcoming broadcast and opens its public page
      Given the golden upcoming broadcast is publicly readable
      When the visitor opens "/webinars"
      Then the public listing is server-rendered with heading "Расписание эфиров"
      # Amended 2026-10-02 (#2537) and 2026-12-29 (#2547): the zone, its label and the range of days follow the one rule, 004 EARS-12 read under 004 «Amendment — 2026-12-29».
      And the golden upcoming card shows its title, school, specialties, speaker and Moscow date and time
      When the visitor activates the golden upcoming card
      Then the visitor lands on the golden event page showing its matching title

  Rule: Public event states remain readable without participation dead ends

    @EARS-2 @edge @public-event-states
    Scenario: An event with no program PDF renders the program section without a broken link
      Given a published event that has no program PDF
      When a visitor opens the event page
      Then the program section renders without a download affordance
      And no broken or empty PDF link is shown

    @EARS-4 @failure @public-event-states
    Scenario: An ended event shows no dead CTA
      Given an event in the "ended" state
      When a visitor opens the event page
      Then the page states the broadcast has ended
      And no participation CTA links to a room or registration

    # 007 Amendment - 2026-09-02 renames archived to hidden.
    @EARS-5 @happy @public-event-states
    Scenario: A hidden event's distributed link degrades to a public notice, not a dead end
      Given a hidden event whose direct link was previously distributed
      When a visitor opens that link
      Then a public "Мероприятие скрыто" notice is rendered
      And no participation CTA is shown
      And the response is neither a 404 nor a redirect to the listing

  Rule: Public visibility excludes drafts and preserves publish-safe projections

    Background:
      Given the golden public-visibility fixtures are available

    @EARS-6 @failure @public-event-visibility
    Scenario: A draft event is not publicly reachable
      When the visitor requests the draft and an unknown public event URL
      Then both event pages render the same not-found response without draft content
      And the draft is absent from the public upcoming listing

    # 007 Amendment - 2026-09-02 renames archived to hidden.
    @EARS-15 @failure @public-event-visibility
    Scenario: Draft and hidden events never appear in the month view
      When the visitor reads the golden fixtures' calendar months
      Then those month projections contain only publicly listed lifecycle states
      And their counts equal the visible month entries without drafts or hidden events
      And the rendered month grids show the published control without the draft or hidden event

    @EARS-10 @failure @public-event-visibility
    Scenario: The public endpoints never expose non-public events or PII
      When the visitor reads the public event, upcoming and month projections
      Then the draft has no public body and the hidden event is never listed as active
      And the projections contain only publish-safe fields and source-free recording facts

  Rule: Public calendar states remain readable and navigable

    Background:
      Given the public calendar uses the supported horizon clock

    @EARS-15 @EARS-19 @edge @public-calendar-states
    Scenario: A month with only past events renders muted linked pills
      Given a golden historical month whose events have already ended
      When the visitor opens that public calendar month
      Then the historical grid renders muted linked past pills without participation states

    @EARS-19 @edge @public-calendar-states
    Scenario: An empty month renders a readable calendar, not a broken surface
      Given a far calendar month with no events and a zero year count
      When the visitor opens that public calendar month
      Then the empty desktop calendar is readable without event pills or notes
      And the mobile dot grid and selected-day agenda show no broadcasts

    @EARS-16 @EARS-17 @happy @public-calendar-states
    Scenario: The doctor navigates months by paging and by the picker with counts
      Given the public calendar month containing the horizon day
      When the visitor pages next and previous twice in the calendar
      Then every selection retains the month URL, heading and grid
      And the month picker shows all twelve API counts and a noninteractive selected marker
      And the picker distinguishes populated months, empty future months and empty archived months
      When the visitor selects another month from the calendar picker
      Then every selection retains the month URL, heading and grid

  Rule: The public feed and populated calendar share event state

    Background:
      Given the public calendar uses the supported horizon clock

    # 004 amendment 2026-10-05 replaces the week tabs with loss-free feed/month links.
    @EARS-18 @happy @public-calendar-content
    Scenario: The doctor switches the listing between feed and month views and back
      Given the guest reads the default public day-grouped feed
      When the visitor follows the calendar and feed links in both directions
      Then the current month renders and the same day-grouped feed returns with nothing lost
      And carried month, tense and facet state survive the public view round-trip

    # 004 amendment 2026-10-05 keeps past events as muted linked pills.
    @EARS-15 @EARS-19 @happy @public-calendar-content
    Scenario: The month view shows the whole month at a glance with the live event in red
      Given the current golden month contains published, live and past events
      When the visitor opens that public calendar month
      Then the desktop seven-column calendar matches the published, live and past events
      And today is outlined and the three-state calendar legend is readable
      And the mobile dots and selected-day agenda match those same events

    @EARS-9 @happy @public-calendar-content
    Scenario: A live event reads "live now" consistently on card and page
      Given the golden Academy live event is publicly readable
      When the visitor opens that live event from its listing card
      Then the live event page shows the same live signal without contradictory lifecycle copy

  Rule: The public upcoming listing carries eligible ordered cards

    @EARS-7 @EARS-8 @happy @public-read-models @004-upcoming-nearest-first
    Scenario: The listing shows published upcoming events, nearest first
      Given several published events with future air dates and some past, draft, and archived events
      When a visitor opens the upcoming-broadcasts listing
      # 004 EARS-7 includes currently airing events; when they leave is 004 EARS-23.
      Then only published or live currently-airing or future events are listed, ordered nearest air date first
      # Amended 2026-10-02 (#2537) and 2026-12-29 (#2547): the zone, its label and the range of days follow the one rule, 004 EARS-12 read under 004 «Amendment — 2026-12-29».
      And each card shows its displayed date, time and zone, title, school/series, specialties, and speakers
      And past, draft, and archived events are absent

  Rule: Remaining public event and calendar scenarios

    Background:
      Given the portal serves the public webinar surfaces on its configured origin
      And the public event read endpoints require no authentication
      And the event read model is seeded with events in each lifecycle state
      # Amended 2026-10-02 (#2537) and 2026-12-29 (#2547): the zone, its label and the range of days follow the one rule, 004 EARS-12 read under 004 «Amendment — 2026-12-29».
      And all times are presented in Europe/Moscow labeled МСК

    # --- Public event page (US-1, US-2, US-5) ---

    @EARS-1 @EARS-10 @happy
    Scenario: A guest opens a sponsor-distributed link and reads the full page without logging in
      Given a published event with a stable public URL
      When an unauthenticated visitor opens that URL
      Then the full event page is rendered server-side with no authentication required
      And the response body is identical to what a logged-in principal would receive


    @EARS-3 @happy
    Scenario: The page offers exactly one «Участвовать» CTA that enters registration
      Given a published (upcoming) event
      When a guest opens the event page and activates «Участвовать»
      Then exactly one primary participation CTA is present
      And the guest enters the registration flow (feature 005) through auth (feature 003) carrying the event context

    # --- Lifecycle states (US-6) ---

    @EARS-9 @happy
    Scenario: A live event routes toward the room
      Given an event in the "live" state
      When a registered visitor opens the event page
      Then the page shows a "live now" signal
      And the CTA routes toward the webinar room (feature 006)

    # --- Visibility & archived links (US-5, US-6) ---
    # Amended 2026-09-02 (feature 007): the `archived` state below is renamed `hidden`
    # (status "Скрыто", command "Скрыть") and `EventArchived` becomes `EventHidden`; the
    # meaning and every assertion here are unchanged. See 007-requirements-en.md ->
    # Amendment - 2026-09-02.

    # --- Upcoming-broadcasts listing (US-4) ---

    @EARS-11 @failure
    Scenario: The listing shows an empty-state when nothing is upcoming
      Given no published or live future-dated events exist
      When a visitor opens the upcoming-broadcasts listing
      Then a clear "no upcoming broadcasts" empty-state is rendered
      And the surface is neither blank nor broken

    # --- Month view & «Неделя / Месяц» switcher (US-7, US-8, US-9) ---

    # --- Cross-cutting (US-1, US-2) ---

    @EARS-13 @happy
    Scenario: Webinar surfaces use Russian copy from the typed message catalogue
      Given the portal uses its Russian message catalogue
      When a visitor reads the event page, listing, month calendar and their empty states
      Then labels, status badges, participation text, notices and calendar copy are rendered in Russian
      And that interface copy comes from the typed message catalogue without hardcoded component strings

    # Amended 2026-10-02 (#2537) and 2026-12-29 (#2547): the zone, its label and the range of days follow the one rule, 004 EARS-12 read under 004 «Amendment — 2026-12-29».
    @EARS-12 @happy
    Scenario: Times render in МСК regardless of the viewer's timezone
      Given a viewer whose browser timezone is not Europe/Moscow
      When the viewer opens the event page and the listing
      Then every date and time is presented in Europe/Moscow labeled МСК
      And no time drifts to the viewer's local timezone

    @EARS-14 @happy
    Scenario Outline: The page and card render to the vendored canvas at both breakpoints and themes
      Given the event page and a listing card
      When they render at the "<breakpoint>" breakpoint in the "<theme>" theme
      Then the layout matches the vendored neo-brutalist canvas geometry
      And no arbitrary Tailwind value is used (token-lint green)

      Examples:
        | breakpoint | theme |
        | desktop    | light |
        | desktop    | dark  |
        | mobile     | light |
        | mobile     | dark  |

  Rule: Amendment 2026-10-02 (#2537) — online and hybrid events read in the viewer's timezone; offline events keep МСК

    @EARS-12 @happy @public-event-timezones @004-online-viewer-zone
    Scenario: An online event reads in the viewer's zone after hydration
      Given the published golden online event has a valid start instant
      And the public event viewer's browser timezone is "Asia/Yekaterinburg"
      When the viewer opens the real event page with hydration held
      Then the server-rendered hero and signup show the independently expected Moscow date and time
      And after real hydration the hero and signup show the independently expected viewer date and time without a layout shift

    @EARS-12 @happy @public-event-timezones @004-online-moscow-stable
    Scenario: A Moscow-time viewer sees МСК on an online event
      Given the published golden online event has a valid start instant
      And the public event viewer's browser timezone is "Europe/Moscow"
      When the viewer opens the real event page with hydration held
      Then the server-rendered hero and signup show the independently expected Moscow date and time
      And after real hydration the hero and signup keep the independently expected Moscow date and time

    # Amended 2026-12-29 (#2547): holds for an offline event that stores no city, which is what this scenario's event is.
    @EARS-12 @happy @public-event-timezones @004-offline-msk
    Scenario: An offline event keeps МСК for every viewer
      Given a real published golden offline event has a valid future start instant
      And the public event viewer's browser timezone is "Asia/Yekaterinburg"
      When the viewer opens the real event page with hydration held
      Then the server-rendered hero and signup show the independently expected Moscow date and time
      And after real hydration the hero and signup keep the independently expected Moscow date and time
      And the same offline event's real listing card keeps the independently expected Moscow date and time

    # Amended 2026-12-29 (#2547): the label counts from Moscow time, so the online event reads "23:00 МСК−2" and the offline one stores no city; the step below keeps the live label until the code slice changes both.
    @EARS-12 @happy
    Scenario: A mixed week list groups each event under the day it shows
      Given an online event and an offline event, both starting at 01:00 МСК on 15 October
      And a viewer whose browser timezone is Europe/London
      When the viewer opens the week list
      Then the online event is grouped under 14 October and reads "23:00 GMT+1"
      And the offline event is grouped under 15 October and reads "01:00 МСК"

    @EARS-12 @failure
    Scenario: The month read rejects an unknown timezone
      Given the public month-range read
      When a caller requests a month with the zone parameter "Mars/Olympus"
      Then the read answers 400 and no events are returned

  Rule: Public lifecycle signals follow real Admin transitions

    @EARS-4 @happy @public-event-lifecycle @editor-write
    Scenario Outline: The page reflects the event's lifecycle state from the single state machine
      Given an event in the "<state>" state
      When a visitor opens the event page
      Then the hero badge, time plate, and CTA reflect the "<render>" render
      And no signal contradicts the state machine

      Examples:
        | state     | render   |
        | published | upcoming |
        | live      | live     |
        | ended     | ended    |

    @EARS-9 @edge @public-event-lifecycle @editor-write
    Scenario: An ended event drops from the listing
      Given an event that transitions from live to ended
      When the listing is re-read
      Then that event is no longer listed

  Rule: Owned public event originals remain complete and private

    @EARS-2 @happy @public-event-originals @editor-write
    Scenario: The event page carries the complete decision set
      Given a published event with speakers, specialties, partners, and a program PDF
      When a visitor opens the event page
      # Amended 2026-10-02 (#2537) and 2026-12-29 (#2547): the zone, its label and the range of days follow the one rule, 004 EARS-12 read under 004 «Amendment — 2026-12-29».
      # Amended 2026-12-22 (#4985): a guest never sees the partners. Read under 004 «Amendment — 2026-12-22».
      Then the page shows the title, school/series, start date and start time labeled МСК, description, speakers with credentials and target specialty chips, and names no partner to the guest
      And a downloadable program PDF link is present

  Rule: Amendment 2026-12-01 (#4412) — a cancelled event is public only if it was published, and keeps its listing slot marked «Отменено»

    @EARS-20 @EARS-21 @journey @happy @public-event-cancelled
    Scenario: A visitor finds a cancelled published event in its feed and calendar slot and reads its cancelled page
      Given a published upcoming event that an operator has cancelled with a public text
      When the visitor opens "/webinars"
      Then the event's card is in the «Будущие» feed in its day slot marked «Отменено», with no live signal and no participation action
      And the event is not in the «Идёт сейчас» block
      When the visitor opens the month view of the event's month
      Then the event's pill is on its day marked «Отменено» and the month count includes it
      When the visitor activates the cancelled card's pill
      Then the visitor lands on the event page showing the cancellation notice and the public text

    @EARS-20 @rule @edge @proof:api
    Scenario: A cancelled draft stays not-found and is on no public read
      Given a draft event that an operator has cancelled
      When a visitor requests its page by slug and by id
      Then both answer not-found, the same as for a non-existent event
      And the event is in no listing, month, count or «Идёт сейчас» read

    @EARS-20 @rule @edge @proof:api
    Scenario: The public projection of a cancelled event carries no internal cancellation data
      Given a published event cancelled with the category partner and a public text
      When a guest and a signed-in doctor read its public page projection
      Then both receive the same body with the public text and no reason category, left state or operator field

    @EARS-21 @rule @edge @proof:api
    Scenario: A cancelled event whose date has passed is not listed with the events that took place
      Given a published event cancelled before its start, whose start is now in the past
      When the visitor opens the «Прошедшие» tense
      Then the event is not listed there
      And the month view of its month still shows it marked «Отменено»

    @EARS-21 @rule @edge @proof:api
    Scenario: A cancelled event keeps its slot on the doctor feed, the project and direction lists and the facet counts
      Given a published upcoming doctor-audience event of one kind, linked to a project and a direction, that an operator has cancelled
      When a visitor reads the doctor storefront's «Будущие» feed, its month grid and its kind facet
      Then the event is in its day slot marked «Отменено» and the feed count and the kind's facet count include it
      When a visitor reads the project's event list and the direction's event list
      Then each lists the event in its date slot marked «Отменено»

    @EARS-21 @rule @edge @proof:api @proof:unit
    Scenario: The nearest-events teasers skip a cancelled event and fill their cap from the others
      Given four published upcoming events, the nearest of which an operator has cancelled
      When a visitor opens the Academy home, the doctor home and the specialty feed
      Then each «Ближайшие эфиры» or nearest-events block shows the three nearest events that are not cancelled
      And none of those blocks shows the cancelled event

    @EARS-21 @rule @edge @proof:api
    Scenario: The doctor home's events-per-year counter counts no cancelled event
      Given two doctor-audience events whose start is inside the counter's window and has passed, one cancelled from published and one cancelled from draft
      When a visitor opens the doctor home
      Then the «событий за год» counter counts neither of them

  Rule: Amendment 2026-12-29 (#2547, #4986) — an in-person event reads in the time of its city, and one over several days shows its range

    @EARS-12 @EARS-22 @journey @happy
    Scenario: A doctor finds a two-day event of another city in the feed and reads one and the same time everywhere
      Given a published in-person event in Владивосток from 23 April 10:00 to 24 April 18:00 of the city's time
      And a viewer whose browser timezone is Europe/Moscow
      When the viewer opens the events feed
      Then the event is one card under 23 April reading "23–24 апреля" and "10:00 МСК+7"
      When the viewer opens the card
      Then the page reads "23–24 апреля, 10:00 (МСК+7) · 2 дня" and names no minutes

    @EARS-12 @rule @edge
    Scenario Outline: The zone label counts from Moscow time at the start of the event
      Given a published in-person event whose city lives by <zone> and that starts on <date>
      When any viewer opens its page
      Then the zone label reads "<label>"

      Examples:
        | zone               | date            | label    |
        | Europe/Moscow      | 15 January 2027 | МСК      |
        | Asia/Vladivostok   | 15 January 2027 | МСК+7    |
        | Europe/Kaliningrad | 15 January 2027 | МСК−1    |
        | Asia/Kolkata       | 15 January 2027 | МСК+2:30 |
        | Europe/Berlin      | 15 January 2027 | МСК−2    |
        | Europe/Berlin      | 15 July 2027    | МСК−1    |

    @EARS-12 @rule @happy
    Scenario: An online event is labelled from Moscow time in the viewer's zone
      Given a published online event starting at 19:00 МСК
      And a viewer whose browser timezone is Asia/Yekaterinburg
      When the viewer opens its page
      Then the server-rendered page reads "19:00 МСК"
      And after hydration it reads "21:00 МСК+2" without a layout shift

    @EARS-12 @rule @happy
    Scenario: A hybrid event names the local time in its venue block
      Given a published hybrid event in Екатеринбург starting at 19:00 МСК
      And a viewer whose browser timezone is Europe/Moscow
      When the viewer opens its page
      Then the start reads "19:00 МСК"
      And the venue block also names the start as "21:00 МСК+2"

    @EARS-12 @rule @edge
    Scenario: An in-person event without a city shows Moscow time
      Given a published in-person event that stores no city and starts at 10:00 МСК
      And a viewer whose browser timezone is Asia/Vladivostok
      When the viewer opens its page and its card
      Then both read "10:00 МСК"

    @EARS-12 @rule @edge
    Scenario: An in-person event stands under the date of its city
      Given a published in-person event in Петропавловск-Камчатский at 08:00 on 1 May of the city's time
      And that moment is 23:00 on 30 April in Moscow
      When a viewer in Moscow opens the feed and the month views of April and May
      Then the event stands under 1 May in the feed and on 1 May in the month of May
      And the month of April neither shows nor counts it

    @EARS-12 @EARS-24 @rule @edge
    Scenario: Events of one day are ordered by the time they show
      Given on 24 April a published in-person event in Новосибирск at 12:30 and one in Москва at 10:00, both of their city's time
      And a published in-person event in Казань from 23 to 25 April
      And a live online event of the same day
      When a viewer in Moscow opens the cell, the agenda and the feed of 24 April
      Then the live event is first in each of them
      And in the cell and the agenda the event in Казань follows with "2-й день"
      And the event of 10:00 in Москва stands above the event of 12:30 in Новосибирск

    @EARS-12 @EARS-22 @rule @edge
    Scenario: A past in-person event keeps the time of its city
      Given an ended in-person event in Владивосток from 23 April 10:00 to 24 April 18:00 of the city's time
      When a viewer in Moscow opens its page
      Then the page reads "23–24 апреля" and "10:00" with the label "МСК+7", as before the event

    @EARS-22 @rule @edge
    Scenario Outline: The range of days is written by the borders it crosses
      Given a published in-person event in Москва from <start> to <end>
      When a viewer opens its page
      Then the date reads "<range>" and the length reads "<length>"

      Examples:
        | start                  | end                    | range                            | length    |
        | 2027-04-23 09:00       | 2027-04-24 18:00       | 23–24 апреля                     | 2 дня     |
        | 2027-04-30 10:00       | 2027-05-02 16:00       | 30 апреля – 2 мая                | 3 дня     |
        | 2026-12-30 10:00       | 2027-01-02 15:00       | 30 декабря 2026 – 2 января 2027  | 4 дня     |
        | 2027-04-23 09:00       | 2027-04-25 00:00       | 23–24 апреля                     | 2 дня     |
        | 2027-04-23 10:00       | 2027-04-24 00:00       | 23 апреля                        | 840 минут |
        | 2027-04-23 19:00       | 2027-04-24 00:30       | 23 апреля                        | 330 минут |

    @EARS-23 @rule @happy
    Scenario: An event over several days is not among the past ones on its second day
      Given a published in-person event from yesterday 10:00 to tomorrow 17:00, which nobody has opened as live
      And a doctor registered for it
      When a visitor opens «Будущие» on either storefront
      Then the event is one card under «Сегодня» and the count of the tab includes it
      When the doctor opens «Мои события»
      Then the event is in «Предстоящие»
      When its planned end has passed
      Then it is in neither list

    @EARS-12 @EARS-22 @rule @edge
    Scenario: The «Идёт сейчас» strip names the end of a live in-person event by its city
      Given a live in-person event in Владивосток from yesterday 10:00 to 24 April 18:00 of the city's time
      When a viewer in Moscow opens the events feed
      Then the strip reads "до 24 апреля, 18:00 МСК+7"

    @EARS-23 @rule @edge
    Scenario: A short event keeps its six hours after the start
      Given a published in-person event of 90 minutes that started five hours ago
      When a visitor opens «Будущие» on either storefront
      Then the event is listed

    @EARS-24 @rule @happy
    Scenario: The month shows an event over several days on each of its days
      Given a published in-person event in Владивосток from 30 October 09:00 to 1 November 16:00 of the city's time
      When a visitor opens the month view of October
      Then the cell of 30 October shows "09:00" without a zone label and the cell of 31 October shows "2-й день"
      And the agenda of 30 October shows "09:00 МСК+7"
      When the visitor opens the month view of November
      Then the cell of 1 November shows "3-й день"
      And the month counts of October and of November each include the event once

    @EARS-24 @rule @edge
    Scenario: A second day without a group of its own opens the feed at the card of the event
      Given a published in-person event on 23 and 24 April and no other event on 24 April
      When a visitor follows the day 24 April from the month view into the feed
      Then the feed opens at the group of 23 April, where the event's card stands
