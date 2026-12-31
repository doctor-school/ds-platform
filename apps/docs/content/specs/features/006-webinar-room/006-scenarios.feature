# 006 — Webinar room scenarios
# Gherkin for the room vertical of the Webinars epic wave 1 (server-side-gated room = embed
# player from an explicit provider enum + live chat over Centrifugo + server-authoritative
# heartbeat presence capture + the room-header theme toggle and JIT display-name avatar).
# Happy paths + failure branches. Translated to Playwright via
# playwright-bdd — this is a user-facing spec, so the browser run is a required deliverable
# (owned + tracked by the 006 portal-integration + E2E child Issue, open-ears-issues step 3a),
# not a bare footnote.
# Tags map scenarios to EARS handlers in 006-requirements-en.md; each EARS realizes a US-N in 006-product.md.

@host:academy
Feature: Webinar room — a registered doctor watches live, chats in real time, and is silently counted present

  Background:
    Given the portal serves the webinar surfaces on its configured origin
    And the auth foundation (feature 003) is available for login and signup
    And the event page and join path (feature 004) are available
    And the registration record and EventRoster (feature 005) are available
    And the event read model is seeded with events in each lifecycle state, with stream config
    And Centrifugo is available for the room chat channel
    And the heartbeat cadence N is a server-side config defaulting to 60 seconds
    # Amended 2026-10-02 (#2537) and 2026-12-29 (#2547): the zone, its label and the range of days follow the one rule, 004 EARS-12 read under 004 «Amendment — 2026-12-29».
    And all absolute times are presented in Europe/Moscow labeled МСК

  # --- Room admission & composition (US-1, US-5) ---

  @EARS-1 @EARS-2 @happy
  Scenario: A registered doctor enters a live room and sees the player and chat
    Given a registered doctor on a live event
    When the doctor enters the room
    Then the server issues a RoomAccess grant
    And the room renders the embed player and the live chat to the canvas composition
    And the player is instantiated from the event stream config provider enum, not by URL-sniffing

  @EARS-2 @failure
  Scenario Outline: The player is instantiated from the explicit provider enum
    Given a live event whose stream config provider is "<provider>"
    When a gated doctor opens the room
    Then the embed player for "<provider>" is instantiated from the enum value
    And the provider is never inferred from the stream URL string

    Examples:
      | provider |
      | rutube   |
      | youtube  |
      | vk       |
      | cdnvideo |

  @EARS-2 @edge
  Scenario: An unknown or absent provider yields a truthful stream-unavailable state
    Given a live event whose stream config provider is unknown or absent
    When a gated doctor opens the room
    Then the room shows a truthful "stream unavailable" state
    And no guessed embed is rendered

  # --- In-room player failure states: watchdog + truthful status + in-room retry (US-1) ---

  @EARS-18 @failure
  Scenario: A confirmed failure covers the frame with a truthful status, not a black frame
    Given a gated doctor in a live room on a "youtube" stream whose player handshake was established
    When the stream then stalls with no playing signal within the watchdog threshold
    Then the player region shows a covering, truthful "stream not loading" status overlay
    And the doctor never faces a silent black frame

  @EARS-18 @failure
  Scenario Outline: A YouTube error is a confirmed failure that distinguishes embedding-disabled from unavailable
    Given a gated doctor in a live room on a "youtube" stream
    When the player reports error code "<code>"
    Then the covering status overlay shows "<status>"

    Examples:
      | code    | status                                       |
      | 101     | embedding disabled by the broadcaster        |
      | 150     | embedding disabled by the broadcaster        |
      | 100     | the video is unavailable                     |

  @EARS-18 @edge
  Scenario: A structurally silent cdnvideo stream is never graded and the room shows nothing of its own
    Given a gated doctor in a live room on a "cdnvideo" stream that emits no parent-observable signal
    When the watchdog threshold elapses with no playing signal
    Then the player region shows no advisory banner and no covering status overlay
    And the player region shows no room-owned control over the embed
    And the embed stays visible and uncovered
    And the room does not auto-retry or re-create the embed

  @EARS-18 @happy
  Scenario: A vk embed is parent-observable through its js_api handshake
    Given a gated doctor in a live room on a "vk" stream whose embed src is built with the js_api parameter enabled
    When the vk player sends its handshake message
    And the vk player reports a playing state
    Then the watchdog is cleared and no failure status is shown

  @EARS-18 @edge
  Scenario: A vk embed whose handshake never arrives is treated as suspected, not a false confirmed failure
    Given a gated doctor in a live room on a "vk" stream whose player never sends its handshake
    When no playing signal is observed within the watchdog threshold
    Then the player region shows a NON-covering advisory banner beside the still-visible embed
    And the room does not auto-retry or re-create the embed

  @EARS-18 @edge
  Scenario: A YouTube embed whose handshake never arrives is treated as suspected, not a false confirmed failure
    Given a gated doctor in a live room on a "youtube" stream whose player API never handshakes
    When no playing signal is observed within the watchdog threshold
    Then the player region shows a NON-covering advisory banner beside the still-visible embed
    And the room does not auto-retry or re-create the embed

  @EARS-18 @happy
  Scenario: On a confirmed failure the room retries in-room and offers a restart, never a page reload or off-platform link
    Given a gated doctor in a live room whose embed reached a confirmed failure state
    When the room reaches the confirmed failure state
    Then the room auto-retries the embed a bounded number of times
    And if it still fails the room offers a «Перезапустить плеер» affordance
    And activating it re-creates the embed without reloading the whole page
    And the room never offers a link to watch off the platform

  @EARS-18 @happy
  Scenario: Recovery clears the truthful status
    Given a gated doctor in a live room showing the "stream not loading" status
    When a playing signal is observed after the failure state
    Then the status (covering overlay or advisory banner) clears
    And the playing stream is presented

  @EARS-18 @EARS-4 @happy
  Scenario: A player failure does not interrupt presence capture
    Given a gated doctor in a live room posting heartbeats with the tab visible
    When the embed enters and stays in the failure state
    Then the heartbeat loop keeps posting every N seconds
    And the doctor remains counted present in the room

  # --- Live chat (US-2) ---

  @EARS-3 @happy
  Scenario: A posted chat message reaches other participants in real time
    Given two registered doctors in the same live room
    When one doctor posts a chat message
    Then the message fans out to the other doctor in real time
    And the other doctor sees it without reloading the page

  @EARS-3 @EARS-8 @failure
  Scenario: A client cannot publish to the room channel without the gated command
    Given a client holding only a subscribe-scoped chat token
    When the client attempts to publish directly to the room channel
    Then the direct publish is rejected
    And a message is posted only through the server-gated command

  # --- Heartbeat presence capture (US-3) ---

  @EARS-4 @happy
  Scenario: Presence is captured immediately on entry or visible resume, then every N seconds while visible
    Given a registered doctor watching in a live room with the room tab visible and active
    When the doctor stays in the room
    Then the client posts an immediate authenticated heartbeat and then one every N seconds
    And each accepted beat appends one durable row (doctor, event, instant) to the presence table
    And the doctor never clicks anything to prove presence

  @EARS-4 @edge
  Scenario: A backgrounded tab pauses the heartbeat and resumes when visible again
    Given a registered doctor in a live room posting heartbeats
    When the room tab is backgrounded so document.hidden becomes true
    Then the client stops posting heartbeats
    And the backgrounded tab's minutes do not count toward the sponsor report
    When the room tab becomes visible again
    Then the client posts an immediate authenticated heartbeat and resumes the N-second grid

  @EARS-4 @edge
  Scenario: A still-visible foreground tab keeps beating when the person physically walks away
    Given a registered doctor in a live room whose tab remains visible and active
    When the person physically walks away without backgrounding or closing the tab
    Then the client keeps posting authenticated heartbeats every N seconds
    And the platform does not claim to distinguish physical absence without an interactive confirmation signal

  # --- Presence minutes and the sponsor export (US-3, US-4) ---

  @EARS-5 @happy
  Scenario: Concurrent tabs do not inflate a doctor's presence minutes
    Given a doctor with two tabs open in the same live room
    When both tabs post heartbeats over the same minute
    Then the doctor's presence minutes count that minute only once
    And the parallel beats coalesce into one presence timeline

  @EARS-5 @happy
  Scenario: The captured data yields per-doctor minutes sufficient for the manual sponsor export
    Given an ended event whose room captured heartbeats from several doctors
    When the operator runs the sponsor export of the event
    Then each doctor who attended has browser-observed, heartbeat-covered minutes computed from the accepted beats
    And the live-count freshness grace of 2 × N adds no trailing sponsor minutes after the last beat
    And the data is sufficient to produce the sponsor report by manual export
    And no report UI is required in wave 1

  @EARS-5 @edge @rule @proof:api
  Scenario: The sponsor export of an event that has not ended is refused
    Given a live event with doctors in its room
    When the operator runs the sponsor export of the event
    Then the export is refused with a message that names the state of the event

  @EARS-5 @edge
  Scenario: Changing the heartbeat cadence changes config, not spec or code
    Given the presence minutes computed at the default cadence of 60 seconds
    When an operator confirms a different cadence and updates the server config
    Then the presence minutes of the events that end after it are computed over the new cadence
    And no spec or code change is required

  @EARS-5 @happy
  Scenario: The in-room counter reflects another doctor's accepted join beat in realtime
    Given an observer is live in an open room
    And an observer is watching the room without posting a new heartbeat
    And a second doctor is not already inside the 2 × N freshness window
    When a second doctor enters and emits the immediate authenticated heartbeat
    Then the api publishes the recomputed count to the room's realtime channel
    And the observer's in-room counter reflects the change within about one second
    And no beat from the observer's own client is required for the update

  @EARS-5 @happy
  Scenario: A doctor whose beats stop ages out after the two-cadence freshness window
    Given two doctors have accepted beats in the same open room
    And the observer emits on an independent N-second grid whose next beat falls after the second doctor's 2 × N expiry plus the publication budget
    When the second doctor emits no further heartbeat
    Then closing that doctor's WebSocket alone does not change the live presence count
    And no later than 2 × N after that doctor's last accepted beat the latest beat ages out of the live presence count
    And the api publishes the decreased count within about one second after expiry
    And the decreased publication arrives before the observer's next scheduled beat
    And the 2 × N live-count grace awards no additional sponsor minutes

  @EARS-5 @edge
  Scenario: The counter degrades to the heartbeat-ack cadence when the realtime channel is down
    Given the room's realtime channel is unavailable
    When the distinct-doctor count changes
    Then the observer's counter falls back to the heartbeat-ack refresh path
    And the counter updates at the beat cadence rather than instantly
    And the counter never freezes silently on a stale value

  # --- Denied-access routing (US-1, US-5) ---

  @EARS-6 @failure
  Scenario Outline: An unadmissible caller is routed truthfully, never shown a soft wall
    Given a caller who is "<condition>" for a room
    When the caller reaches the room
    Then the caller is routed to "<destination>"
    And no soft UI wall renders the player

    Examples:
      | condition                     | destination                                  |
      | unauthenticated               | the auth flow (feature 003), then re-evaluated |
      | authenticated but unregistered| register for the event (feature 005)         |
      | on an event that is not live  | the truthful lifecycle state (feature 004)   |

  # --- Room close stops capture (US-3, US-4) ---

  @EARS-7 @happy
  Scenario: Closing the room stops heartbeat and chat acceptance
    Given a live room with a doctor present
    When the director closes the room and the event leaves the live state
    Then a late heartbeat for that event is refused
    And a late chat post for that event is refused
    And the room degrades to the truthful ended state
    And the doctor's minutes are computed over the window the room was open

  @EARS-7 @happy
  Scenario: The ended room shows the end card and keeps the chat history readable
    Given a gated doctor in a room whose event has left the live state
    When the room renders its ended state
    Then the player area shows the end card announcing the broadcast has ended
    And the card points to the recording appearing in «Мои события»
    And the card points to the nearest upcoming эфиры
    And the chat history remains readable and scrollable
    And the chat composer is replaced by a truthful ended line rather than silently disabled

  # --- Cross-cutting (US-5, US-1) ---

  @EARS-8 @failure
  Scenario: A doctor cannot read another doctor's room data or the roster
    Given two doctors and a live event one of them is registered for
    When the other doctor requests the room config, chat identity, presence, or roster of the first
    Then no other doctor's room data is returned
    And the room config, chat, and heartbeat endpoints require authentication and registration

  @EARS-8 @failure
  Scenario: The presence data is never exposed on a public surface
    Given a live event with captured presence beats
    When any public endpoint is requested
    Then no per-doctor presence data or registrant PII is returned

  # Amended 2026-12-30 (#4987): for a Kinescope broadcast the platform signs the viewer token and answers drm-auth (EARS-20, EARS-21, EARS-26); this scenario holds for the other providers.
  @EARS-9 @happy
  Scenario: The room embeds the stream as a frame only
    Given a gated doctor in a live room
    When the room renders the external stream
    Then the stream is embedded as a configured frame only
    And the room does not transcode, re-host, proxy, DRM-sign, record, or telemeter the stream

  # Amended 2026-10-02 (#2537) and 2026-12-29 (#2547): the zone, its label and the range of days follow the one rule, 004 EARS-12 read under 004 «Amendment — 2026-12-29».
  @EARS-10 @happy
  Scenario: Absolute room times render in МСК regardless of the viewer's timezone
    Given a viewer whose browser timezone is not Europe/Moscow
    When the viewer opens the «О эфире» program in the room
    Then every absolute date and time is presented in Europe/Moscow labeled МСК
    And no time drifts to the viewer's local timezone

  @EARS-11 @happy
  Scenario Outline: The room renders to the vendored canvas at both breakpoints and themes
    Given a gated doctor's live room
    When it renders at the "<breakpoint>" breakpoint in the "<theme>" theme
    Then the layout matches the vendored neo-brutalist webinar-room canvas geometry
    And no arbitrary Tailwind value is used (token-lint green)

    Examples:
      | breakpoint | theme |
      | desktop    | light |
      | desktop    | dark  |
      | mobile     | light |
      | mobile     | dark  |

  # --- Room theme: header toggle + portal-wide mechanism (US-6) ---

  @EARS-12 @happy
  Scenario: The header toggle switches the theme and the choice persists across reloads
    Given a gated doctor in a live room rendered in the light theme
    When the doctor activates the room-header theme toggle
    Then the portal switches to the dark theme by toggling the .dark class on the html element
    And the header icon-button reflects the dark state with its glyph and aria-pressed
    When the doctor reloads the room
    Then the room renders in the dark theme from first paint
    And the page never flashes the wrong theme

  @EARS-12 @happy
  Scenario: With no stored choice the theme follows the system preference, and an explicit choice wins
    Given a doctor with no persisted theme choice whose system prefers the dark scheme
    When the doctor opens the room
    Then the room renders in the dark theme
    When the doctor explicitly selects the light theme with the header toggle
    Then the room renders in the light theme on this and every later visit
    And the persisted choice wins over the system preference

  @EARS-13 @happy
  Scenario: The portal accessibility sweep covers both themes
    Given the portal axe end-to-end sweep
    When it drives its covered surfaces in the light and the dark theme
    Then the dark rendering introduces no new accessibility violations relative to light

  # --- Display name & avatar: JIT collection, named chat authorship (US-7) ---

  @EARS-14 @happy
  Scenario: The first room entry asks once for the doctor's name
    Given a gated doctor whose display name is not set
    When the doctor enters a live room for the first time
    Then the portal prompts once for «Имя и фамилия» before rendering the room
    And the prompt discloses that the name is shown to other chat participants
    When the doctor submits a real name
    Then the trimmed name is saved to the doctor's user record via the authenticated endpoint
    And the room renders
    And no later room entry shows the prompt again

  @EARS-14 @failure
  Scenario: An empty or whitespace-only name is rejected
    Given the one-time name prompt before a doctor's first room entry
    When the doctor submits an empty or whitespace-only value
    Then the value is rejected with a truthful error
    And the room does not render until a real name is saved

  @EARS-15 @happy
  Scenario: The room header avatar shows the initials of the real saved name
    Given a gated doctor with a saved display name
    When the room renders
    Then the header avatar shows the initials derived from the saved name
    And the initials are never fabricated from an email address or a placeholder profile

  @EARS-16 @failure
  Scenario: The self-profile display-name read is served only to its owner
    Given two doctors in the same live room, one of them with a saved display name
    When the other doctor requests that name through a profile read
    Then no profile-read endpoint returns another doctor's display name
    And the Zitadel profile placeholder stays never-read

  @EARS-17 @happy
  Scenario: A chat message carries the poster's own display name to every participant
    Given two doctors in the same live room, the poster with a saved display name
    When the poster sends a chat message
    Then the fanned-out payload carries the poster's own display name in the authorName field
    And every participant sees that name as the message author
    And the name carried is only the poster's own saved name, never fabricated from an email or a placeholder

  @EARS-17 @failure
  Scenario: A poster with no display name falls back to the non-PII participant tag
    Given a gated doctor with no display name set posts in a live room
    When the message fans out to the other participants
    Then the payload authorName is null
    And the portal renders the non-PII «Участник <tag>» participant label instead of a fabricated name
    And a legacy message minted before the authorName field existed renders the same tag fallback

  # --- Amendment 2026-10-28 (#2911): the live presence count is hidden from viewers by default ---

  @EARS-19 @happy
  Scenario: A viewer sees no participant count while the event's setting is off
    Given a live event whose «Показывать зрителям число участников» setting is off and three doctors are present
    When a registered doctor enters the room
    Then the room config and every heartbeat ack served to the doctor carry no presence count
    And no presence-count realtime message reaches the doctor's connection
    And the room renders no participant count, no zero and no empty slot

  @EARS-19 @happy
  Scenario: A viewer sees the live count while the event's setting is on
    Given a live event whose «Показывать зрителям число участников» setting is on
    When a registered doctor is in the room and another doctor enters
    Then the room shows the participant count and it rises within about one second

  @EARS-19 @happy
  Scenario: A staff account sees the count whatever the setting
    Given a live event whose «Показывать зрителям число участников» setting is off and doctors are present
    And a staff account is registered for the event
    When the staff account enters the room
    Then the room shows the live participant count, updating as doctors enter and leave
    And the staff account itself is not counted

  @EARS-19 @edge
  Scenario: Turning the setting off during the broadcast removes the count from an open room
    Given a registered doctor in a live room that shows the participant count
    When an operator turns «Показывать зрителям число участников» off
    Then the count disappears from the doctor's room no later than the doctor's next accepted heartbeat
    And presence capture and the doctor's minutes continue unchanged

  @EARS-19 @edge
  Scenario: Turning the setting on during the broadcast shows the count in an open room at once
    Given a registered doctor in a live room whose «Показывать зрителям число участников» setting is off
    When an operator turns «Показывать зрителям число участников» on
    Then the participant count appears in the doctor's room without waiting for the doctor's next heartbeat
    And the doctor's next heartbeat ack carries the count

  # --- Amendment 2026-12-30 (#4987): broadcasts run on Kinescope ---

  @EARS-20 @EARS-23 @EARS-24 @journey @happy
  Scenario: A registered doctor watches a Kinescope broadcast from before the signal until after a break
    Given a live event whose stream is a Kinescope broadcast that has no signal yet
    When a registered doctor enters the room
    Then the room shows the waiting state and says that the video will appear by itself
    And it shows no failure overlay and no «Перезапустить плеер»
    When the studio starts sending the signal
    Then the broadcast appears in the room without a page reload
    When the signal is lost for longer than the reconnect window and then comes back
    Then the room shows the waiting state and then the broadcast again without a page reload

  @EARS-20 @rule @failure
  Scenario Outline: The room read gives no token to a caller who may not watch
    Given an event whose stream is a Kinescope broadcast
    When <caller> asks for the room config
    Then the request is refused with <status>
    And the answer carries neither a viewer token nor the id of the Kinescope event

    Examples:
      | caller                                             | status |
      | a guest                                            | 401    |
      | a signed-in doctor not registered for the event    | 403    |
      | a registered doctor before the room is opened      | 409    |
      | a registered doctor after the room is closed       | 409    |

  @EARS-20 @rule @happy
  Scenario: The viewer token names no person
    Given a registered doctor on a live event whose stream is a Kinescope broadcast
    When the doctor's room config is read
    Then it carries a viewer token bound to the id of that Kinescope event, and its expiry
    And the token carries no name, email, phone or account id

  @EARS-21 @rule @happy
  Scenario: Kinescope is allowed to play the broadcast for a valid token
    Given a viewer token issued by the room read of a live event
    When Kinescope asks drm-auth with type "live", the id of that event's broadcast and the token
    Then the answer is 200

  @EARS-21 @rule @failure
  Scenario Outline: Kinescope is refused for every other token
    Given a Kinescope broadcast of a live event
    When Kinescope asks drm-auth with type "live", the id of that broadcast and <token>
    Then the answer is 403

    Examples:
      | token                                          |
      | no token                                       |
      | a token that has expired                       |
      | a token that the platform did not sign         |
      | the token of the broadcast of another event    |
      | the token of a lesson video                    |

  @EARS-21 @rule @failure
  Scenario Outline: A valid token stops working when the broadcast is no longer on
    Given a valid viewer token of a Kinescope broadcast
    When <change> and more than 5 seconds later Kinescope asks drm-auth with type "live" and that token
    Then the answer is 403

    Examples:
      | change                                             |
      | the director has closed the room                   |
      | the operator has switched to another provider      |
      | the state of the event can no longer be read       |

  @EARS-21 @rule @failure
  Scenario: The token of a broadcast does not open its recording
    Given a viewer token issued for a Kinescope broadcast
    When Kinescope asks drm-auth with type "vod", the id of the recording and that token
    Then the answer is 403

  @EARS-22 @rule @happy
  Scenario: Kinescope asks again during a long broadcast and the picture stays
    Given a registered doctor who has been watching a Kinescope broadcast for three hours
    When the encryption key changes and Kinescope asks drm-auth again with the same viewer token
    Then the answer is 200 and the broadcast goes on without a break

  @EARS-22 @rule @edge
  Scenario: A wrong clock on the doctor's device does not spoil the token
    Given a doctor whose device clock is a day ahead
    When the room reads the room config and creates the player
    Then it uses the token it has just read and does not read again

  @EARS-22 @rule @edge
  Scenario: A player is created again only with a fresh token
    Given a waiting room whose viewer token has less than two minutes left
    When the room is about to create the player again
    Then it reads the room config first and uses the new token

  @EARS-22 @rule @failure
  Scenario: A player refused after its token expired comes back with a fresh one
    Given a registered doctor watching a Kinescope broadcast whose viewer token has expired
    When the player reports an error
    Then the first automatic retry reads a fresh token and creates the player with it
    And the page is not reloaded

  @EARS-22 @EARS-7 @rule @edge
  Scenario: A closed room gets no new player
    Given a waiting room whose event has just left the live state
    When the room reads the room config again and is refused with 409
    Then it creates no player and shows the end card

  @EARS-23 @rule @edge
  Scenario: A long wait is never graded as a failure
    Given a room whose Kinescope player has answered and has no picture
    When a minute passes without a signal
    Then the room still shows the waiting state
    And no automatic retry has been spent

  @EARS-23 @rule @edge
  Scenario: The waiting state stays on the screen while the player is created again
    Given a room in the waiting state
    When the room creates the player again and the attempt fails or brings no picture
    Then the waiting state never leaves the screen
    And no automatic retry has been spent

  @EARS-24 @rule @edge
  Scenario: Separate breaks in a long broadcast do not add up
    Given a doctor whose Kinescope player has failed and recovered twice during the broadcast
    When the picture has played for 60 seconds without a break and the player fails again
    Then the room retries by itself and does not ask the doctor to restart the player

  @EARS-23 @EARS-10 @rule @edge
  Scenario: The waiting text changes at the scheduled start
    Given a waiting room before the scheduled start of the event
    When the scheduled start comes and there is still no signal
    Then the waiting state shows the text for a broadcast that should already be on

  @EARS-23 @rule @happy
  Scenario: A short loss of signal changes nothing in the room
    Given a registered doctor watching a Kinescope broadcast
    When the signal is lost for less than the reconnect window
    Then the room keeps the player and shows nothing over it

  @EARS-23 @EARS-7 @rule @edge
  Scenario: A room that was closed shows the end card, not the waiting state
    Given a registered doctor watching a Kinescope broadcast
    When the director closes the room and the player reports the end of the stream
    Then the room shows the end card
    And it does not show the waiting state

  @EARS-24 @rule @failure
  Scenario Outline: A Kinescope player that fails is a confirmed failure
    Given a registered doctor in a live room whose stream is a Kinescope broadcast
    When <problem>
    Then the room covers the player with the "stream not loading" status and retries a bounded number of times
    And after the last attempt it offers «Перезапустить плеер»

    Examples:
      | problem                                                  |
      | the player reports an error                              |
      | the player could not be created within its time budget   |

  @EARS-24 @rule @edge
  Scenario: A start blocked by the browser is not a failure
    Given a browser that blocks automatic playback
    When the Kinescope player has loaded the live stream and is not playing
    Then the room shows nothing over the player and its start button works

  @EARS-24 @rule @failure
  Scenario: A recording is never shown in a live room
    Given a live room whose Kinescope player reports that it holds a recording
    When the room receives that report
    Then it removes the player and shows the waiting state

  @EARS-25 @rule @happy @proof:api @proof:unit @proof:app-e2e
  Scenario: A stream changed during the broadcast reaches everyone in the room
    Given a registered doctor watching a live event
    When an operator changes the stream of the event to another provider
    Then the doctor's room shows the player of the new provider without a page reload
    And the message sent to the room carried only the new stream version

  @EARS-25 @rule @edge @proof:api @proof:unit @proof:app-e2e
  Scenario: A room that missed the message catches up with its next heartbeat
    Given a doctor in a live room whose realtime channel is unavailable
    When an operator changes the stream of the event
    Then the doctor's next accepted heartbeat carries the new stream version
    And the room then shows the new player without a page reload

  @EARS-25 @rule @failure @proof:api
  Scenario: A failed message does not undo the operator's change
    Given a live event and a realtime channel that refuses publications
    When an operator changes the stream of the event
    Then the change is saved and the operator is told that it was applied

  @EARS-26 @EARS-4 @rule @edge
  Scenario Outline: Attendance does not depend on the Kinescope player
    Given a registered doctor in a live room with the tab visible
    When the Kinescope player <state> for five minutes
    Then the heartbeat goes on every N seconds as before
    And the doctor's minutes include those five minutes

    Examples:
      | state                         |
      | plays                         |
      | waits for the signal          |
      | shows a failure               |
      | is paused by the doctor       |

  @EARS-26 @EARS-9 @rule @happy
  Scenario: The room sends no player event to the platform
    Given a registered doctor watching a Kinescope broadcast
    When the player reports its position, a pause and the end of the stream
    Then no request to the platform carries any of them
