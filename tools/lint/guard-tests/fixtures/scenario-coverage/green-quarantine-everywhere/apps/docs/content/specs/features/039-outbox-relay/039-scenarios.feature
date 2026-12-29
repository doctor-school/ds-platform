@host:both
Feature: 039 Outbox relay

  @EARS-1 @quarantine(#9002)
  Scenario: The relay sends a message
    Given a queued message
    When the relay runs
    Then the message is sent
