@host:both
Feature: 039 Outbox relay

  @EARS-1 @quarantine(#9001)
  Scenario: The relay sends a message
    Given a queued message
    When the relay runs
    Then the message is sent

  @quarantine
  Scenario: The relay retries
    Given a failed message
    When the relay runs
    Then the message is sent

  @quarantine(#9002)
  Scenario: The relay stops
    Given an empty queue
    When the relay runs
    Then nothing is sent

  Scenario Outline: The relay batches
    Given <count> queued messages
    When the relay runs
    Then all are sent

    @quarantine(#9001)
    Examples:
      | count |
      | 10    |
