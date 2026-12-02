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
      # Amended 2026-10-02 (#2537): online and hybrid events render in the viewer's timezone with an explicit zone label; offline events keep МСК. Read under 004 «Amendment — 2026-10-02».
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

    @EARS-9 @core @failure
    Scenario: A hidden registered event appears in neither tab
      Given a doctor registered for an event that was later hidden
      When the doctor opens either tab of «Мои события»
      Then that event is not listed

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
      When the project page, the expert page and «Мои события» are inspected
      Then each gains the same filtering by consuming the shared unit
      And no forked copy of the unit and no second filtering contract exists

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
