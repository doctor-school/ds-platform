@host:academy
Feature: 038 Size picker

  @EARS-1
  Scenario: A guest opens the page
    Given a guest
    When the guest opens the page
    Then the page is shown

  @quarantine(#9005)
  Scenario: The number names nothing
    Given a guest
    When the guest opens the page
    Then the page is shown

  @quarantine(#9003)
  Scenario: The number names a pull request
    Given a guest
    When the guest opens the page
    Then the page is shown

  @quarantine(#9004)
  Scenario: GitHub does not answer
    Given a guest
    When the guest opens the page
    Then the page is shown
