@feature:032 @track:academy @host:academy
Feature: 032 — Organization registry, partners catalogue and partner page
  As a platform administrator
  I want one registry of the organizations Doctor.School works with, each with a set of roles
  So that every surface names an organization from one record and the Academy's partner figure is true

  Rule: The administrator keeps the registry of organizations

    Background:
      Given a platform administrator is signed in to the admin with a second factor
      And the role list holds «Инвестор», «Клиническая площадка» and «Образовательный лицензиат»
      And the published partner "Фарма Плюс" is the primary partner of the project "Школа кардиологии"

    @EARS-11
    Scenario: The partners already entered appear as investor organizations
      When the administrator opens «Организации» from the admin navigation
      Then "Фарма Плюс" is listed with the role «Инвестор» and the status «Опубликована»
      And the project "Школа кардиологии" still has "Фарма Плюс" as its primary organization
      And the admin navigation has no «Партнёры»

    @EARS-1 @EARS-2 @EARS-6 @EARS-12
    Scenario: A clinic with two roles is registered and published
      Given the public partner count is 14
      When the administrator creates the organization "Клиника Здоровье" with the roles «Клиническая площадка» and «Образовательный лицензиат»
      Then "Клиника Здоровье" is a draft holding both roles
      And the public partner count is still 14
      When the administrator publishes "Клиника Здоровье"
      Then "Клиника Здоровье" is published
      And the public partner count is 15

    @EARS-6
    Scenario: An organization with no role cannot be published
      Given the draft organization "Новая компания" holds no role
      When the administrator publishes "Новая компания"
      Then the publish is refused with a field error on the roles
      And "Новая компания" stays a draft

    @EARS-10
    Scenario: A look-alike organization is flagged but not blocked
      When the administrator starts a new organization and enters the title "фарма плюс"
      Then the form shows «Похожая организация уже есть: Фарма Плюс» with «Открыть» and «Всё равно создать»
      When the administrator chooses «Всё равно создать» and saves
      Then a second draft organization "фарма плюс" exists

    @EARS-3 @EARS-4
    Scenario: The administrator extends the role list and cannot retire a role still held
      When the administrator adds the role «Производитель оборудования» in «Роли организаций»
      Then «Производитель оборудования» is offered on every organization form
      When the administrator retires the role «Инвестор»
      Then the retirement is refused, listing "Фарма Плюс" as holding it
      And «Инвестор» stays active

    @EARS-5 @EARS-12
    Scenario: An organization whose name may not be shown is counted but never displayed
      Given the published organization "Скрытая Фарма" has «Показывать название публично» off
      And "Скрытая Фарма" is a partner of the project "Школа кардиологии"
      When a visitor reads the partners of "Школа кардиологии"
      Then "Скрытая Фарма" is not among them
      And the public partner count includes "Скрытая Фарма"

    @EARS-7 @EARS-8 @EARS-12
    Scenario: A retired organization leaves the site and comes back only after a new publish
      Given the public partner count is 15
      When the administrator chooses «Снять с публикации» on "Фарма Плюс"
      Then the impact dialog lists "Школа кардиологии" as losing its display
      When the administrator confirms
      Then "Фарма Плюс" is retired and absent from every public read
      And the public partner count is 14
      And the link between "Школа кардиологии" and "Фарма Плюс" is kept
      When the administrator chooses «Вернуть» on "Фарма Плюс"
      Then "Фарма Плюс" is a draft with its roles and links
      And the public partner count is still 14

    @EARS-13
    Scenario: A congress registrar cannot reach the registry
      Given a congress registrar is signed in to the admin
      When the registrar looks at the admin navigation
      Then the registrar's navigation has neither «Организации» nor «Роли организаций»
      And every organization and organization-role endpoint refuses the registrar

    @EARS-9 @EARS-14
    Scenario: The registry list is searched and filtered on a narrow screen
      Given the admin viewport is 390 px wide
      When the administrator filters «Организации» by the role «Клиническая площадка» and searches "здоровье"
      Then only "Клиника Здоровье" is listed
      And the page does not scroll horizontally

  Rule: A visitor meets the partners on the Academy

    Background:
      Given the published partner "Фарма Плюс" is the primary partner of the project "Школа кардиологии"

    @EARS-15 @EARS-16 @EARS-17 @EARS-19 @EARS-24 @journey
    Scenario: A visitor goes from a project to its partner
      Given a visitor is on the page of the project "Школа кардиологии"
      When the visitor opens "Фарма Плюс" in «Организации в проекте»
      Then the partner page of "Фарма Плюс" shows its name and the role «Инвестор»
      And its «Проекты» holds the card of "Школа кардиологии" without a partner line
      And the page ends with «Стать инвестором» leading to the page for investors

    @EARS-21 @EARS-22 @EARS-25 @journey
    Scenario: A visitor finds a partner by role and name
      Given the published organization "Клиника Здоровье" holds the role «Клиническая площадка»
      When the visitor opens «Партнёры» from the Academy menu
      And the visitor picks the role «Клиническая площадка» and searches "здоровье"
      Then only the card of "Клиника Здоровье" is shown
      When the visitor opens the card and goes back
      Then the picked role and the search are still there

    @EARS-15 @EARS-20 @EARS-21 @EARS-22 @rule @proof:unit @proof:api
    Scenario Outline: An organization that may not be shown looks like one that never existed
      Given the organization "Скрытая Фарма" is <state>
      When a visitor opens its partner page by a direct link
      Then the Academy not-found page is shown with nothing about "Скрытая Фарма"
      And "Скрытая Фарма" is not in the partners catalogue, its count or its search

      Examples:
        | state                          |
        | a draft                        |
        | retired                        |
        | published with its name hidden |
        | hidden from the catalogue      |

    @EARS-16 @EARS-17 @rule @proof:app-e2e
    Scenario: A partner known only by name and role has a finished page
      Given the published organization "Реабмед" has no logo, no description and no project
      When a visitor opens the partner page of "Реабмед"
      Then the header shows the name, its two-letter mark and the role
      And the page has no «Проекты» heading and no word about what is missing

    @EARS-18 @rule @proof:app-e2e
    Scenario: A failed section does not look like an absent one
      Given the projects of "Фарма Плюс" cannot be read
      When a visitor opens the partner page of "Фарма Плюс"
      Then the header is shown and the projects section says it could not be loaded
      When the projects can be read again and the visitor chooses «Повторить»
      Then the card of "Школа кардиологии" is shown

    @EARS-23 @rule @proof:app-e2e
    Scenario: A search with no match still leads on
      When a visitor searches the partners catalogue for "Фармкомм"
      Then the page says that there is no partner "Фармкомм" and offers «Сбросить всё»
      And «Стать инвестором» is still shown

    @EARS-26 @rule @proof:api
    Scenario: Hiding a name takes the page and the links down, allowing it brings them back
      Given a platform administrator is signed in to the admin with a second factor
      When the administrator switches off «Показывать название публично» for "Фарма Плюс"
      Then its partner page answers as not found
      And the card of "Школа кардиологии" names no partner
      When the administrator switches it on again
      Then the partner page of "Фарма Плюс" opens at the same address

    @EARS-27 @rule @proof:app-e2e
    Scenario: The partner pages work on a phone
      Given the viewport is 390 px wide
      When a visitor opens the partners catalogue and a partner page with a name of 160 characters
      Then neither page scrolls sideways and the name is shown in full

    @EARS-29 @EARS-31 @rule @proof:app-e2e @proof:api
    Scenario: A guest is not told about a partner's events
      Given "Фарма Плюс" is a partner of a past event with the speaker "Анна Петрова"
      And "Анна Петрова" takes part in no project of "Фарма Плюс"
      And the expert "Пётр Гущин" takes part in the project "Школа кардиологии"
      When a visitor who is not signed in opens the partner page of "Фарма Плюс"
      Then «Эксперты проектов» holds "Пётр Гущин" and not "Анна Петрова"
      And the page has no «Мероприятия» and no word about signing in to see more
      And no public answer about "Фарма Плюс" holds the event, its number or "Анна Петрова"

    @EARS-30 @EARS-31 @EARS-32 @rule @proof:app-e2e
    Scenario: A signed-in visitor sees a partner's events and their experts
      Given "Фарма Плюс" is a partner of a past event for doctors with the speaker "Анна Петрова"
      And the expert "Пётр Гущин" takes part in the project "Школа кардиологии"
      And the visitor is signed in
      When the visitor opens the partners catalogue
      Then the card of "Фарма Плюс" shows one project and one event
      When the visitor opens the card
      Then «Мероприятия» holds the event marked «Для врачей»
      And «Эксперты проектов и мероприятий» holds "Пётр Гущин" and "Анна Петрова", each once

    @EARS-33 @rule @proof:app-e2e
    Scenario: The administrator hides an organization from the partners catalogue and shows it again
      Given a platform administrator is signed in to the admin with a second factor
      When the administrator switches on «Скрыть из каталога партнёров» for "Фарма Плюс" and saves
      Then the partners catalogue, its count and its search do not have "Фарма Плюс"
      And its partner page answers as not found, for a signed-in visitor too
      And the project "Школа кардиологии" still names "Фарма Плюс"
      And the public partner count still includes "Фарма Плюс"
      When the administrator switches it off and saves
      Then the partner page of "Фарма Плюс" opens at the same address

    @EARS-24 @EARS-33 @EARS-34 @rule @proof:app-e2e
    Scenario: A partner hidden from the catalogue is named without a link
      Given "Фарма Плюс" is hidden from the partners catalogue and is a partner of an event
      When a signed-in visitor opens the project "Школа кардиологии" and the event page
      Then the project names "Фарма Плюс" in plain text
      And its tile in «Партнёры» on the event page is not a link

    @EARS-34 @rule @proof:app-e2e
    Scenario: A signed-in visitor opens a partner from an event page
      Given "Фарма Плюс" is a partner of an event
      And the visitor is signed in
      When the visitor opens the tile of "Фарма Плюс" in «Партнёры» on the event page
      Then the partner page of "Фарма Плюс" is shown

    @EARS-28 @rule @proof:app-e2e
    Scenario: The doctor storefront has no partner pages
      When a visitor requests the partners catalogue and a partner page on doctor.school
      Then both answer as a page that does not exist
