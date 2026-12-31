# 014 — Event recordings and the archived-event page — scenarios
# Tags map every scenario to the flat EARS clauses in 014-requirements-en.md.
# This is a user-facing spec: doctor and guest journeys run through Playwright BDD
# against the real portal -> NestJS -> Postgres stack. API/DB-only assertions run
# in Vitest e2e. @core and @facets mark the delivery wave of each scenario.

@host:academy
Feature: A finished broadcast keeps its value as a recording, and the archive is browsable

  Rule: A guest discovers a past broadcast through the public archive

    @EARS-11 @core @happy
    Scenario: A guest follows the golden archive card to its matching past event page
      Given the golden recorded broadcast is publicly readable
      When the visitor opens "/webinars?tab=past"
      Then the public archive is selected without week or month controls
      # Amended 2026-10-02 (#2537) and 2026-12-29 (#2547): the zone, its label and the range of days follow the one rule, 004 EARS-12 read under 004 «Amendment — 2026-12-29».
      And the golden recorded card shows its title, Moscow date and time and recording status in its month group
      When the visitor activates the golden recorded card's recording link
      Then the visitor lands on the recorded event page showing its matching title

  Rule: Guests read complete public recording pages on the canonical event route

    Background:
      Given the public recording page is read without a visitor account

    @EARS-4 @core @happy @public-recording-page
    Scenario: A guest reads the whole archived page on the single event route
      Given the golden ended event has a published edited recording
      When the guest opens that public recording event page
      Then the complete public event projection and recording signal are server-rendered
      And the page has no participation action or archive-only mirror route

    @EARS-7 @core @happy @public-recording-page
    Scenario: The plaque states the readiness date the operator set
      Given a real golden ended event has an operator-set readiness day and no published recording
      When the guest opens that public recording event page
      Then the preparing plaque occupies the player position with that exact readiness day
      And no empty player, reminder action or invented readiness estimate is rendered

    @EARS-21 @facets @happy @public-recording-page
    Scenario: Archived speakers use the canonical relation
      Given a real golden ended event has at least two distinct canonical speakers
      When the guest opens that public recording event page
      Then the public event speakers match the independent canonical projection in relation order
      And the rendered speaker cards preserve that exact count, order and credentials

  Rule: Public upcoming facets retain eligible options and honest empty results

    Background:
      Given the real Academy upcoming facet fixtures are available

    @EARS-12 @facets @happy @public-event-facets @014-zero-option-selectable
    Scenario: A zero-yield option stays visible and selectable
      Given a facet option that yields no events under the current selection
      When the visitor opens that facet
      Then the option is listed with no count
      And it is selectable rather than disabled or hidden

    @EARS-13 @facets @happy @public-event-facets @014-facet-counts-self-excluding
    Scenario: Counts reflect the other facets, not the facet's own selection
      Given a project facet selection is active
      When the visitor reopens the project facet and clears the local option search
      Then the active project chip and every other eligible project option preserve the full project set
      And the expert and topic counts reflect the active project selection

    @EARS-13 @facets @failure @public-event-facets @014-empty-combination
    Scenario: An empty combination is a successful empty page
      Given a facet combination that matches no event
      When the listing is read
      Then the response is 200 with empty data and terminal pagination
      And no error is rendered

  Rule: Recording lifecycle, playback and remaining archive contracts

    Background:
      Given a finished event means EventLifecycleState is ended and nothing else
      And a hidden event keeps the feature 004 notice and appears in no 014 listing, tab or count
      And every recording mutation carries a canonical Idempotency-Key and every non-create mutation carries the target ETag
      And event_recordings rows are retained with restrictive foreign keys and no Delete route
      And the display rule is derived at read time from published non-retired recordings only
      And Stage A uses vendored canvases for portal composition and the approved Refine decisions plus design-system blocks for admin composition

    # ---------------------------------------------------------------- operator

    @EARS-1 @core @happy
    Scenario Outline: An operator attaches a recording of an explicit kind
      Given a finished event with no recording of kind <kind>
      When the operator attaches a <kind> recording with a playable source
      Then one retained event_recordings row exists with that kind, version 1 and status draft
      And the public event page still shows the «запись готовится» plaque
      And no URL column was written on the event row

      Examples:
        | kind   |
        | raw    |
        | edited |

    @EARS-1 @core @failure
    Scenario: A second recording of the same kind is refused, not silently accepted
      Given a finished event with a published raw recording
      When the operator attaches another raw recording
      Then the request fails with 409 RECORDING_KIND_OCCUPIED naming the existing row
      And no second raw row is created

    @EARS-1 @EARS-2 @core @happy
    Scenario: Retiring a recording frees its kind slot without losing history
      Given a finished event with a draft raw recording
      When the operator retires that recording
      And attaches a new raw recording
      Then the retired row is still addressable with deleted_at set
      And the new raw row is created in draft

    @EARS-2 @core @happy
    @recording-publication-audit
    Scenario: Publication is a separate act from attachment
      Given a finished event with a draft edited recording
      When the operator publishes it
      Then first_published_at is set once on that row
      And the event's own lifecycle state is unchanged
      When the operator unpublishes it and publishes it again
      Then first_published_at still holds its original value

    @EARS-2 @core @failure
    @recording-publication-audit
    Scenario Outline: A recording is publishable only while the event is ended
      Given an event in state <state>
      And a draft edited recording attached to it
      When the operator publishes that recording
      Then the request fails with 409 EVENT_NOT_FINISHED
      And the recording is still draft

      Examples:
        | state     |
        | draft     |
        | published |
        | live      |
        | hidden    |

    @EARS-2 @core @failure
    @recording-command-boundaries
    Scenario: The panel offers no Delete anywhere
      Given a finished event with a published edited recording
      When the operator inspects every action in the recordings panel
      Then no Delete control is present
      And no HTTP Delete route exists for a recording

    @EARS-23 @core @happy
    @recording-origin-invariants
    Scenario Outline: Each event is routed to exactly one lifecycle by its immutable origin
      Given an event created with origin <origin>
      Then its lifecycle states are drawn only from the main line <machine> and the terminal branch <branch>
      And no state of the other machine is ever reachable for it
      And every update path that tries to change origin is rejected

      Examples:
        | origin   | machine                               | branch    |
        | platform | draft, published, live, ended, hidden | cancelled |
        | legacy   | hidden, in_archive                    | none      |

    @EARS-24 @core @happy
    Scenario: An archival broadcast is created with «Это архивный эфир» checked and is born hidden
      Given the operator opens the ordinary create-event form and checks «Это архивный эфир»
      When they submit a title, a held-at instant, a duration, speakers and a recording
      Then a legacy event is created in state hidden
      And no room record, no stream config and no presence window exist for it
      And it appears on no public listing, tab or count
      And its direct link renders the feature 004 notice

    @EARS-25 @core @happy
    @recording-legacy-transitions
    Scenario: An archival broadcast with a published recording is archived
      Given a hidden legacy event carrying a published non-retired recording
      When the operator invokes «Архивировать» with If-Match and an Idempotency-Key
      Then the event state becomes in_archive
      And exactly one feature 010 audit row is appended

    @EARS-25 @core @failure
    @recording-legacy-transitions
    Scenario: An archival broadcast with nothing to play cannot be archived
      Given a hidden legacy event whose only recording is still draft
      When the operator invokes «Архивировать»
      Then the request fails with 409 EVENT_NOT_FINISHED
      And the event state is unchanged

    @EARS-25 @core @happy
    @recording-legacy-transitions
    Scenario: An archived broadcast is hidden again
      Given a legacy event in state in_archive
      When the operator invokes «Скрыть» with If-Match and an Idempotency-Key
      Then the event state becomes hidden
      And exactly one feature 010 audit row is appended
      And it appears in no listing, tab or count

    @EARS-26 @core @happy
    Scenario: An archived pre-platform broadcast is indistinguishable in the archive
      Given a legacy event in state in_archive with a published edited recording
      And an ended platform event with a published edited recording
      When a visitor reads the public archive
      Then both are listed in the «Прошедшие» tab and counted the same way
      And both render the same card, the same /webinars/[slug] page and the same login-gated player
      And neither carries an «архивный» or «старый» badge
      And no second route and no degraded composition exists for the legacy one

    @EARS-27 @core @failure
    @recording-command-boundaries
    Scenario Outline: A broadcast command on a legacy event is refused
      Given a legacy event in state <state>
      When the operator invokes <command>
      Then the request fails with 409 INVALID_TRANSITION
      And the event state is unchanged
      And no room record, presence window or stream config is created

      Examples:
        | state      | command         |
        | hidden     | PublishEvent    |
        | hidden     | OpenRoom        |
        | in_archive | CloseRoom       |
        | in_archive | HideEvent       |
        | hidden     | ConfigureStream |

    @EARS-27 @core @failure
    @recording-command-boundaries
    Scenario Outline: A legacy command on a platform event is refused
      Given a platform event in state <state>
      When the operator invokes <command>
      Then the request fails with 409 INVALID_TRANSITION
      And the event state is unchanged

      Examples:
        | state     | command                 |
        | published | ArchiveLegacyBroadcast  |
        | ended     | ArchiveLegacyBroadcast  |
        | hidden    | HideLegacyBroadcast     |

    @EARS-27 @core @happy
    @recording-origin-invariants
    Scenario: The lifecycle bar renders only the event's own machine
      Given a legacy event on the admin event detail
      When the operator reads the lifecycle bar
      Then «Выйти в эфир» is not offered
      And only «Архивировать» and «Скрыть» are offered, per EventAdminDetail.validTransitions

    @EARS-28 @core @happy
    Scenario: The broadcast terminal state reads «Скрыто» on every surface
      Given the broadcast lifecycle terminal state
      Then its contract value is hidden on the database enum, the Zod contract and the generated SDK
      And its admin and portal label is «Скрыто» and its command label is «Скрыть»
      And no row, contract field or label carries the value archived
      And no dual-read compatibility shim exists

    @EARS-28 @core @happy
    Scenario: The rename changes no behaviour of the hidden state
      Given an event in state hidden
      Then no platform surface lists it
      And only an admin can read it
      And its direct link renders the feature 004 notice
    # ---------------------------------------------------------------- display rule

    @EARS-3 @core @happy
    @recording-display-originals
    Scenario Outline: The display rule is derived from the published rows alone
      Given a finished event whose published recordings are <published>
      When any surface reads its recording state
      Then the derived state is <state>
      And the main player carries <primary>
      And the secondary slot carries <secondary>

      Examples:
        | published    | state     | primary | secondary |
        | edited + raw | montage   | edited  | raw       |
        | edited only  | montage   | edited  | nothing   |
        | raw only     | raw-only  | raw     | nothing   |
        | none         | preparing | nothing | nothing   |

    @EARS-3 @EARS-8 @core @happy
    Scenario: Publishing the edited cut later promotes it with no page edit
      Given a finished event with only a published raw recording
      And a doctor is signed in and viewing that event page
      When the operator publishes an edited recording for the same event
      And the doctor reloads the page
      Then the main player carries the edited recording
      And the raw capture is reachable through the «Смотреть оригинал трансляции» spoiler
      And no operator edited the page itself

    @EARS-8 @core @happy
    @recording-display-originals
    Scenario: The secondary affordance is absent when only one kind is published
      Given a finished event with only a published edited recording
      When a signed-in doctor opens the event page
      Then no secondary recording control is rendered

    # ---------------------------------------------------------------- public read + gate

    @EARS-4 @core @happy
    @recording-display-originals
    Scenario: A hidden event keeps its feature 004 render
      Given a hidden event with a published edited recording attached before it was hidden
      When any visitor opens its page
      Then the feature 004 notice renders with no CTA and no player
      And the event appears in no listing, tab or count

    @EARS-19 @facets @happy
    Scenario: Projects and topics join the page when the taxonomy lands
      Given a finished event linked to a published project and two published topics in feature 012
      When any visitor opens its post-live page
      Then the project and topic blocks render from those 012 records
      And each project link resolves to its project page


    @EARS-5 @core @failure
    Scenario: No playable source reaches an unauthenticated caller
      Given a finished event with a published edited recording
      When the public event endpoint is read with no session
      Then the response body carries the recording state, kind and poster
      And the response body contains no playable source reference anywhere
      And the playback endpoint read with no session fails with 401 AUTHENTICATION_REQUIRED

    @EARS-5 @core @happy
    Scenario: The guest gate is an honest invitation, not a paywall
      Given a finished event with a published edited recording
      When a visitor with no account reaches the player position
      Then a dimmed poster and a boxed invitation are rendered
      And the invitation states that viewing requires a free account
      And it offers a real labelled sign-in action

    @EARS-5 @core @happy
    Scenario: Any account may watch any published recording
      Given a finished event with a published edited recording
      And a signed-in doctor who never registered for that event
      When the doctor opens the event page
      Then the playback endpoint returns the edited source
      And no registration, role or attendance check was applied

    # ---------------------------------------------------------------- return to origin

    @EARS-6 @core @happy
    Scenario: Signing in from the gate returns the visitor to the same recording
      Given a visitor with no account on the page of a finished event with a published recording
      When the visitor follows the sign-in invitation and completes registration and verification
      Then the first authenticated navigation lands back on that same event page
      And the player renders

    @EARS-6 @core @failure
    Scenario Outline: A hostile return target is dropped rather than followed
      Given a login flow entered with the return target <target>
      When the visitor authenticates
      Then the visitor lands on the surface's default landing
      And no redirect to <target> is issued

      Examples:
        | target                      |
        | https://example.invalid/    |
        | //example.invalid/          |
        | \\example.invalid\          |

    # ---------------------------------------------------------------- preparing plaque

    @EARS-7 @core @happy
    Scenario: The plaque clears and returns by itself
      Given a finished event showing the plaque
      When the operator publishes a raw recording
      Then the plaque is gone and the player renders for a signed-in doctor
      When the operator retires that recording
      Then the plaque renders again with its readiness date
      And the operator edited no page in either direction

    @EARS-7 @core @failure
    Scenario Outline: A player that cannot load fails honestly in the browser
      Given a finished event with a published edited recording
      And the embedded player <failure> in the browser
      When a signed-in doctor opens the event page
      Then the player is replaced by an explicit Russian unavailability message with a retry action
      And no silently dead or forever-spinning player is rendered
      And the API returned no error status for it

      Examples:
        | failure                |
        | raises a load error    |
        | never finishes loading |

    # ---------------------------------------------------------------- my events

    @EARS-9 @core @happy
    Scenario: «Мои события» renders exactly the two canvas tabs
      Given a doctor with registrations for both upcoming and past events
      When the doctor opens «Мои события»
      Then exactly two tabs are rendered, «Предстоящие» and «Записи»
      And «Предстоящие» is selected by default
      And no «Сертификаты» tab, placeholder or disabled stub is present

    @EARS-9 @core @happy
    Scenario: Each tab shows the full history in its canvas order
      Given a doctor with registrations spanning more than a year
      When the doctor opens either tab of «Мои события»
      Then every registration on that side of today is listed
      And «Предстоящие» is ordered nearest first, the most imminent эфир on top
      And «Записи» is ordered newest first, the most recently attended эфир on top
      And the list is rendered by the shared event list unit

    @EARS-9 @core @happy
    Scenario: A past registered event with no recording is still listed
      Given a doctor registered for an ended event that has no published recording
      When the doctor opens the «Записи» tab
      Then that event is listed with the preparing badge
      And its link opens the event page showing the plaque

    @EARS-9 @core @happy @rule @proof:api
    Scenario: An archived old broadcast is listed among the finished ones
      Given a doctor registered for ended events and for a legacy event in the archive
      When the doctor opens the «Записи» tab
      Then the archived event is listed in its newest-first place with its recording state
      And the tab count includes it

    @EARS-9 @core @failure
    Scenario: A hidden registered event appears in neither tab
      Given a doctor registered for an event that was later hidden
      When the doctor opens either tab of «Мои события»
      Then that event is not listed

    @EARS-9 @core @failure @rule @proof:api
    Scenario: A retired registration appears in neither tab
      Given a doctor whose registrations for an upcoming and for a past event were retired
      When the doctor opens either tab of «Мои события»
      Then neither event is listed
      And neither tab count includes them

    @EARS-9 @core @failure @rule @proof:api
    Scenario: A retired event appears in neither tab
      Given a doctor registered for an event that was later retired
      When the doctor opens either tab of «Мои события»
      Then that event is not listed
      And neither tab count includes it

    # ---------------------------------------------------------------- shared unit

    @EARS-10 @core @happy
    Scenario: The list unit is controlled and fetch-free
      Given the shared event card, list and pagination unit
      When it is rendered with injected items, tab, counts and cursor
      Then it issues no data request of its own
      And it reports tab and page changes through its callbacks

    @EARS-10 @core @failure
    Scenario: A surface-local list implementation is refused
      Given the /webinars listing, the project page, the expert page and «Мои события»
      When their card, list and pagination code is inspected
      Then all four render the same shared unit
      And no surface carries its own card, list or pager implementation

    # ---------------------------------------------------------------- webinars tabs

    @EARS-11 @core @happy
    Scenario: /webinars gains a past tab with counts
      Given a mix of draft, upcoming, ended and hidden events
      When any visitor opens /webinars
      Then «Предстоящие · N» and «Прошедшие · N» tabs render with correct counts
      And the past tab lists ended events newest first with their recording-state badge
      And draft and hidden events appear in neither tab and in neither count
      And the listing is reachable with no account

    @EARS-11 @core @happy
    Scenario: Upcoming discovery is refined, not redesigned
      Given the existing /webinars listing behaviour before 014
      When the past tab ships
      Then the «Неделя | Месяц» views render exactly as before
      And the upcoming listing composition is unchanged

    @EARS-11 @core @happy
    Scenario: The listing selection is linkable and survives navigation
      Given a visitor on /webinars who selects the past tab, a facet value and page two
      Then the selected tab, the facet value and the page cursor are all in the URL query
      And the «Неделя | Месяц» view uses the same URL mechanism rather than its own
      When the page is reloaded and the browser back and forward buttons are used
      Then the same narrowed view is restored each time
      And the URL can be shared with a colleague to reproduce that exact view

    # ---------------------------------------------------------------- facets

    @EARS-12 @facets @happy
    Scenario: The three facets render as the canvas draws them
      Given the event listing with the facet unit
      When a visitor opens the Проект facet
      Then a searchable dropdown lists options with per-option counts
      And selecting one adds an active-filter badge with its own clear control
      And a «Сбросить всё» control clears every facet

    @EARS-13 @facets @happy
    Scenario: Facets compose with AND
      Given events tagged with several projects, experts and topics
      When the visitor selects one project, one expert and one topic
      Then only events matching all three are listed
      And the page is served by one bounded paginated query plus one facet-option query

    @EARS-13 @facets @failure
    Scenario Outline: An ineligible facet id is indistinguishable from an unknown one
      Given a taxonomy record that is <state>
      When the listing is filtered by its id
      Then the response is 404 RESOURCE_NOT_FOUND
      And the response reveals nothing about that record

      Examples:
        | state       |
        | draft       |
        | retired     |
        | nonexistent |

    @EARS-14 @facets @happy
    Scenario: The filter capability lands inside the shared unit
      Given the facet capability has shipped
      When the events listings of both sites are inspected
      Then each takes its filtering from the list module of feature 050
      And no forked copy of the module and no second filtering contract exists

    # ---------------------------------------------------------------- mobile, a11y, gates

    @EARS-15 @core @happy
    Scenario Outline: Every 014 surface works at both breakpoints
      Given the surface <surface>
      When it is rendered at the mobile and the desktop breakpoint in both themes
      Then it matches the canvas composition for that breakpoint
      And it passes the playwright-axe gate
      And its controls are keyboard reachable and labelled

      Examples:
        | surface                     |
        | archived event page         |
        | guest gate                  |
        | «запись готовится» plaque   |
        | secondary recording spoiler |
        | /webinars tabs and pager    |
        | facet unit                  |
        | «Мои события» tabs          |

    @EARS-16 @core @happy
    Scenario: Canvas defaults are treated as decisions
      Given the vendored canvases webinar-archive, events-filter and my-events
      When a 014 portal surface is designed
      Then secondaryUi is spoiler
      And «Мои события» has two tabs
      And the /webinars past control is tabs mirroring the project and expert pages
      And none of these is re-opened as a question to the owner

    @EARS-16 @core @happy
    Scenario: Stage B precedes merge for every user-facing surface
      Given a 014 surface built from its surface-specific approved source
      When it is ready for merge
      Then the owner has confirmed the rendered result on the live stand
      And that verdict is recorded before the merge

    # ---------------------------------------------------------------- protocol floor

    @EARS-17 @core @failure
    Scenario Outline: The mutation protocol floor holds on every recording endpoint
      Given a recording mutation request that <defect>
      When it is submitted
      Then it fails with <status> <code>
      And no domain mutation is committed

      Examples:
        | defect                                | status | code                      |
        | omits the Idempotency-Key             | 428    | IDEMPOTENCY_KEY_REQUIRED  |
        | carries a malformed Idempotency-Key   | 400    | IDEMPOTENCY_KEY_INVALID   |
        | omits If-Match on a non-create method | 428    | PRECONDITION_REQUIRED     |
        | carries a stale If-Match              | 412    | PRECONDITION_FAILED       |
        | carries no admin session              | 401    | ADMIN_SESSION_REQUIRED    |
        | carries a session without the role    | 403    | PLATFORM_ADMIN_REQUIRED   |

    @EARS-17 @core @happy
    @recording-publication-audit
    Scenario: Every committed recording mutation is audited
      Given the generic audit capture of feature 010
      When a recording is attached, published, unpublished, retired or restored
      Then one attributed audit row is appended per committed mutation
      And no 014-specific audit table was introduced

    @EARS-20 @core @happy
    Scenario: Poster and program file are reversible while duration is derived
      Given an operator is attaching a recording
      When the operator uploads a poster file and selects the video source
      Then no storage reference or duration-seconds input is present
      And the normalized poster may later be replaced or removed
      And the existing Event program PDF may be uploaded replaced and explicitly removed
      And each replace or remove enqueues retained cleanup
      And duration is read from validated video metadata

    @EARS-22 @core @happy
    Scenario: Recording filters share the instant list contract
      When the operator types search and changes a filter
      Then results update without Enter or Apply
      And active filters are chips with one Reset all
      And the list is paginated
      And an action with no possible effect is absent or disabled

    @EARS-29 @core @happy
    Scenario: The backfill attaches and publishes recordings for platform-born events
      Given two ended platform events each with a real live_at and no recording
      And a manifest with one row per event naming provider and embed reference
      When the platform_admin runs the recording backfill
      Then each event has one published edited recording attached through the ordinary commands
      And each recording duration was derived from provider metadata
      And live_at starts_at and the event lifecycle state are unchanged on both events
      And one feature 010 audit row exists per committed mutation
      And the report lists both rows as attached and published

    @EARS-29 @core @happy
    @recording-origin-invariants
    Scenario: Re-running the same manifest changes nothing
      Given the recording backfill has already run over a manifest
      When the platform_admin runs the very same manifest again
      Then every row is reported skipped
      And no second recording row exists for any event and kind
      And no audit row was appended

    @EARS-29 @core @unhappy
    @recording-backfill-originals
    Scenario: A published event that never went live is refused
      Given a platform event in published whose start date has passed and which never went live
      And a manifest row targeting that event
      When the platform_admin runs the recording backfill
      Then that row is refused with 409 EVENT_NOT_FINISHED
      And the event state is still published
      And the run continues and reports the remaining rows

    @EARS-29 @core @unhappy
    @recording-backfill-originals
    Scenario: A legacy event is not a backfill target
      Given a legacy event in hidden
      And a manifest row targeting that event
      When the platform_admin runs the recording backfill
      Then that row is refused with 409 INVALID_TRANSITION
      And no recording was attached to the legacy event

    @EARS-29 @core @happy
    @recording-backfill-originals
    Scenario: The dry-run reports without mutating
      Given a manifest mixing an eligible ended event an already backfilled event and a published event
      When the platform_admin runs the recording backfill in dry-run mode
      Then the report reads would-attach skipped and refused respectively
      And no recording row audit row or event field changed

  Rule: A publicly readable preparing recording makes no invented promise

    @EARS-7 @core @happy @public-event-lifecycle @editor-write
    Scenario: The plaque is honest without a date too
      Given a finished event with no published recording and no readiness date
      When any visitor opens the event page
      Then the plaque renders an honest line with no fabricated timeframe

  Rule: Owned public event originals remain complete and private

    @EARS-19 @facets @happy @public-event-originals @editor-write
    Scenario: Before the taxonomy wave the page is complete without those blocks
      Given a finished event with no feature 012 taxonomy links
      When any visitor opens its post-live page
      Then the page renders complete against the feature 004 projection
      And the project and topic blocks are absent rather than empty, stubbed or promised as coming soon

  Rule: An anonymous archive entry leads to the complete recording page

    @archive-feed-readthrough @EARS-11 @EARS-15 @core @happy
    Scenario: Browsing the archive and the gate are one continuous path
      Given a visitor with no account on the «Прошедшие» tab
      When the visitor opens an entry
      Then the post-live page renders fully readable
      And the sign-in invitation is the next step in the player position

  # --- Amendment 2026-11-09 (#3014): recording chapters entered by the operator ---

  Rule: Each recording carries its own operator-entered chapters

    @EARS-30 @EARS-31 @core @happy
    Scenario: The operator enters chapters per recording kind and the page shows the main player's list
      Given a finished event with a published raw recording and a draft edited recording
      When a platform_admin saves the chapters «00:00 Показания» and «07:40 Протокол» on the raw recording
      And saves the chapters «00:00 Показания» and «25:10 Протокол» on the edited recording
      Then the public event read carries the raw recording's chapters
      When the platform_admin publishes the edited recording
      Then the public event read carries the edited recording's chapters with no page edit

    @EARS-30 @core @failure
    Scenario Outline: An invalid chapter list is refused with no mutation
      Given a published recording of 5520 seconds
      When a platform_admin saves chapters where <defect>
      Then the response is 422 RECORDING_CHAPTERS_INVALID
      And the recording row and its version are unchanged

      Examples:
        | defect                                  |
        | two chapters share the offset 00:00     |
        | an offset is 01:32:00 or later          |
        | a title is blank                        |
        | the list holds 51 chapters              |

    @EARS-31 @core @failure
    Scenario: A stale chapter save is refused
      Given two operators have the same recording open
      When the first saves its chapters and the second saves with the old version
      Then the second save is refused with 412 PRECONDITION_FAILED
      And the first operator's chapters stand

    @EARS-30 @core @happy
    Scenario: A guest reads the chapters but no source
      Given a published recording with chapters
      When a visitor with no account reads the event
      Then the public read carries the chapters
      And no playable source reference is in the response

  # --- Amendment 2026-12-30 (#4988): recordings are uploaded, kept and measured ---
  # The journey of the doctor storefront is bound by a runner config of that host;
  # the Feature-level tag selects the Academy.

  Rule: An editor uploads a recording in the admin

    @EARS-32 @EARS-33 @EARS-34 @journey @happy @recording-upload-journey
    Scenario: An editor uploads a recording and publishes it when it is ready
      Given a platform_admin operator on the «Записи» tab of an ended event with no recording
      When the operator picks a video file for the edited recording
      Then the row shows the share of the file that has been sent
      And the recording is a draft that cannot be published yet
      When Kinescope reports the video ready
      Then the row shows the length of the recording
      When the operator publishes the recording
      Then the event page offers the edited recording

    @EARS-32 @rule @failure
    Scenario Outline: An upload is refused before anything is stored
      Given <situation>
      When a platform_admin starts an upload for that recording
      Then the start is refused with <answer>
      And no address of storage has been given out

      Examples:
        | situation                                         | answer                 |
        | a retired recording                               | 409 INVALID_TRANSITION |
        | a file one byte larger than the upload ceiling    | a field error          |
        | a file that is not a video                        | a field error          |

    @EARS-33 @rule @happy
    Scenario: The earlier file plays until the new one is ready
      Given a published recording on Kinescope
      When a platform_admin uploads another file for it
      Then viewers get the earlier video while the new one is processed
      When Kinescope reports the new video ready
      Then viewers get the new video and the recording is still published

    @EARS-33 @rule @unhappy
    Scenario Outline: A late upload does not replace what the editor chose meanwhile
      Given an upload for a recording
      And a platform_admin has saved a link to another provider while <moment>
      When Kinescope reports the uploaded video ready
      Then the recording still plays the link

      Examples:
        | moment                                |
        | the file was still being sent         |
        | Kinescope was processing the video    |

    @EARS-33 @rule @unhappy
    Scenario: A recording retired during its upload stays retired
      Given an upload for a draft recording that was retired after the upload began
      When Kinescope reports the uploaded video ready
      Then the recording has that video as its source and is still retired

    @EARS-33 @rule @unhappy
    Scenario: A finished upload that the earlier version left without a source is applied
      Given a finished upload whose recording got no source because the earlier version closed it
      When the sweep of the new version runs
      Then the recording has the uploaded video as its source

    @EARS-34 @rule @failure
    Scenario: A recording without a source is not published
      Given a draft recording whose file is still being processed
      When a platform_admin asks to publish it
      Then the request is refused with 409 RECORDING_SOURCE_NOT_READY
      And the row says what the recording waits for

    @EARS-34 @rule @happy
    Scenario: Nothing deletes the files of a recording
      Given a recording whose file has been replaced once
      When a platform_admin retires and restores it
      Then both files are still in our storage
      And the recording has its source

    @EARS-35 @rule @unhappy
    Scenario: A part that fails is sent again
      Given a file that is being sent in parts
      When storage refuses one part twice and then takes it
      Then the upload goes on and is completed

    @EARS-36 @rule @happy
    Scenario: An archived event is created with a file instead of a link
      Given a platform_admin fills in the form of an archived event and leaves «Загрузить файл» chosen
      When the operator saves the form
      Then the event is hidden and its «Записи» tab is open with the file field of the recording
      And «Архивировать» is refused until that recording is published

  Rule: The recording of a broadcast waits as a draft

    @EARS-37 @EARS-38 @rule @happy
    Scenario: The recording of a broadcast is attached as a draft of the original
      Given a Kinescope broadcast with a rehearsal the day before and one recording made while the room was open
      When the room is closed and Kinescope reports that recording ready
      Then the event has a draft raw recording with that video and its length
      And nothing is published

    @EARS-37 @rule @unhappy
    Scenario: The Kinescope event is deleted even when no recording appears
      Given a closed room and a Kinescope event that lists no recording
      When 30 minutes have passed since the close
      Then the Kinescope event is deleted
      And the system goes on looking for the recording in its video project

    @EARS-37 @rule @unhappy
    Scenario: A failed read of the recordings does not hold the close
      Given Kinescope does not answer
      When a director closes the room
      Then the event is ended at once
      And the recordings are read when Kinescope answers again

    @EARS-38 @rule @unhappy
    Scenario Outline: What is attached when there is not exactly one recording of the broadcast
      Given a closed broadcast with <recordings>
      When the list of its recordings is complete
      Then <result>

      Examples:
        | recordings                                              | result                                                         |
        | two pieces of 20 and 95 minutes after a loss of signal  | the piece of 95 minutes is attached and both are listed        |
        | a rehearsal only                                        | nothing is attached and the row says why                       |
        | an active raw recording attached by hand before         | that recording is unchanged and the row says one was found     |

    @EARS-38 @rule @unhappy
    Scenario: A retired recording of a broadcast does not come back
      Given the raw recording of a broadcast was attached and then retired
      When the sweep runs again
      Then the event has no active raw recording

    @EARS-39 @journey @happy @broadcast-recording-choice-journey
    Scenario: An editor picks another recording of the broadcast
      Given a platform_admin operator on the «Записи» tab of an event whose broadcast left two pieces and a rehearsal
      Then «Записи трансляции» marks two of them «Эфир» and one «Репетиция»
      When the operator chooses the other piece and confirms it
      Then the raw recording is that piece
      When the operator chooses the rehearsal
      Then the confirmation says that it is a rehearsal

    @EARS-40 @rule @happy
    Scenario: The best file of a broadcast is copied to our storage
      Given a ready recording of a broadcast that Kinescope lists in 720p, 480p and 360p
      When the copy has finished
      Then the 720p file is in our private storage with the size Kinescope gave
      And the row says «Копия в нашем хранилище» with 720p

    @EARS-40 @rule @unhappy
    Scenario: An interrupted copy goes on from the last part
      Given a copy that stopped after 40 of 100 parts
      When the system takes it up again
      Then it asks Kinescope for a new address and fetches from part 41
      But if the file at Kinescope has changed, it starts from part 1

    @EARS-37 @EARS-38 @rule @unhappy
    Scenario: The last piece of a broadcast is listed late
      Given a broadcast whose piece of 20 minutes is listed at the close and whose piece of 95 minutes is not
      When the Kinescope event has been deleted and the piece of 95 minutes is found after it
      Then both pieces are listed and copied
      And the attached draft plays the piece of 95 minutes once it is ready

    @EARS-38 @rule @unhappy
    Scenario Outline: A draft that the editor has touched keeps its source
      Given the piece of 20 minutes was attached as a draft and the editor has <act>
      When a piece of 95 minutes is found later
      Then the source of the recording does not change
      And the row says that a longer recording was found

      Examples:
        | act                       |
        | published it              |
        | started an upload for it  |

    @EARS-37 @EARS-38 @rule @happy
    Scenario: A broadcast finished before this was released gets its recording once
      Given a Kinescope broadcast that was finished before the list of recordings existed
      When the system runs for the first time with the list
      Then the recording of that broadcast is attached as a draft of the original

  Rule: Only signed-in users play a recording

    @EARS-41 @journey @happy @academy-recording-playback-journey
    Scenario: A visitor of the Academy signs in and plays an uploaded recording
      Given an Academy event with a published recording on Kinescope
      When a guest opens its page
      Then the page shows the invitation to sign in and holds neither the video id nor a token
      When the guest signs in from there
      Then the same page plays the recording

    @EARS-41 @journey @happy @doctor-recording-playback-journey
    Scenario: A doctor of the doctor storefront signs in and plays an uploaded recording
      Given a doctor storefront event with a published recording on Kinescope
      When a guest opens its page
      Then the page shows the invitation to sign in and holds neither the video id nor a token
      When the guest signs in from there
      Then the same page plays the recording

    @EARS-41 @rule @unhappy
    Scenario: The original opened later gets a fresh token
      Given a doctor whose playback token has run out on an open page
      When the doctor opens «Смотреть оригинал трансляции»
      Then the page reads the playback again before it creates the player

    @EARS-42 @rule @happy
    Scenario: The videos of recordings lie in a folder of their own
      Given an uploaded recording and a recording that Kinescope made of a broadcast
      When the layout of the Kinescope project is brought up to date
      Then the uploaded video lies in «Записи мероприятий» under a readable title
      And the video that Kinescope made is neither moved nor renamed

  Rule: Staff see what share of a recording each person watched

    @EARS-43 @EARS-45 @EARS-46 @journey @happy @recording-views-journey
    Scenario: A viewing on the site appears in the admin with its share
      Given a published recording of 100 minutes
      And a doctor who has played its first 10 minutes and its last 10 minutes
      When a platform_admin opens «Просмотры» of that event
      Then the line of that doctor shows 20 % and 20 minutes
      When the operator searches by the name of the doctor and filters by a share under 25 %
      Then the line is still there

    @EARS-43 @rule @unhappy
    Scenario: A jump is not a viewing
      Given a doctor who plays 1 minute, jumps to the middle and plays 1 minute more
      When the page has reported it
      Then 2 minutes are counted

    @EARS-44 @rule @unhappy
    Scenario: A forged report does not make a full viewing
      Given a signed-in user who has never played a recording of 100 minutes
      When a report claims all of it at once
      Then 30 seconds are counted

    @EARS-44 @rule @unhappy
    Scenario: An outage at the start of a viewing loses nothing
      Given a doctor who has played 5 minutes while the platform did not answer
      When the platform answers again and the doctor keeps watching
      Then the 5 minutes are counted while the page stays open, also after the recording has ended

    @EARS-44 @rule @happy
    Scenario Outline: Each second counts once
      Given a doctor who has played the first 10 minutes of a recording
      When the doctor <act>
      Then <minutes> minutes are counted

      Examples:
        | act                                                       | minutes |
        | plays the same 10 minutes again                           | 10      |
        | plays the same 10 minutes in a second tab at the same time | 10     |
        | plays the next 10 minutes at double speed                 | 20      |

    @EARS-44 @EARS-45 @rule @unhappy
    Scenario: A replaced file starts a share of its own
      Given a doctor who has watched 80 % of a recording
      When a platform_admin replaces its file
      Then a report from the page that still plays the earlier file is refused with 409 RECORDING_SOURCE_CHANGED
      And the 80 % is listed under the earlier files only, whatever the length of the new file

    @EARS-45 @rule @unhappy
    Scenario Outline: What cannot be measured is not shown as zero
      Given a published recording <recording>
      When a platform_admin opens «Просмотры»
      Then the list says <text>
      And no line reads 0 %

      Examples:
        | recording                          | text                                                |
        | played by cdnvideo                 | «Плеер этого провайдера не сообщает о просмотре»    |
        | that was watched, of unknown length | «нет данных» beside the counted minutes            |

    @EARS-46 @EARS-47 @rule @failure
    Scenario Outline: The watched share is for the administrators only
      Given a recording that doctors have watched
      When <caller> asks for its viewers
      Then the request is refused and no share is in the answer

      Examples:
        | caller                 |
        | a broadcast_director   |
        | a doctor               |
        | a guest                |

    @EARS-47 @rule @unhappy
    Scenario: A deactivated account has no name in the list
      Given a doctor who watched a recording and whose account was deactivated
      When a platform_admin opens «Просмотры»
      Then the line is there without a name and an e-mail

    @EARS-47 @rule @unhappy
    Scenario: The viewings of an erased account are deleted
      Given a doctor who watched a recording
      When the account of that doctor is erased
      Then no line of that doctor is left in «Просмотры»
