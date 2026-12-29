@feature:052 @track:platform @host:both
Feature: 052 — Polls in the broadcast room
  As a doctor in a live broadcast
  I want to answer the lecturer's poll and see how my colleagues answered
  So that I take part in the broadcast instead of only watching it

  Background:
    Given a live event with a room
    And a broadcast director is signed in to the admin

  @journey @EARS-1 @EARS-2 @EARS-4 @EARS-5 @EARS-6 @EARS-8 @EARS-12
  Scenario: Staff run a poll and a viewer in the room answers it
    Given a registered doctor is in the room
    When the director adds a poll with a question and four options in the event card
    And presses «Открыть»
    Then the doctor sees the question and the options without reloading the page
    And no results are shown
    And the room says that the answer cannot be changed
    When the doctor chooses an option and votes
    Then the results appear with the doctor's choice marked
    And the event card shows one voter
    When the doctor reloads the page
    Then the same vote and the results are shown
    When the director presses «Закрыть»
    Then the room shows the poll as closed with its results
    When the director closes the room
    Then the poll leaves the doctor's room with the end card
    And the event card of the ended event still shows the results

  @journey @EARS-5 @EARS-10
  Scenario: A viewer who comes late finds the open poll
    Given the director has opened a poll
    When a registered doctor enters the room
    Then the open poll is shown with the time left
    And the doctor can vote

  @journey @EARS-10
  Scenario: A viewer who lost the connection catches up without a reload
    Given a registered doctor is in the room
    And the doctor's network is down
    When the director opens a poll
    And the doctor's network returns
    Then the doctor sees the open poll without reloading the page
    And can vote

  @journey @EARS-7
  Scenario: A vote that got no answer is repeated and counted once
    Given a registered doctor sees an open poll
    And the answer to the doctor's vote is lost
    When the doctor votes
    Then the choice stays on the screen and the room says that the vote was not confirmed
    When the doctor presses «Повторить»
    Then the vote is shown as accepted
    And the event card shows one voter

  @rule @EARS-7
  Scenario Outline: A vote not confirmed when the broadcast ends is settled
    Given a doctor's vote was not confirmed and <first attempt>
    When the director closes the room
    Then the room repeats the vote once by itself
    And says <answer>

    Examples:
      | first attempt         | answer                           |
      | it had been stored    | «Голос принят»                   |
      | it never arrived      | «Эфир завершён, голос не принят» |

  @rule @EARS-10
  Scenario: Polls work with the live channel down
    Given the live channel cannot be reached
    And a registered doctor is in the room with the tab visible
    When the director opens a poll
    Then the doctor sees it within one heartbeat interval
    And a vote is accepted and the results are shown

  @rule @EARS-1 @proof:api @proof:app-e2e
  Scenario Outline: A poll that cannot be asked is refused
    When the director saves a poll with <fault>
    Then the poll is not saved and the reason stands at the field

    Examples:
      | fault                   |
      | no question             |
      | one option              |
      | eleven options          |
      | two identical options   |

  @rule @EARS-1 @proof:api @proof:app-e2e
  Scenario: An opened poll can no longer be changed or deleted
    Given a poll was opened and closed
    Then the event card offers neither a change nor a deletion of it
    And the server refuses both

  @rule @EARS-3 @proof:api @proof:app-e2e
  Scenario: Only one poll is open at a time
    Given a poll of the event is open
    When the director opens another one
    Then the opening is refused and the open poll is named
    And the open poll stays open

  @rule @EARS-2 @proof:api @proof:app-e2e
  Scenario: A poll opens only during the broadcast
    Given an event that is published but not live, with a draft poll
    When the director opens the poll
    Then the opening is refused with the message that polls open only during the broadcast

  @rule @EARS-2 @proof:api
  Scenario: Opening again gives more time and keeps the votes
    Given a closed poll with votes
    When the director opens it again
    Then it is open with a new deadline and the same votes
    And a doctor who has voted sees the results and cannot vote again, even if another poll ran and the page was reloaded in between

  @rule @EARS-4 @proof:api
  Scenario: The server closes the poll at its deadline
    Given a poll opened for one minute
    When the minute has passed and no browser is open
    Then the poll reads as closed
    And the audit shows a closing by the system because of the deadline

  @rule @EARS-4 @proof:api @proof:app-e2e
  Scenario: Closing the room closes its poll
    Given a poll of the event is open
    When the director closes the room
    Then the poll is closed together with the room

  @rule @EARS-4 @proof:api
  Scenario: Closing a closed poll changes nothing
    Given two members of staff see an open poll
    When both press «Закрыть»
    Then both see the poll closed and the audit shows one closing

  @rule @EARS-6 @proof:api @proof:unit
  Scenario: Two tabs give one vote
    Given a doctor has the room open in two tabs with an open poll
    When the doctor votes for one option in the first tab
    And votes for another option in the second tab
    Then the second vote is refused and the second tab shows the stored choice
    And the event card shows one voter

  @rule @EARS-6 @proof:api
  Scenario: A vote that arrived in time counts
    Given a vote reached the server before the deadline
    When it is stored after the deadline
    Then it is accepted and is in the final results

  @rule @EARS-6 @proof:api
  Scenario: A vote after staff closed the poll is refused
    Given the director has closed the poll before its deadline
    When a vote that was on its way reaches the poll
    Then it is refused with the answer that the poll is closed

  @rule @EARS-6 @proof:unit
  Scenario: An older read does not take the vote away
    Given a read of the poll started before a doctor's vote
    When its answer comes after the vote was accepted
    Then the room still shows the doctor's vote and the results

  @rule @EARS-8 @proof:api @proof:app-e2e
  Scenario: Percents of a poll with several answers are of voters
    Given a poll with several answers allowed
    And two doctors voted, one for options A and B and the other for A
    Then option A shows 100% and option B shows 50%
    And the room says that percents are of voters

  @rule @EARS-8 @EARS-12 @proof:api
  Scenario Outline: The number of voters follows the number of participants
    Given an event where «Показывать зрителям число участников» is <setting>
    When a doctor votes and the results are sent to the room
    Then the doctor gets percents <with or without> the number of voters
    And staff see the votes and the number of voters in the event card

    Examples:
      | setting | with or without |
      | off     | without         |
      | on      | with            |

  @rule @EARS-8 @proof:app-e2e @proof:unit
  Scenario: A closed poll that nobody answered
    Given a poll closed without a single vote
    Then the room says «Ответов нет»

  @rule @EARS-11 @proof:app-e2e
  Scenario: A poll does not interrupt typing in the chat
    Given a doctor is typing a message in the chat
    When the director opens a poll
    Then the focus and the typed text stay in the chat
    And no window covers the player

  @rule @EARS-13 @proof:api
  Scenario Outline: Who may not vote or run polls
    When <person> tries to <action>
    Then the server refuses and nothing changes

    Examples:
      | person                                    | action               |
      | a guest                                   | vote                 |
      | a doctor who is not registered            | vote                 |
      | a registered doctor after the broadcast   | vote                 |
      | a registered doctor                       | open a poll          |
      | a registrar of the event                  | open a poll          |

  @rule @EARS-13 @proof:api
  Scenario: A hospital behind one address can vote
    Given many registered doctors are in the room behind one network address
    When all of them vote within ten seconds
    Then no vote is refused because of the address

  @rule @EARS-9
  Scenario: The results build up in front of those who voted
    Given a doctor has voted in an open poll and sees the results
    When twenty other doctors vote within three seconds
    Then the doctor sees the results change without reloading the page
    And the results were sent to the room every five seconds, however many votes came
    And the last results shown include all twenty votes
    And older results never replaced newer ones

  @rule @EARS-9 @proof:api
  Scenario Outline: The live results do not tell how many voted where the number is hidden
    Given an event that hides its number of participants, with an open poll
    When <votes> come in during ten seconds
    Then the room gets the results every five seconds, at the same times in every case
    And one more time after the poll closes

    Examples:
      | votes          |
      | no votes       |
      | one vote       |
      | several votes  |

  @rule @EARS-9 @proof:api
  Scenario: Where the number of participants is shown the results follow the votes
    Given an event that shows its number of participants, with an open poll
    When several votes come in within a second
    Then the first is sent to the room at once
    And the others at most once a second, the last vote included

  @rule @EARS-14 @proof:api
  Scenario: A full room votes at the same moment
    Given a room full of registered doctors with an open poll
    When all of them vote at the same moment
    And some of them send the vote again because its first answer was lost
    Then every doctor's vote is accepted and is read back as it was sent
    And every vote is counted once
    And the event card shows the same number of voters and the same votes by option
