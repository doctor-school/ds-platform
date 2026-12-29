@host:academy
Feature: 038 Size picker

  @EARS-1
  Scenario Outline: One block still runs
    Given the viewport is <size>
    When the guest picks it
    Then the page fits

    @quarantine(#9002)
    Examples:
      | size |
      | 320  |

    Examples:
      | size |
      | 768  |

  @EARS-2
  Scenario Outline: No block runs
    Given the viewport is <size>
    When the guest rotates it
    Then the page fits

    @quarantine(#9002)
    Examples:
      | size |
      | 320  |

    @quarantine(#9002)
    Examples:
      | size |
      | 768  |

  @quarantine(#9002)
  Rule: Parked as a whole

    @EARS-3
    Scenario: A guest prints the page
      Given a guest
      When the guest prints the page
      Then the text is printed
