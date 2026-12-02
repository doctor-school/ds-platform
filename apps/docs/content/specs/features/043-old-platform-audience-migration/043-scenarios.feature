# 043 — Old-platform audience migration — scenarios
# Tags map every scenario to the flat EARS clauses in 043-requirements-en.md.
# This is a backend-only spec: each scenario is executed by the Vitest e2e named
# in the requirements' Verification table against the real apps/api -> Postgres
# stack with the fake identity provider and fake object storage. The exports are
# synthetic fixtures shaped like the old-platform CSVs; no real export is ever
# read by a test.
#
# SUPERSEDED (owner's restatement of 2026-12-01): the mapping register and the
# people-domain SQL transform replace this importer; see the header note of
# 043-requirements-en.md. EARS-7 (consent source) and EARS-16 (sponsor presence
# export) stay in force.

@host:admin
Feature: The old platform's people are imported once and re-imported at cutover without duplicates

  Background:
    Given an export directory with Bubble "Users", Directual "WebUser", "additionalUserEmails", "additionalUserPhones" and the two specialty dictionaries

  @EARS-1 @EARS-2 @EARS-3 @EARS-5 @EARS-7 @EARS-8 @EARS-14 @happy
  Scenario: First run creates one password-less account per person
    Given Bubble user "B1" created on 2023-08-13 with no "WebUser" row
    And Bubble user "B2" joined by "bubble_id" to "WebUser" row "W2" that carries a city and a workplace
    And "WebUser" row "W3" with no Bubble user
    And no DS Platform account has the e-mail of "B1", "B2" or "W3"
    When the operator runs the import
    Then three accounts exist with unverified e-mails, no credential and the role "doctor_guest"
    And the account of "B2" carries the city and the workplace of "W2"
    And the consent source of "B1" is "bulk-2023" and of "B2" and "W3" is "form-registrant"
    And no "consent_records" row exists for any of them
    And the report shows 3 created and no personal value

  @EARS-1 @EARS-14
  Scenario: Dry run writes nothing and reports the same counts
    Given the same export as a real run would read
    When the operator runs the import with "--dry-run"
    Then no "users", "old_platform_people", "user_contacts" or "doctor_specialties" row is written
    And the identity provider received no write and object storage holds no new object
    And the report counts equal those of the following real run

  @EARS-3
  Scenario: Addresses equal up to letter case become one account
    Given Bubble users "B4" and "B5" whose e-mails differ only in letter case
    And "B5" has the later "Modified Date" and no birth date, and "B4" has a birth date
    When the operator runs the import
    Then one account exists for that address with the name of "B5" and the birth date of "B4"
    And the report counts 1 person folded by key

  @EARS-4
  Scenario: A row with no e-mail is not imported, even with a phone
    Given "WebUser" row "W6" with no e-mail and a phone
    When the operator runs the import
    Then no account is created for "W6"
    And no "user_contacts" row holds the phone of "W6"
    And the report counts 1 skipped with the reason "no-email"

  @EARS-6
  Scenario: An existing DS Platform account wins
    Given a doctor registered through 021 with a display name, a verified phone and three consent rows
    And Bubble user "B7" with the same e-mail in upper case, another name, another phone and a birth date
    When the operator runs the import
    Then the doctor's display name, phone, role, e-mail verification and consent rows are unchanged
    And the doctor's empty birth date now holds the birth date of "B7"
    And the report counts the doctor as updated

  @EARS-10 @EARS-11
  Scenario: Phones and additional contacts are contact data, never identifiers
    Given Bubble users "B8" and "B9" with the same phone
    And "B8" lists an additional e-mail that is the primary e-mail of "B9"
    When the operator runs the import
    Then both accounts hold that phone as their primary phone contact
    And neither account carries a phone in "users.phone" and the identity provider holds no phone for either
    And the additional e-mail is a contact of the account of "B8"
    And a sign-in code requested on that address reaches only the account of "B9"

  @EARS-9 @EARS-12
  Scenario: Unmapped specialty and unavailable photo are counted, not guessed
    Given "WebUser" row "W10" with one mapped and one unmapped specialty and a photo URL that fails
    When the operator runs the import
    Then the account of "W10" holds the mapped specialty as primary and no photo
    And the report counts 1 "specialty-unmapped" and 1 "photo-unavailable"

  @EARS-13
  Scenario: Cutover re-run takes only new and changed people
    Given a completed first run
    And a fresh export where "B2" has a later "Modified Date" and a new birth date, "B11" is new, and every other row is unchanged
    When the operator runs the import again
    Then the account of "B11" is created
    And the account of "B2" gains the birth date only if it was empty
    And no other account changed and no account was created twice, deleted or retired
    And the report counts 1 created, at most 1 updated and the rest unchanged

  @EARS-14
  Scenario: An identity provider outage stops the run safely
    Given the identity provider is unavailable
    When the operator runs the import
    Then the run exits non-zero with the reason "idp-unavailable" and the counts so far
    And no output line carries a personal value
    And running the import again once the provider is back creates every remaining account exactly once

  @EARS-15
  Scenario: A migrated doctor signs in with the e-mail code
    Given an account created by the import
    When the doctor requests a sign-in code on the primary e-mail and submits it
    Then the e-mail is verified and a session is open
    And no consent was asked on the way

  @EARS-16
  Scenario: Migrated people stay out of the sponsor presence export until they consent
    Given an imported account and a 021 doctor, both with presence beats on one event
    When the operator runs the sponsor presence export for that event
    Then the export lists the 021 doctor and not the imported account
    When the imported account accepts the "partner-data-sharing" consent
    And the operator runs the sponsor presence export again
    Then the export lists both
