@host:academy
Feature: 038 Size picker

  @EARS-1
  Scenario Outline: A guest picks a size
    Given the viewport is <size>
    When the guest picks it
    Then the page fits

    Examples:
      | size |
      | 320  |

    @quarantine(#9001)
    Examples: closed Issue
      | size |
      | 768  |

    @quarantine
    Examples: no Issue
      | size |
      | 1024 |

    @quarantine(#9002)
    Examples: open Issue
      | size |
      | 1440 |

  @EARS-2
  Scenario: A guest reads the page
    Given a guest
    When the guest opens the page
    Then the text is shown

  @quarantine(#9001)
  Rule: Parked as a whole

    Scenario: A guest prints the page
      Given a guest
      When the guest prints the page
      Then the text is printed
