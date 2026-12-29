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

    @quarantine(#9002)
    Examples: open Issue
      | size |
      | 768  |
