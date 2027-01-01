# 007 — Minimal event admin scenarios
# Gherkin for the authoring vertical of the Webinars epic wave 1 (create/edit an event, configure
# the stream from an explicit provider enum, drive the origin-selected disjoint lifecycles:
# platform draft → published → live → ended → hidden, with the terminal cancelled reached from
# draft or published; legacy in_archive ⇄ hidden,
# and open/close the platform live room). Happy path = the full
# arc one operator/director runs for the 2026-07-17 webinar; plus failure branches. Translated to
# Playwright via playwright-bdd against the Refine admin app — this is a user-facing spec, so the
# browser run is a required deliverable (owned + tracked by the 007 admin-integration + E2E child
# Issue, open-ears-issues step 3a), not a bare footnote.
# Tags map scenarios to EARS handlers in 007-requirements-en.md; each EARS realizes a US-N in 007-product.md.

@host:admin
Feature: Minimal event admin — one operator creates, publishes, streams, runs, and archives a webinar

  Background:
    Given the admin app is served on its configured origin with a platform_admin session (feature 003)
    And the object storage (MinIO/Timeweb) is available for the program PDF
    And EventLifecycleState has the closed set draft, published, live, ended, hidden, cancelled, in_archive with origin selecting the disjoint platform lifecycle draft → published → live → ended → hidden, where draft and published may also move to the terminal cancelled, or legacy lifecycle in_archive ⇄ hidden
    And all absolute times are entered as МСК and stored as one canonical instant
    And the public event page and listing (feature 004), registration (feature 005), and the room (feature 006) read the state 007 writes

  # --- The full happy-path arc (US-1 → US-5) ---

  @EARS-1 @EARS-2 @EARS-3 @EARS-4 @EARS-5 @EARS-6 @happy
  Scenario: One operator runs a webinar end to end, from creation to archive
    Given a platform_admin operator in the admin app
    When the operator creates an event with title, school, date and time in МСК, description, ordered free-text speakers, target specialties, and a program PDF
    Then the event is created in the draft state
    And the event is not publicly reachable
    When the operator uploads the program PDF
    Then the program PDF is stored in object storage and referenced on the event
    When the operator configures the stream with provider "rutube" and an embed reference
    And the operator publishes the event
    Then the event transitions to published
    And the event becomes publicly reachable and registration opens
    When the director opens the room on air day
    Then the event transitions to live
    And registered doctors are admitted to the room and presence capture starts
    When the director closes the room after the broadcast
    Then the event transitions to ended
    And room admission and heartbeat acceptance stop and the presence window is bounded
    When the operator archives the ended event
    Then the event transitions to archived
    And the event leaves all public surfaces

  # --- Event authoring (US-1) ---

  @EARS-1 @happy
  @event-authoring-originals
  Scenario: A created event starts in draft and stores one canonical instant for a МСК time
    Given a platform_admin operator in the admin app
    When the operator creates an event with a date and time entered as МСК
    Then the event is created in the draft state
    And the entered МСК time is stored as one canonical instant
    And the event is absent from every public surface until it is published

  @EARS-1 @happy
  Scenario: Speakers are stored as an ordered list of free-text entries in wave 1
    Given a platform_admin operator creating an event
    When the operator adds speakers as ordered name and regalia text entries
    Then the speakers persist in order as free-text entries
    And no reference to a real user or speaker record is required in wave 1

  # --- Edit + program PDF replacement (US-2) ---

  @EARS-2 @happy
  Scenario: Replacing the program PDF after publish serves the current file on the public page
    Given a published event with a program PDF
    When the operator uploads a replacement program PDF
    Then the stored program PDF reference is updated
    And the public event page (feature 004) serves the current file
    And the superseded file is no longer served
    And the superseded object is deleted from object storage once the swap commits
    And the operator did not have to unpublish to make the change

  @EARS-2 @rule @proof:api @unwanted
  Scenario: A failed superseded-object delete never fails the edit and is retried
    Given a published event with a program PDF
    And object storage refuses the delete of the superseded object
    When the operator uploads a replacement program PDF
    Then the edit succeeds and the public event page serves the current file
    And the superseded object is deleted once object storage accepts the delete

  # --- Stream configuration (US-3) ---

  @EARS-3 @happy
  @event-authoring-originals
  Scenario Outline: The stream is configured from an explicit provider enum
    Given a platform_admin operator configuring the stream of an event
    When the operator selects provider "<provider>" and sets an embed reference
    Then the stream config records provider "<provider>" and the embed reference
    And the room (feature 006) instantiates the player from exactly this config, never from the URL

    Examples:
      | provider |
      | rutube   |
      | youtube  |

  @EARS-3 @failure
  Scenario: An unknown stream provider is rejected at configuration time
    Given a platform_admin operator configuring the stream of an event
    When the operator submits a provider outside the closed enum rutube | youtube
    Then the stream configuration is rejected
    And no stream config is recorded for the unknown provider

  @EARS-3 @happy
  @event-authoring-originals
  Scenario: A wrong stream URL is correctable while the event is published
    Given a published event whose stream config has the wrong embed reference
    When the operator corrects the embed reference before opening the room
    Then the updated stream config is recorded
    And no state reversal (unpublish) was needed

  # --- Lifecycle transitions & the closed set (US-4, US-5) ---

  @EARS-4 @happy
  Scenario: Publish is refused unless the event is in draft
    Given an event that is already published
    When the operator attempts to publish it again
    Then the publish is refused
    And the event stays in its current state

  @EARS-5 @happy
  Scenario: Opening and closing the room are the live and ended transitions
    Given a published event on air day
    When the director opens the room
    Then the event transitions to live and the room admits registered doctors
    When the director closes the room
    Then the event transitions to ended and admission and heartbeat acceptance stop

  @EARS-6 @happy
  Scenario: Archiving is a manual operator action with no scheduler
    Given an ended event
    When the operator archives it
    Then the event transitions to archived and leaves all public surfaces
    And no scheduler or time-based automation archived it

  @EARS-7 @failure
  Scenario Outline: An invalid lifecycle jump is refused server-side and never offered in the UI
    Given an event in the "<from>" state
    When a jump to "<to>" is attempted
    Then the transition is refused server-side
    And the admin UI never offered that transition from the "<from>" state

    # Amended 2026-09-02 (source: #1748 + #1741): the 2026-08-17 amendment that made
    # `published -> ended` legal behind MarkEventEnded is WITHDRAWN and never shipped,
    # so that row is part of the refused set again. `archived` below is read as its new
    # name `hidden` (rename, meaning unchanged). See 007-requirements-en.md / -ru.md ->
    # Amendment - 2026-09-02 and 007-design.md -> Amendment - 2026-09-02; the full
    # design of both machines is 014-design.md section 3.1.
    Examples:
      | from      | to        |
      | draft     | live      |
      | draft     | ended     |
      | published | ended     |
      | archived  | published |
      | live      | published |

  # Amended 2026-09-02 (source: #1748 + #1741) - annotated example, not yet a shipped
  # assertion. It is delivered by feature 014's EARS-23...EARS-28 Issues together with
  # the `archived` -> `hidden` rename migration; the scenarios below state the contract
  # 007 is amended to, so the two machines can never be read as one graph with a fork.
  @EARS-7 @amendment-2026-09-02 @failure
  Scenario Outline: The two lifecycles are disjoint - a command of the other machine is refused
    Given an event with origin "<origin>" in the "<state>" state
    When the command "<command>" is invoked on it
    Then the command is refused with 409 INVALID_TRANSITION and nothing is mutated
    And the admin lifecycle bar never offered "<command>" for that event

    Examples:
      | origin   | state      | command                |
      | legacy   | hidden     | PublishEvent           |
      | legacy   | hidden     | OpenRoom               |
      | legacy   | in_archive | CloseRoom              |
      | legacy   | in_archive | HideEvent              |
      | legacy   | hidden     | ConfigureStream        |
      | platform | ended      | ArchiveLegacyBroadcast |
      | platform | hidden     | HideLegacyBroadcast    |

  @EARS-6 @amendment-2026-09-02 @happy
  Scenario: A legacy broadcast is born hidden and enters the shown archive by an explicit command
    Given the operator creates an archival broadcast with a title, held-at instant, duration, speakers and a recording
    Then the event is created with origin legacy in the hidden state
    And it appears on no public surface and has no room, stream config or presence window
    When the operator publishes its recording and archives it
    Then the event transitions to in_archive and is listed in the public archive exactly like an ended broadcast with a published recording
    When the operator hides it
    Then the event transitions back to hidden and leaves every public listing

  @EARS-7 @failure
  Scenario: There is no unpublish transition
    Given a published event
    When an attempt is made to move it back to draft
    Then the transition is refused
    And no published-to-draft path exists in the closed transition set

  # --- Cross-cutting: authorization (US-1..US-5) ---

  @EARS-8 @failure
  Scenario Outline: A non-admin caller cannot author or transition an event
    Given a caller whose role is "<role>"
    When the caller attempts an authoring write or a lifecycle transition
    Then the request is refused
    And no event is created, edited, or transitioned

    Examples:
      | role         |
      | doctor_guest |
      | public       |

  @EARS-8 @happy
  Scenario: The produced public projection stays publicly readable
    Given a published event authored in the admin
    When a public caller requests the event page projection (feature 004)
    Then the public event projection is returned without authentication
    And no admin-only or operator field is exposed

  # --- Cross-cutting: single source of truth (US-1..US-5) ---

  @EARS-9 @happy
  Scenario Outline: Admin state is exactly what the portal surfaces reflect
    Given an event that the operator has moved to the "<state>" state
    When the admin display and the portal surfaces are read for that event
    Then both resolve the same EventLifecycleState "<state>"
    And there is no second visibility flag to reconcile

    Examples:
      | state     |
      | draft     |
      | published |
      | live      |
      | ended     |
      | archived  |

  # --- Cross-cutting: МСК copy (US-1, US-2, US-3) ---

  # Amended 2026-12-29 (#2547): an in-person event with a city is shown in the time of that city; read under 007 «Amendment — 2026-12-29».
  @EARS-10 @happy
  Scenario: Absolute admin times render in МСК regardless of the operator's timezone
    Given an operator whose browser timezone is not Europe/Moscow
    When the operator views the event list and detail
    Then every absolute date and time is presented in Europe/Moscow labeled МСК
    And no time drifts to the operator's local timezone
    And no user-facing string is hardcoded outside the message catalog

  # --- Cross-cutting: stock Refine, no canvas (US-1) ---

  @EARS-11 @happy
  Scenario: The admin surface is built on stock Refine with no canvas-fidelity gate
    Given the admin app for the events resource
    When the admin surface is built
    Then it uses stock Refine components with the adopt-before-bespoke gate recorded
    And token discipline (no arbitrary Tailwind) holds for any bespoke styling
    And there is no canvas-fidelity check because no admin canvas exists (Stage-A gap)

  # --- Amendment 2026-10-13: hide the registrant count; on by default since 2026-10-29, #3479 (US-1, US-2) ---

  @EARS-12 @happy @event-count-visibility
  Scenario: A new event hides its registrant count by default
    Given an operator creating an event without touching the «Скрыть число записавшихся» option
    When the operator saves the event
    Then the event persists hide_sign_up_count true, because the option is on by default
    And the editor shows the option as on when the event is reopened
    And a public read of the event carries signUpCount null

  @EARS-12 @happy @event-count-visibility
  Scenario: An operator shows the registrant count of an event
    Given an event with registrants and the «Скрыть число записавшихся» option on by default
    When the operator turns the option off and saves the event
    Then the event persists hide_sign_up_count false
    And the editor shows the option as off when the event is reopened
    And a public read of the event carries the registrant count as signUpCount

  @EARS-12 @edge
  Scenario: An event that existed before the default changed reads hidden
    Given an event created before 2026-10-29 with the «Скрыть число записавшихся» option off
    When the 2026-10-29 default change is applied
    Then the event persists hide_sign_up_count true
    And the operator sees the option on in the editor
    And a public read of the event carries signUpCount null

  @EARS-12 @failure
  Scenario: A caller who may not edit the event cannot change the option
    Given a doctor_guest or a public caller
    When they try to set the «Скрыть число записавшихся» option through UpdateEvent
    Then the command is refused as for any other admin command (EARS-8)

  # --- Amendment 2026-10-28: show the live participant count to viewers (US-1, US-2) ---

  @EARS-13 @happy @event-count-visibility
  Scenario: An operator shows the live participant count of an event to viewers
    Given an event with the «Показывать зрителям число участников» option off by default
    When the operator turns the option on and saves the event
    Then the event persists show_presence_count true
    And the editor shows the option as on when the event is reopened
    And a registered doctor's room read of the live event carries the presence count

  @EARS-13 @edge
  Scenario: An event that existed before the option reads it as off
    Given an event created before the «Показывать зрителям число участников» option existed
    When the operator opens it in the editor
    Then the option is shown off
    And a registered doctor's room read of the live event carries no presence count

  @EARS-13 @failure
  Scenario: A caller who may not edit the event cannot change the option
    Given a doctor_guest or a public caller
    When they try to set the «Показывать зрителям число участников» option through UpdateEvent
    Then the command is refused as for any other admin command (EARS-8)

  # --- Amendment 2026-11-26: the admin event list sorts by date and filters (US-2, US-5) ---

  @EARS-14 @rule @proof:api @edge
  Scenario: The admin event list period reads Moscow days and the picker order stays alphabetical
    Given events starting just before, on and just after one Moscow calendar day, in more than one school and state
    When the event list is asked for that one-day period and one school and state, sorted by start date newest first, one event per page
    Then exactly that school's events in that state starting on that Moscow day are listed, newest first, page by page, and the total counts only them
    And a list request without a sort still returns the events alphabetically by title, as the event pickers read them
    And a request with an unknown parameter or an inverted period is refused

  @EARS-14 @journey @happy @event-list-journey
  Scenario: An operator finds events in the admin list by sorting and filtering, and a reload keeps the view
    Given a platform_admin operator with events of several schools, states and start dates
    When the operator opens the event list narrowed to those events by the search
    Then the events are listed newest start date first and the default order is not in the address
    When the operator sorts the list by title
    Then the events are listed by title from А to Я and the sort is in the address
    When the operator narrows the list to published events starting in a period of Moscow days
    Then only those events are listed and each filter is shown as a removable chip
    When the operator reloads the page
    Then the same sorted and filtered view is shown
    When the operator picks a «по» day before the «с» day
    Then the «по» day is refused in place and is not applied
    When the operator resets every filter with «Сбросить всё»
    Then no filter chip remains and the list keeps only its sort

  # --- 007 EARS-15 / EARS-16 (#1749, #1750): the lifecycle graph and the confirmation ---

  @EARS-15 @EARS-16 @journey @happy @lifecycle-confirm-journey
  Scenario: An operator moves an event along its lifecycle graph, confirming every transition and cancelling one
    Given a platform_admin operator on the page of a new draft event with its stream configured
    Then the lifecycle graph shows draft as current with published, live, ended and hidden ahead, each state with its own meaning under its name
    When the operator presses the publish action
    Then the publish button turns in place into its confirm with «Отмена» beside it and the other actions hidden, and the text beside them names the move from draft to published, what follows it and that it cannot be undone, with the focus on the confirm
    When the operator cancels the confirmation
    Then no command is sent and the event stays a draft
    When the operator confirms each transition in turn to published, live, ended and hidden
    Then each confirm sends exactly one command and the graph marks the passed states done

  @EARS-15 @rule @proof:unit @edge
  Scenario: A legacy эфир's graph shows only its own two states as a two-way pair
    Given a legacy эфир in the hidden state
    When the operator opens its admin page
    Then the lifecycle graph shows only hidden and in_archive, joined both ways, with hidden current and neither marked done
    And each of its two states carries its legacy sentence, the hidden one not the platform one

  @EARS-16 @rule @proof:unit @edge
  Scenario: A transition of the reversible legacy pair confirms without the no-return line
    Given a legacy эфир in the in_archive state
    When the operator presses «Скрыть»
    Then the confirmation names the move from in_archive to hidden and what follows it
    And it does not say that the previous state cannot be restored

  @EARS-16 @rule @proof:app-e2e @failure
  Scenario: A confirmed transition the server refuses ends the inline confirmation and explains the refusal as before
    Given a draft event another operator has just published in a second tab
    When the operator confirms the publish action on the stale screen
    Then the inline confirmation ends and the refusal is shown in the lifecycle alert
    And the screen re-reads the event and stops offering the refused action

  # --- 007 EARS-17…EARS-23 (#4412, #1814): cancellation, in-place reschedule with a letter, copy ---

  @EARS-17 @EARS-18 @EARS-21 @journey @happy @event-cancel-journey
  Scenario: An operator cancels a published event with a category and a public text, and its registrants get the cancellation letter
    Given a published platform event with two active registrations and one withdrawn registration
    And a platform_admin operator on its admin page
    When the operator presses «Отменить мероприятие»
    Then the inline confirmation shows the move to «Отменено», the no-return line, a required reason-category select and an optional public-text field with its 1000-character limit, and the confirm is disabled
    When the operator picks «Спикер», types «Спикер заболел, мероприятие пройдёт позже» and confirms
    Then the event is cancelled, the graph shows draft and published done and «Отменено» current with nothing after it
    And the admin page shows the category «Спикер» and the public text read-only, and offers no lifecycle action and no edit
    And one event.cancelled audit row records the left state published and the category speaker
    And each of the two active registrants gets one cancellation letter with the title, the start in МСК, the public text and the link to the event page, and none of the letters names the category
    And the withdrawn registrant gets no letter

  @EARS-17 @rule @failure
  Scenario Outline: Cancelling an event outside draft and published is refused with nothing changed
    Given a <origin> event in the <state> state
    When an operator sends the cancel command for it with the category other
    Then the command is refused with 409 INVALID_TRANSITION
    And the event keeps its state, no audit row is written and no letter is sent

    Examples:
      | origin   | state      |
      | platform | live       |
      | platform | ended      |
      | platform | hidden     |
      | platform | cancelled  |
      | legacy   | in_archive |
      | legacy   | hidden     |

  @EARS-17 @rule @failure
  Scenario: The cancel command refuses a missing category, an unknown one and an over-long public text
    Given a published platform event
    When an operator sends the cancel command with no category, then with the category «postponed», then with a public text of 1001 characters
    Then each command is refused with 400 and the event stays published

  @EARS-17 @rule @edge
  Scenario: The generic transition route does not move an event to cancelled
    Given a published platform event
    When an operator sends the generic transition command with the target cancelled
    Then the command is refused with 400 and the event stays published

  @EARS-17 @EARS-21 @rule @edge
  Scenario: A draft cancelled before it was announced stays non-public and sends no letter
    Given a draft platform event
    When an operator cancels it with the category partner and no public text
    Then the event is cancelled with the left state draft and the public text empty
    And no letter is sent
    And its public address answers not found

  @EARS-17 @rule @edge
  Scenario: A cancelled event takes no edit, no stream change, no room and no registration
    Given a cancelled platform event
    When an operator sends an edit, a stream configuration and an open-room command for it
    Then each command is refused and the event is unchanged
    And a doctor's registration on it is refused

  @EARS-19 @EARS-20 @journey @happy @event-reschedule-journey
  Scenario: An operator moves a published event to a new date in place and its registrants get the new date
    Given a published platform event for the doctor storefront with two active registrations
    And a platform_admin operator on its edit form
    When the operator changes the start date and time
    Then the form states under the date field that the registrants will get a letter about the new time
    When the operator saves the form
    Then the event keeps its slug, its registrations and its published state with the new start
    And one event.rescheduled audit row records the previous and the new start
    And each active registrant gets one letter with the title, the previous and the new start in МСК and the link to the event page on the doctor storefront

  @EARS-19 @rule @proof:api @edge
  Scenario: A start change on a draft is an ordinary edit
    Given a draft platform event
    When an operator changes its start
    Then no event.rescheduled row is written and no letter is sent

  @EARS-19 @rule @proof:api @edge
  Scenario Outline: A start change on a live or ended event is recorded as a date correction without a letter
    Given a platform event in the <state> state with an active registration
    When an operator changes its start
    Then the change is saved and one event.date_corrected row records the previous and the new start
    And no event.rescheduled row is written and no letter is sent

    Examples:
      | state |
      | live  |
      | ended |

  @EARS-19 @EARS-20 @rule @proof:api @edge
  Scenario: Saving a published event with its start unchanged sends nothing, so a repeated reschedule sends nothing again
    Given a published platform event with an active registration
    When an operator saves an edit that carries the stored start unchanged
    Then no event.rescheduled row is written and no letter is sent
    When the operator changes its start and the same request is sent a second time
    Then exactly one event.rescheduled row exists and the registrant gets exactly one letter

  @EARS-20 @rule @proof:api @failure
  Scenario: A rejected reschedule letter never fails the edit and is logged without the address
    Given a published platform event with two active registrations and a mailer that rejects one letter
    When an operator changes its start
    Then the edit succeeds and the other registrant gets the letter
    And the rejection is logged by registration id, the address appears in no log line, and the letter is not retried

  @EARS-22 @EARS-23 @journey @happy @event-copy-replacement-journey
  Scenario: An operator copies a cancelled event as its replacement and the cancelled page points to it once it is published
    Given a cancelled platform event with the category moved, two experts, a project, a direction, a program PDF and a configured stream
    And a platform_admin operator on its admin page
    When the operator presses «Копировать»
    Then an inline form asks for the date and time in МСК and offers «Это замена отменённого мероприятия»
    When the operator enters a date, checks the replacement option and confirms
    Then the new draft's admin page is shown with the same title, the two experts in order, the project, the direction and a program PDF, and no stream configured
    And the cancelled event's admin page names the new draft as its replacement
    And one event.copied row on the copy names the source and one event.replacement_marked row is on the cancelled event
    When the operator publishes the copy
    Then the cancelled event's public page shows «перенесено →» linking the copy

  @EARS-22 @rule @edge
  Scenario: A copy carries the authored data and none of the per-occasion data
    Given a published platform event with registrations, a seats remainder, a recording-readiness date, congress submission settings and a program PDF
    And active and retired expert, project and direction links, a programme-committee grant and a desk registrar's event-registrar grant
    When an operator copies it with a new start
    Then the copy is a platform draft with a new slug, the entered start and the source's title, school, duration, description, specialties, partner, venue, kind, format, audience, both display flags, the active experts in their order, the active projects and directions, and the programme-committee grant
    And the event-registrar grant stays with the source only
    And it has no registrations, no seats remainder, no recording-readiness date, no congress submission settings, no stream config and no cancellation data
    And its program PDF is a different stored object with the same content, so replacing the source's PDF leaves the copy's file served

  @EARS-22 @rule @edge
  Scenario: A legacy эфир is copied into a platform draft
    Given a legacy эфир in the in_archive state with a recording
    When an operator copies it with a new start
    Then the copy is a platform draft with no recording
    And its lifecycle graph is the platform one

  @EARS-22 @rule @failure
  Scenario: A copy that fails the create validation writes nothing
    Given a published platform event whose kind has since been retired
    When an operator copies it with a new start
    Then the copy is refused and no event, no link row, no audit row and no stored object is left

  @EARS-23 @rule @proof:api @failure
  Scenario: The replacement option on a source that is not cancelled is refused
    Given a published platform event
    When an operator sends the copy command for it with the replacement option
    Then the command is refused with 409 EVENT_NOT_CANCELLED and no event is created

  # --- 007 EARS-24 (#4719): publishing warns about linked experts who are not published ---

  @EARS-24 @rule @proof:app-e2e @happy
  Scenario: Publishing an event with unpublished experts says how many will not be visible
    Given a draft platform event with active links to two draft experts and one published expert
    When the operator presses «Опубликовать»
    Then the inline confirmation warns that two experts will not be visible on the site and the focused confirm is described by that warning
    When the operator cancels
    Then no command is sent and the event stays a draft
    When the operator presses «Опубликовать» again and confirms
    Then the event is published

  @EARS-24 @rule @proof:app-e2e @edge
  Scenario: Publishing an event whose experts are all published carries no warning
    Given a draft platform event with an active link to a published expert and a retired link to a draft expert
    When the operator presses «Опубликовать»
    Then the inline confirmation carries no warning about experts

  @EARS-24 @rule @proof:app-e2e @edge
  Scenario: The confirmation does not take the focus from an operator who moved on
    Given a draft platform event with an active link to a draft expert and a slow read of the links
    When the operator presses «Опубликовать» and goes to a field of another form before the read ends
    Then the inline confirmation opens and the focus stays in that field
    And pressing Enter there sends no publish command

  @EARS-24 @rule @proof:app-e2e @failure
  Scenario: A failed read of the experts does not hold the publish back
    Given a draft platform event whose expert links cannot be read
    When the operator presses «Опубликовать»
    Then the inline confirmation says that the experts could not be checked
    When the operator confirms
    Then the event is published

  # --- 007 EARS-25 (#1719, #1720): a save applies only to the version it was read at ---

  @EARS-25 @rule @proof:app-e2e @failure
  Scenario: A save from an outdated form is refused and the input stays
    Given two administrators have opened one event
    And the second one has saved a new description
    When the first one saves a new title
    Then the save is refused, the form says that nothing was saved and why, and the typed title stays
    And the event keeps the second administrator's description and its own title
    When the first one loads the current data, enters the title again and saves
    Then the event carries both changes

  @EARS-25 @rule @proof:app-e2e @edge
  Scenario: The operator's own writes do not make an open edit outdated
    Given an operator is editing the title of a draft event
    When the operator saves the stream config and publishes the event on the same page
    And then saves the title
    Then the title is saved

  @EARS-25 @rule @proof:api @failure
  Scenario: A refused save with a program PDF leaves the stored file and no new object
    Given an event with a program PDF
    When a save with another PDF is sent from an outdated version
    Then it is refused with 412, the event keeps its PDF and the sent file is not stored

  @EARS-25 @rule @proof:app-e2e @edge
  Scenario: An event whose state allows no edit shows its data and the reason
    Given a hidden platform event
    When an operator opens it
    Then its data is shown read-only with the reason and no form is offered

  # --- 007 EARS-26…EARS-28 (#2547, #4986): the city, the zone and the days of an in-person event ---

  @EARS-26 @EARS-27 @journey @happy
  Scenario: An operator announces a two-day event in another city by its local time
    Given a platform_admin operator on the create form with the format in person
    When the operator finds "Владивосток" in the settlement book and chooses it
    And enters the start 23 April 2027 10:00 and the end 24 April 2027 18:00
    Then the form shows "По Москве: 23 апреля, 03:00", "2 дня" and the line of the site
    When the operator saves and publishes the event
    Then its start is stored as 23 April 2027 00:00 UTC and its length as 1920 minutes
    And its public page reads "23–24 апреля, 10:00 (МСК+7) · 2 дня"
    When the operator opens its card again
    Then the form shows the same city, start and end

  @EARS-26 @rule @happy
  Scenario: A city abroad is typed and its zone is chosen from the list
    Given a platform_admin operator on the create form with the format in person
    When the operator types the city "Берлин", chooses the zone "Europe/Berlin" and enters a start and an end
    Then the event stores that city and that zone and no settlement

  @EARS-26 @rule @proof:api @proof:app-e2e @edge
  Scenario: A settlement of a region with several zones takes one of them
    Given a platform_admin operator who chose a settlement of Yakutia for an in-person event
    Then the form offers the three zones of the region with the main one chosen
    When a save carries a zone outside the region
    Then it is refused at the zone and nothing is written

  @EARS-26 @rule @proof:api @proof:app-e2e @failure
  Scenario Outline: An in-person event is not saved with an incomplete city
    Given a platform_admin operator
    When the operator saves <change>
    Then the save is refused with 400 at the <field> field and nothing is written

    Examples:
      | change                                                        | field |
      | a new in-person event without a city                          | city  |
      | an online event switched to in person without a city          | city  |
      | an in-person event with its stored city removed               | city  |
      | an in-person event with a typed city and no zone              | zone  |
      | an in-person event with the zone "Mars/Olympus"               | zone  |

  @EARS-26 @rule @proof:api @proof:app-e2e @edge
  Scenario: An in-person event that never had a city can still be edited
    Given a published in-person event that stores no city
    When an operator changes its description and saves
    Then the save is applied and the event still shows its time in МСК
    And the form says that the time is shown as Moscow time until a city is chosen

  @EARS-26 @rule @proof:api @edge
  Scenario: A change of the reference book does not move a stored event
    Given an in-person event stored with a settlement, its name and its zone
    When a later load of the book renames and retires that settlement
    Then the event keeps the name and the zone it was stored with

  @EARS-27 @rule @failure
  Scenario Outline: A wrong start or end of an in-person event is refused at its field
    Given a platform_admin operator editing an in-person event in Берлин
    When the operator saves the start <start> and the end <end>
    Then the save is refused with 400 at the <field> field and nothing is written

    Examples:
      | start            | end              | field |
      | 2027-04-23 10:00 | 2027-04-23 10:00 | end   |
      | 2027-04-23 10:00 | 2027-04-22 18:00 | end   |
      | 2027-04-23 10:00 | 2027-05-07 10:01 | end   |
      | 2027-03-28 02:30 | 2027-03-28 12:00 | start |

  @EARS-27 @rule @edge
  Scenario: Moving the start keeps the length
    Given an in-person event from 23 April 10:00 to 24 April 18:00
    When the operator moves the start to 14 May 10:00 in the form
    Then the end reads 15 May 18:00

  @EARS-27 @rule @failure
  Scenario: An event over several days cannot become an online one
    Given an in-person event of 32 hours
    When an operator switches it to online and saves
    Then the save is refused with 400 at the length field and nothing is written

  @EARS-28 @rule @proof:api @proof:app-e2e @edge
  Scenario: A city in another zone moves a published event and sends the letter
    Given a published in-person event in Москва on 23 April 2027 at 10:00 with two active registrations
    When an operator changes its city to Владивосток and leaves the hours
    Then the form states that the registrants will get a letter about the new time
    When the operator saves
    Then the event starts seven hours earlier than before and still at 10:00 of its city
    And one event.rescheduled audit row records both starts
    And each registrant gets one letter with "23 апреля 2027, пятница, 10:00 МСК" and "23 апреля 2027, пятница, 10:00 МСК+7", each with its city

  @EARS-28 @rule @proof:api @proof:app-e2e @edge
  Scenario Outline: A change that keeps the start instant sends no letter
    Given a published in-person event that stores no city and starts on 23 April 2027 at 10:00 МСК with an active registration
    When an operator saves <change>
    Then no event.rescheduled row is written and no letter is sent

    Examples:
      | change                                                      |
      | the city Казань with the same hours                         |
      | the city Самара with the start corrected to 11:00           |
      | another end on the next day                                 |

  # --- Amendment 2026-12-30 (#4987): broadcasts run on Kinescope and are set up from the stream card ---

  @EARS-29 @EARS-31 @EARS-32 @journey @happy
  Scenario: An operator sets up a Kinescope broadcast and moves a live event to it
    Given a platform_admin operator on the page of a live event whose stream is another provider
    When the operator chooses Kinescope in the stream card and creates the broadcast
    Then the card says that the broadcast is ready and the room still shows the earlier provider
    When the operator asks for the server and the key
    Then the card shows both with copy buttons
    When the operator switches the stream to Kinescope and confirms it in place
    Then the stream of the event is the Kinescope broadcast

  @EARS-29 @rule @happy @proof:api @proof:app-e2e
  Scenario Outline: A created broadcast becomes the stream before the event is on air
    Given a <state> platform event whose stream is not Kinescope
    When an operator creates the Kinescope broadcast and Kinescope confirms it
    Then the stream of the event is "kinescope" with the id Kinescope gave
    And nobody has typed that id

    Examples:
      | state     |
      | draft     |
      | published |

  @EARS-29 @rule @edge @proof:api
  Scenario: A second press creates no second broadcast
    Given an event whose Kinescope broadcast is being created or is ready
    When an operator creates the broadcast again
    Then the existing record is returned and Kinescope is not called

  @EARS-29 @rule @failure @proof:api
  Scenario Outline: A broadcast is created only while the stream can be set
    Given <event>
    When an operator sends the command that creates a Kinescope broadcast
    Then it is refused with 409, nothing is written and Kinescope is not called

    Examples:
      | event                        |
      | an ended platform event      |
      | a hidden platform event      |
      | a cancelled platform event   |
      | a legacy event               |

  @EARS-29 @EARS-3 @rule @failure @proof:api
  Scenario: A typed Kinescope reference is refused
    Given a published event
    When a stream save names the provider "kinescope" together with a reference
    Then it is refused with 400 and the stream of the event does not change

  @EARS-30 @rule @failure @proof:api @proof:app-e2e
  Scenario: A refused creation can be repeated
    Given an event whose Kinescope broadcast was refused by Kinescope
    When an operator opens the stream card
    Then it shows the reason in Russian and «Повторить»
    And the stream set before is still in force
    When the operator repeats the creation
    Then it is sent again with the same creation id

  @EARS-30 @rule @edge @proof:api @proof:app-e2e
  Scenario Outline: A creation without an answer is looked up before it is repeated
    Given a creation that Kinescope did not answer
    When the system checks it and finds <found> in its live project
    Then <outcome>
    And the event has at most one Kinescope broadcast

    Examples:
      | found                                    | outcome                                                    |
      | no event with the creation id            | the creation is sent again with the same creation id       |
      | one event with the creation id           | that event becomes the broadcast and nothing is sent       |
      | two events with the creation id          | the earlier one becomes the broadcast, the other is deleted |

  @EARS-29 @EARS-30 @rule @edge @proof:api @proof:app-e2e
  Scenario: A late confirmation does not replace the stream chosen meanwhile
    Given a published event whose Kinescope broadcast is being created without an answer
    And an operator who has since saved "cdnvideo" as the stream
    When the system finds the created Kinescope event
    Then the broadcast is ready and the stream is still "cdnvideo"
    And the card offers to switch the stream to Kinescope

  @EARS-31 @rule @failure @proof:api
  Scenario Outline: The server and the key are refused to everyone who may not edit the stream
    Given an event with a ready Kinescope broadcast
    When <caller> asks for the server and the key
    Then the request is refused
    And the refusal does not say whether the event has a broadcast

    Examples:
      | caller                                                     |
      | a staff account without the right to edit the stream       |
      | a doctor registered for the event                          |
      | a guest                                                    |

  @EARS-31 @rule @happy @proof:api
  Scenario: The stream key is left nowhere
    Given an operator who has just been shown the stream key of an event
    When the database, the logs, the audit and every other read of the event are searched for the key
    Then it is found in none of them
    And one event.stream_key_shown audit row names the event and the operator

  @EARS-31 @rule @failure @proof:api @proof:app-e2e
  Scenario: The key is not shown when Kinescope does not answer
    Given an event with a ready Kinescope broadcast and a Kinescope that does not answer
    When an operator asks for the server and the key
    Then the card says that they cannot be read now and offers to try again
    And it shows no earlier value

  @EARS-32 @rule @happy @proof:api @proof:app-e2e
  Scenario: An operator goes back to the earlier provider during the broadcast
    Given a live event whose stream is a Kinescope broadcast
    When an operator saves the reference of another provider
    Then the card asks for a confirmation that names everyone in the room
    When the operator confirms
    Then the stream is the other provider and the Kinescope broadcast stays ready

  @EARS-32 @rule @edge @proof:app-e2e
  Scenario: A cancelled confirmation changes nothing
    Given an operator who is asked to confirm a stream change on a live event
    When the operator cancels
    Then no command is sent and the typed values stay in the form

  @EARS-32 @EARS-25 @rule @failure @proof:api @proof:app-e2e
  Scenario: A form opened before the broadcast does not change a live room
    Given an operator who opened the stream card while the event was published
    When the room is opened and the operator then saves the form
    Then the save is refused and the stream does not change

  @EARS-32 @rule @failure @proof:api
  Scenario: Kinescope cannot be chosen before its broadcast is ready
    Given a published event without a ready Kinescope broadcast
    When a stream save names the provider "kinescope"
    Then it is refused with 409 and the stream does not change

  @EARS-33 @rule @happy @proof:api
  Scenario Outline: The Kinescope event is finished with the event
    Given <event> with a ready Kinescope broadcast
    When <action>
    Then its current stream is ended and the Kinescope event is deleted
    And its key takes no signal any more
    And its recordings stay

    Examples:
      | event                                              | action                          |
      | a live event                                       | the director closes the room    |
      | a live event that plays another provider           | the director closes the room    |
      | a published event                                  | an operator cancels the event   |

  @EARS-33 @rule @failure @proof:api @proof:app-e2e
  Scenario: A silent Kinescope does not hold the close of the room
    Given a live event with a ready Kinescope broadcast and a Kinescope that does not answer
    When the director closes the room
    Then the event is ended at once
    And the system repeats the finish until Kinescope confirms it

  @EARS-33 @rule @edge @proof:api
  Scenario: A creation found after the event was cancelled does not become its stream
    Given a creation that Kinescope did not answer and an event that has been cancelled since
    When the system finds the created Kinescope event
    Then it ends the stream of that Kinescope event and deletes it
    And the stream of the cancelled event does not change

  @EARS-33 @rule @edge @proof:api
  Scenario Outline: Other changes leave the Kinescope event as it is
    Given a published event with a ready Kinescope broadcast
    When an operator <change>
    Then the broadcast keeps its server and its key

    Examples:
      | change                                      |
      | moves the start of the event                |
      | changes the title of the event              |
      | sets another provider as the stream         |

  @EARS-33 @EARS-22 @rule @edge @proof:api
  Scenario: A copied event has no broadcast
    Given an event with a ready Kinescope broadcast
    When an operator copies it
    Then the copy has no stream and no Kinescope broadcast

  @EARS-34 @rule @failure @proof:api @proof:app-e2e
  Scenario: Production creates no broadcast that anyone could watch
    Given a production environment whose DRM callback or token signing key is not configured
    When an operator creates a Kinescope broadcast
    Then the command is refused with 409 and Kinescope is not called

  @EARS-33 @rule @edge @proof:api
  Scenario: A creation never found after the close ends as failed
    Given a creation that Kinescope did not answer and an event that has ended since
    When the system finds no such Kinescope event for 24 hours
    Then the record ends as failed and the creation was never sent again

  @EARS-34 @rule @failure @proof:api
  Scenario: No broadcast is created when Kinescope does not confirm the viewer check
    Given a production environment whose DRM callback settings are complete
    When an operator creates a broadcast and Kinescope does not confirm the callback of the live project
    Then no Kinescope event is created
    And the card shows the reason and «Повторить»

  @EARS-34 @rule @edge @proof:api @proof:app-e2e
  Scenario: Kinescope is not offered where there is no live project
    Given an environment without a live project
    When an operator opens the stream card
    Then the provider list does not offer Kinescope
