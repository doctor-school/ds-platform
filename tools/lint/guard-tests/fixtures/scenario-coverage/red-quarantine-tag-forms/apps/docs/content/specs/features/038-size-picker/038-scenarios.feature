@host:academy # the storefront
Feature: 038 Size picker

  @EARS-1
  Scenario: A guest opens the page
    Given a guest
    When the guest opens the page
    Then the page is shown

  @rule
  @quarantine(#9001) # flaky on the slot
  Scenario: The reason stands beside the tag
    Given a guest
    When the guest opens the page
    Then the page is shown

  @rule@quarantine(#9001)
  Scenario: The tags stand without a space
    Given a guest
    When the guest opens the page
    Then the page is shown

  @rule
  Scenario: The tag stands in the title @quarantine(#9001)
    Given a guest
    When the guest opens the page
    Then the page is shown

  @quarantine(#9001)
  Rule: Parked as a whole
    Rule of thumb: this line is a description.

    Scenario: A guest prints the page
      Given a guest
      When the guest prints the page
      Then the text is printed
