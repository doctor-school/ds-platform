# Feature 053 — The 3D model of Doctor.School.
# Requirements: 053-requirements-en.md. The journey runs in the browser on the real stack; rules may run lower.

@feature:053 @track:academy @host:academy
Feature: 053 — The 3D model of Doctor.School
  As a partner, an expert or a newcomer
  I want to see the finished Doctor.School in one picture
  So that I understand how its parts work together

  @journey @EARS-1 @EARS-3 @EARS-4 @EARS-7
  Scenario: A guest opens the model and walks the whole case
    When a guest opens "/model" in a fresh browser
    Then the guest sees the heading "Опыт одного врача становится опытом всех" and has met no sign-in screen
    And the page has the Academy header and footer and the label "Картина готового продукта"
    And the model shows the names of the nine places
    When the guest taps "Один случай"
    Then step 1 "Врач приносит случай" is shown and "Назад" is disabled
    When the guest taps "Дальше" until step 11
    Then every step has shown its own title and text
    And step 11 "Первая школа — ортобиология" names the schools
    And the address ends with "?view=case-11"
    When the guest taps "Вся картина" in the card
    Then the whole picture is shown and the address has no "view" parameter

  @rule @EARS-1
  Scenario: Search engines get the page
    When a search engine opens "/model"
    Then the page has its own title and description, allows indexing and names "/model" as its canonical address

  @rule @EARS-5 @EARS-7
  Scenario Outline: A visitor looks through the eyes of each person
    Given a guest opens "/model"
    When the guest taps "Чьими глазами" and chooses "<person>"
    Then the card answers "Куда заходит", "Что видит", "Что получает" and "Что это запускает"
    And only the places of "<person>" are named
    And the address ends with "?view=<view>"

    Examples:
      | person  | view    |
      | Врач    | doctor  |
      | Эксперт | expert  |
      | Партнёр | partner |
      | Клиника | clinic  |
      | Пациент | patient |
      | Команда | team    |

  @rule @EARS-6 @EARS-9
  Scenario: A visitor opens a place and returns
    Given a guest opens "/model"
    When the guest chooses the name "Банк случаев"
    Then the card "Банк случаев" is shown and has the focus
    When the guest presses Escape
    Then the whole picture is shown
    And the name "Банк случаев" has the focus
    When the guest presses the place "Клиника" in the scene
    Then the card "Клиника" is shown and has the focus
    When the guest taps "Вся картина" in the card
    Then the whole picture is shown
    And the name "Клиника" has the focus

  @rule @EARS-1 @EARS-7
  Scenario Outline: A link opens the same view on a guest's first visit
    Given a guest with no marker cookie, so that the silent check runs
    When that guest opens "/model?view=<view>"
    Then the card "<title>" is shown without a camera flight

    Examples:
      | view       | title                   |
      | case-4     | Случай обсуждают вместе |
      | partner    | Партнёр                 |
      | place-book | Платформа               |

  @rule @EARS-7
  Scenario Outline: An unknown or repeated view opens the whole picture
    When a guest opens "/model?<query>"
    Then the whole picture is shown

    Examples:
      | query                      |
      | view=case-99               |
      | view=case-4&view=case-5    |

  @rule @EARS-7
  Scenario: A change of view leaves the rest of the address alone
    Given a guest opens "/model?utm_source=mail"
    When the guest taps "Один случай"
    Then the address holds "utm_source=mail" and "view=case-1"
    And there is no new history entry and no request for the page

  @rule @EARS-2
  Scenario Outline: Without the model the visitor reads the whole story
    Given <obstacle>
    When a guest opens "/model"
    Then the page shows the heading, the poster and the eleven steps of the story
    And there is no error message and no view switch

    Examples:
      | obstacle                               |
      | the model file is refused              |
      | the browser has no WebGL               |
      | the browser has no DecompressionStream |
      | JavaScript is off                      |

  @rule @EARS-2 @EARS-9
  Scenario: The text comes back when the browser drops the model
    Given a guest looks at the model with the focus inside it
    When the WebGL context is lost
    Then the page shows the poster and the eleven steps of the story with no error message and no view switch
    And the heading has the focus

  @rule @EARS-2
  Scenario Outline: The model does not take the text away from a reader
    Given a guest <hold> the story before the model is ready
    When the model is ready
    Then the story stays and the page does not move
    When the guest <release>
    Then the model replaces the poster and the scroll position does not change

    Examples:
      | hold                 | release                                     |
      | has scrolled to      | scrolls back until only the stage is in view |
      | has selected text in | clears the selection                        |
      | has the focus in     | moves the focus out of the story            |

  @rule @EARS-8
  Scenario: The model does not hold the page
    Given a guest opens "/model"
    When the guest turns the mouse wheel over the model or over the name of a place
    Then the page scrolls and the model keeps its size
    When the guest turns the mouse wheel over the model with Ctrl pressed
    Then the model is zoomed and the page does not scroll
    When the guest drags the model or the name of a place with the mouse
    Then the model is turned, the page does not scroll and no card is open
    When the guest opens a person in a low window and turns the mouse wheel over the card to the end of the text and further
    Then the card scrolls first and the page after it

  @rule @EARS-8
  Scenario: A finger scrolls the page and turns the model
    Given a guest opens "/model" on a touch screen
    When the guest swipes up over the model or over the name of a place
    Then the page scrolls and the model keeps its size
    When the guest swipes sideways over the model or over the name of a place
    Then the model is turned, the page does not scroll and no card is open
    When the guest pinches the model
    Then the model is zoomed and the page does not scroll

  @rule @EARS-9
  Scenario: Arrow keys belong to the page until the model has the focus
    Given a guest opens "/model"
    When the guest presses the right arrow with the focus in the header
    Then the whole picture is still shown
    When the guest moves the focus into the model and presses the right arrow
    Then step 1 "Врач приносит случай" is shown

  @rule @EARS-9
  Scenario Outline: The arrow keys at the ends
    Given a guest looks at <start> with the focus inside the model
    When the guest presses the <key> arrow
    Then <result> is shown

    Examples:
      | start                | key   | result               |
      | step 1               | left  | step 1               |
      | step 11              | right | the whole picture    |
      | the person "Врач"    | left  | the person "Команда" |
      | the person "Команда" | right | the person "Врач"    |

  @rule @EARS-10
  Scenario: The model file is cached for good and loaded on its own page only
    When a guest opens the Academy home and a catalogue page
    Then neither the model file nor the WebGL library is requested
    When that guest opens "/model"
    Then the model file has a content hash in its name and an immutable cache header

  @rule @EARS-4 @EARS-6 @EARS-11
  Scenario: The camera flies to an opened place, back, and into the case
    Given a guest opens "/model"
    When the guest chooses the name "Банк случаев"
    Then the camera has flown to the new view
    When the guest taps "Вся картина" in the card
    Then the camera has flown to the new view
    When the guest taps "Один случай"
    Then the camera has flown to the new view

  @rule @EARS-11
  Scenario: Reduced motion and a hidden stage
    Given the visitor's system asks for reduced motion
    When a guest opens "/model" and taps "Один случай"
    Then step 1 is shown without a camera flight or flowing particles
    When the guest scrolls the model out of view
    Then no frames are drawn
    When the guest scrolls the model back into view
    Then frames are drawn again

  @rule @EARS-12 @EARS-13 @quarantine(#5154)
  Scenario Outline: Names stay readable at every supported size
    Given the viewport is <size>
    When a guest looks at the whole picture, at each person, at each of the eleven steps and at each open place
    Then the visible names do not overlap one another, the heading, the lead, the label, the card or the switch
    And all of them are inside the stage
    And the page passes the accessibility check in both themes

    Examples:
      | size      |
      | 1920x1080 |
      | 1440x900  |
      | 1280x720  |
      | 1024x768  |
      | 720x800   |
      | 390x760   |
      | 360x640   |
      | 844x390   |

  @rule @EARS-2 @EARS-13
  Scenario: The text version passes the accessibility check
    Given the model file is refused
    When a guest opens "/model"
    Then the page shows the heading, the poster and the eleven steps of the story
    And the page passes the accessibility check in both themes

  @rule @EARS-12
  Scenario: The narrowest screen
    Given the viewport is 320 px wide
    When a guest opens "/model"
    Then the page has no horizontal scroll
