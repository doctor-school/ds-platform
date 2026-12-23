@feature:051 @track:platform @host:admin
Feature: 051 — Functional map in the admin
  As a colleague who runs the platform
  I want to ask a concrete question in my own words and read whether and how the platform does it
  So that I do not have to ask the team chat or guess

  @journey @EARS-1 @EARS-3 @EARS-5 @EARS-6 @EARS-7
  Scenario: A registrar finds an answer from the first letters and sends the link to a colleague
    Given a registrar bound to the 2027 congress event is signed in to the admin
    Then the shell lands on the congress event's roster showing "Реестр участников"
    And the last entry of the admin navigation is «Что умеет платформа»
    When the registrar chooses «Что умеет платформа»
    Then the shell lands on "/capabilities" showing "Что умеет платформа"
    When the registrar types "отменить мероприятие"
    Then the best answer stands first and is open, with its state, places and numbered steps
    And no request to a server was sent while typing
    When the registrar chooses a related question under the answer
    Then the record of that question is open
    When the registrar reloads the page
    Then the same view is shown
    And the same link opened by a signed-in platform administrator shows the same view

  @journey @EARS-2 @EARS-4 @EARS-6
  Scenario: A platform administrator looks through what is planned for one topic
    Given a platform administrator is signed in to the admin
    When the administrator opens "/capabilities"
    Then the first 25 records are shown in the order of topics, with the number of all records
    And the page explains «Нельзя» and «Пока нет»
    When the administrator picks «В планах» in «Статус» and a topic in «Тема»
    Then only planned records of that topic are shown, and both filters stand as removable chips
    When the administrator removes the topic chip
    Then planned records of every topic are shown

  @journey @EARS-8
  Scenario: A question without an answer is copied for the team chat
    Given a platform administrator is signed in to the admin
    When the administrator opens "/capabilities" and types a question no record answers
    Then the page says «Такого ответа пока нет» and that this does not mean the function does not exist
    When the administrator presses «Скопировать вопрос»
    Then the typed question is in the clipboard and the page confirms it

  @rule @EARS-8 @proof:app-e2e
  Scenario: Filters that hide the answers are named as the reason
    Given a search has answers only among the records in the state «Работает»
    When the staff member adds the filter «Пока нет»
    Then the page says that there are answers without the filters and offers to remove them
    And «Скопировать вопрос» is not offered

  @rule @EARS-1 @proof:app-e2e
  Scenario Outline: The new entry changes nothing else for a limited role
    Given a staff member holding only <role> is signed in to the admin
    Then the first screen after sign-in is <first screen>
    And «Что умеет платформа» is the last entry after the entries the role had
    And every other section still refuses the role

    Examples:
      | role                                       | first screen                                  |
      | the registrar role with a bound event      | the roster of that event                      |
      | the programme committee with a bound event | the submissions of that event                 |
      | the broadcast director role                | the event list                                |
      | the registrar role with no event bound     | the refusal, with this one entry in the navigation |

  @rule @EARS-1 @proof:app-e2e
  Scenario: A visitor without an admin session is sent to sign in
    Given a visitor has no admin session
    When the visitor opens "/capabilities" directly
    Then the visitor is on the admin sign-in page

  @rule @EARS-5 @proof:unit
  Scenario Outline: The search forgives how people type
    When a staff member searches for <query>
    Then the expected record is among the first three

    Examples:
      | query                                        |
      | another form of a word in the question       |
      | a word of five letters or more with one typo |
      | a synonym of the record                      |
      | the same word with «е» instead of «ё»        |

  @rule @EARS-7 @proof:app-e2e
  Scenario: An unknown value in the link is dropped alone
    When a staff member opens a link with a known topic and an unknown state
    Then the list is narrowed by the topic and no state filter is applied

  @rule @EARS-3 @proof:app-e2e
  Scenario: Internal sources never reach the browser
    When a staff member opens any record
    Then neither the page nor its files carry rule numbers, code paths or Issue numbers of the records

  @rule @EARS-9 @proof:unit
  Scenario: One setting changes the address of the doctor site everywhere
    Given the setting names "new.doctor.school" as the doctor site
    Then the note and every record about the doctor site name "new.doctor.school"
    When the setting is changed to "doctor.school"
    Then the note and every record about the doctor site name "doctor.school"

  @rule @EARS-10 @proof:unit
  Scenario Outline: A broken record does not pass the check
    Given a pull request adds a record that <defect>
    Then the check refuses it and names the record

    Examples:
      | defect                                          |
      | repeats the id of another record                |
      | says «Работает» and names a file that is absent |
      | says «Нельзя» and carries an Issue              |
      | says «Работает» and not how to check it live    |
      | points to a related record that does not exist  |
      | spells the address of the doctor site itself    |

  @rule @EARS-11
  Scenario Outline: A pull request that closes or removes what a record names is refused
    Given a pull request that <change> and changes no record
    Then the check refuses it and names the records to update

    Examples:
      | change                                     |
      | closes an Issue a record still names       |
      | deletes a source file a record still names |
      | moves a source file a record still names   |

  @rule @EARS-11
  Scenario: A source file lost on main does not refuse an unrelated pull request
    Given a record names a source file that is no longer on main
    When a pull request that touches neither the file nor the record is checked
    Then the check does not refuse it
    And the nightly check reports the record in the one tracking Issue

  @rule @EARS-11
  Scenario: A visible change that leaves the map alone gets a warning
    Given a pull request with a real Product note that touches a record's source file and changes no record
    Then the check warns, names that record and does not refuse the pull request
    When the description gets the line "functional-map: none — <reason>" with a real reason
    Then the warning is gone

  @rule @EARS-4 @EARS-12
  Scenario Outline: The state of unfinished work follows its Issue
    Given a record names an open Issue with <trace>
    When the production images are built
    Then the record is shown as <state>

    Examples:
      | trace                                                       | state      |
      | a claim comment of a member made yesterday                  | «В работе» |
      | an open pull request of a member that closes it             | «В работе» |
      | an open sub-issue claimed by a member yesterday             | «В работе» |
      | an assignee and no claim or pull request                    | «В планах» |
      | a claim comment released by a later stop-state comment      | «В планах» |
      | a claim comment made four days ago                          | «В планах» |
      | a claim comment of a person who is not a repository member  | «В планах» |

  @rule @EARS-12
  Scenario Outline: A release does not wait for GitHub states
    Given reading the Issue states <outcome>
    When the production images are built
    Then the images are built without the states
    And every record that names an Issue is shown as «В планах»
    And the page says above the list that it cannot tell which planned work has begun

    Examples:
      | outcome                         |
      | fails                           |
      | takes longer than two minutes   |
      | returns only some of the Issues |

  @rule @EARS-12
  Scenario Outline: A failed read leaves the image workflow green
    Given the step that reads the Issue states <outcome>
    When the image workflow of a commit on main runs
    Then the reading job succeeds and hands over "no states"
    And the images are built and verified and the digest manifest of the commit is recorded
    And the run is successful

    Examples:
      | outcome                         |
      | fails                           |
      | takes longer than two minutes   |
      | returns only some of the Issues |

  @rule @EARS-12
  Scenario: A record that names a closed Issue is called out of date
    Given a record names an Issue that is closed
    When the production images are built
    Then the record says that its answer is out of date and is to be checked in the team chat
    And the nightly check reports the record in the one tracking Issue
