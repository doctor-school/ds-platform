# Feature 029 — Academy home relaunch after the narrowing to backstage.
# Requirements: 029-requirements-en.md. Journeys run in the browser on the real stack; rules may run lower.

@feature:029 @track:academy @host:academy
Feature: 029 — Academy home relaunch after the narrowing to backstage

  Background:
    Given the platform has 3 public projects at the stage "running" and 1 at the stage "soon"
    And the platform has 12 published experts and 2 draft experts
    And the platform has 14 published organisations
    And the platform has upcoming events and published materials

  @journey @EARS-1 @EARS-2 @EARS-3 @EARS-5 @EARS-9
  Scenario: An expert finds their entry and reaches the application page
    Given a guest opens the Academy home
    Then the hero shows the line "Академия Doctor.School · закулисье платформы"
    And the "Экспертам" card reads "3 проекта в производстве · 12 экспертов"
    And the "Партнёрам" card reads "14 партнёров · прозрачная модель"
    And the sections follow in order "Кто мы", "Кто стоит за Doctor.School", "Что мы делаем", "Ближайшие эфиры", "Новости, блог и видео", persona entries
    When the guest taps "Подать заявку" in the "Экспертам" card
    Then the guest is on "/apply"
    When the guest returns to the home and taps "Подать заявку на участие в проекте"
    Then the guest is on "/apply"

  @journey @EARS-1 @EARS-7
  Scenario: A visitor moves from the home into projects and events
    Given a guest opens the Academy home
    Then "Что мы делаем" shows the first three projects of the catalog marked «Показывать на главной»
    And "Ближайшие эфиры" shows at most 3 event cards and a link "Все события"
    When the guest opens the first project card
    Then the guest is on that project's page
    When the guest returns and taps "Все события"
    Then the guest is on "/webinars"

  @EARS-7 @rule @proof:unit
  Scenario: With no upcoming эфир the home shows the latest ended ones
    Given the Academy has no upcoming эфир and at least one ended эфир
    When a guest opens the Academy home
    Then the events section heading reads "Последние эфиры"
    And it shows at most 3 ended эфиры, newest first, and a link "Все события"

  @journey @EARS-8
  Scenario: A partner reaches the investor page
    Given a guest opens the Academy home
    When the guest taps "Как это работает" in the "Партнёрам" card
    Then the guest is on "/investors"
    When the guest returns and taps "Как это работает" in the "Инвесторам" block
    Then the guest is on "/investors"
    And the home has no partnership form

  @rule @EARS-5 @proof:unit
  Scenario: A count the platform cannot give is left out
    Given the organisation count read fails
    And a guest opens the Academy home
    Then the "Партнёрам" card reads "Прозрачная модель"
    And every other section renders

  @rule @EARS-3 @proof:unit
  Scenario: Zero projects in production drop that segment
    Given no public project is at the stage "running"
    When a guest opens the Academy home
    Then the "Экспертам" card reads "12 экспертов"

  @rule @EARS-3 @EARS-4
  Scenario: Publishing an expert changes the next read
    Given a guest has seen "12 экспертов" on the Academy home
    When a platform administrator publishes one more expert
    And the guest reloads the Academy home
    Then the "Экспертам" card reads "3 проекта в производстве · 13 экспертов"

  @rule @EARS-1 @EARS-6
  Scenario: The home carries none of the 013 landing
    When a guest opens the Academy home
    Then the page has no section "Что такое Doctor.School", "Зачем", "Выгоды" or "Форматы"
    And the page copy contains no "бесплатн"

  @rule @EARS-11
  Scenario: The home works on a phone
    Given the viewport is 390 px wide
    When a guest opens the Academy home
    Then the page has no horizontal scroll
    And the hero cards and the persona blocks are stacked
    And the page passes the accessibility check

  # Delta 2026-12-03 — the experts block «Кто стоит за Doctor.School» (EARS-12…EARS-16).

  @journey @EARS-1 @EARS-12 @EARS-14 @EARS-16
  Scenario: A visitor meets the people behind Doctor.School and is invited to join
    Given the earliest-published expert takes part in the public project "Школа спортивной медицины"
    And a guest opens the Academy home on a desktop
    Then right after "Кто мы" the block "Кто стоит за Doctor.School" shows 7 expert cards and the cell "Здесь может быть ваше имя"
    And the first card shows that expert's name, role, credentials, affiliation and "Проект «Школа спортивной медицины»"
    And no draft expert is shown
    And every expert card links to that expert's page
    When the guest taps "Присоединиться" in the cell "Здесь может быть ваше имя"
    Then the guest is on "/apply"

  @rule @EARS-15
  Scenario: With no published expert the block invites the first ones
    Given the platform has no published expert
    When a guest opens the Academy home
    Then the block "Кто стоит за Doctor.School" reads "Сообщество Академии только собирается."
    When the guest taps "Присоединиться" in that block
    Then the guest is on "/apply"

  @rule @EARS-15
  Scenario: A failed experts read leaves the block out
    Given the public experts list read fails
    When a guest opens the Academy home
    Then the page has no block "Кто стоит за Doctor.School" and no error message for it
    And every other section renders

  @rule @EARS-11 @EARS-13
  Scenario: The experts grid on a phone
    Given the viewport is 390 px wide
    When a guest opens the Academy home
    Then the block "Кто стоит за Doctor.School" shows 4 expert cards in 2 columns
    And the cell "Здесь может быть ваше имя" spans the full width under them
    And the page has no horizontal scroll

  @rule @EARS-16
  Scenario: The public experts list discloses only published people
    When a caller reads the public experts list
    Then it returns the 12 published experts, earliest published first
    And no item carries a storage key or an unpublished expert
