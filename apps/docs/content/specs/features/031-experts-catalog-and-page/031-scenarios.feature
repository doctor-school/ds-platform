@feature:031 @track:academy @host:academy
Feature: 031 — Experts: the catalogue and the expert page
  As an expert or a partner visiting the Academy
  I want to see who makes it and what each person has done
  So that I can judge whom I would be working with

  @journey @EARS-1 @EARS-2 @EARS-3 @EARS-4 @EARS-5 @EARS-16
  Scenario: A visitor goes from a speaker's name to another recording of the same person
    Given a published expert who took part in two past Academy broadcasts and one past broadcast for doctors
    And a guest has opened the Academy event page of one of them
    When the guest presses the speaker's name
    Then the expert page opens showing "Прошедшие" with all three broadcasts, the most recent first
    And only the broadcast for doctors is marked «Для врачей»
    When the guest opens the other Academy broadcast
    Then its event page opens on the Academy showing "Запись"

  @journey @EARS-11 @EARS-12 @EARS-13 @EARS-17 @EARS-9
  Scenario: A visitor finds an expert by project and name
    Given 62 published experts, 5 of whom take part in the project "Ортобиология"
    When a guest chooses «Эксперты» in the menu of the Academy
    Then the catalogue opens showing "62 эксперта" in the header and the first 24 cards
    When the guest picks "Ортобиология" in «Проект»
    Then 5 cards are shown, each naming the project "Ортобиология"
    And the header still says «62 эксперта»
    When the guest types a part of the surname of one of them in «Имя» and opens the card
    Then the expert page opens showing "Эксперты" above the person's name
    When the guest returns with the browser's «назад»
    Then the same card and both chips are shown

  @journey @EARS-15
  Scenario: The people on the Academy home lead to their pages and to the catalogue
    Given more published experts than the home block shows
    When a guest presses a card in «Кто стоит за Doctor.School»
    Then the expert page opens showing "Эксперт Академии" and that person's name
    When the guest returns to the home and presses «Все N экспертов»
    Then the catalogue opens showing "Эксперты" and the number from the link

  @journey @EARS-14
  Scenario: A visitor whom nobody matched is still invited to join
    Given the catalogue is searched for a name that no expert has
    Then the page says that there is no such expert and shows «Здесь может быть ваше имя»
    When the guest presses «Присоединиться»
    Then the guest is on "/apply"

  @rule @EARS-1 @EARS-10 @proof:app-e2e @proof:api
  Scenario Outline: A person who is not public cannot be told from one who never existed
    Given the address of <expert>
    When a guest opens it
    Then the answer is the site's ordinary 404 page with status 404
    And neither the page nor its metadata names the person

    Examples:
      | expert                                   |
      | an expert who never existed              |
      | an expert whose card is a draft          |
      | an expert whose card is retired          |
      | an expert whose content has been removed |

  @rule @EARS-2 @EARS-4 @EARS-7 @proof:app-e2e
  Scenario: A page with only a name known looks finished
    Given a published expert with a name and nothing else, no broadcasts and no projects
    When a guest opens the expert page
    Then the header shows the initials and the name
    And there is no broadcasts section, no projects section, no empty label and no dash

  @rule @EARS-2 @EARS-11 @proof:app-e2e
  Scenario: The same text is not shown twice
    Given a published expert whose role and credentials are equal word for word
    When a guest opens the catalogue and then the expert page
    Then the text stands once on the card and once in the page header

  @rule @EARS-3 @EARS-4 @proof:api @proof:app-e2e
  Scenario: The broadcasts stand in three groups
    Given an expert with a congress on air for eight hours, two upcoming broadcasts and three past ones
    And the nearest upcoming broadcast has been cancelled
    And the expert moderates one of the past ones, at which another expert speaks
    When a guest opens the expert page
    Then the congress stands under «Сейчас»
    And both upcoming broadcasts stand under «Предстоящие», the nearest first and marked «Отменено», with no offer to register
    And three broadcasts stand under «Прошедшие», each once
    And no text says that the person spoke or moderated

  @rule @EARS-3 @proof:api
  Scenario: Hidden and cancelled broadcasts are not among the past ones
    Given an expert with one past broadcast, one draft, one retired broadcast and one cancelled broadcast whose start has passed
    When a guest opens the expert page
    Then only the past broadcast is shown

  @rule @EARS-4 @proof:app-e2e
  Scenario: Nothing is said about a recording that is not there
    Given an expert with two past broadcasts, only one of which has a recording
    When a guest opens the expert page
    Then the card of the one with a recording shows «Запись» and its length
    And the other card has no recording line, no «Без записи» and no button to watch

  @rule @EARS-5 @proof:unit @proof:app-e2e
  Scenario: A broadcast for doctors is opened on the doctors' site
    Given an expert with an upcoming broadcast for doctors and an upcoming Academy broadcast
    When a guest looks at the two cards on the expert page
    Then the card marked «Для врачей» links to the event on doctor.school
    And the other card links to the event on the Academy

  @rule @EARS-6 @proof:app-e2e
  Scenario: Only the past broadcasts are paged
    Given an expert with 12 past broadcasts and 6 upcoming ones
    When a guest opens the expert page
    Then 6 upcoming and 5 past broadcasts are shown with «Показаны 5 из 12»
    When the guest presses «Показать ещё» and reloads the page
    Then all 12 past and all 6 upcoming broadcasts are shown and the button is gone

  @rule @EARS-7 @proof:app-e2e @proof:api
  Scenario: Every project names the person's role in it
    Given an expert who curates one public project and is a member of another that declares the outputs "курс" and "клуб"
    And the expert is a member of a draft project
    When a guest opens the expert page
    Then the two public projects are shown, one with «Куратор» and one with «Участник» and its outputs
    And each of them links to its project page

  @rule @EARS-7 @proof:unit @proof:app-e2e
  Scenario: One project has a plain heading
    Given an expert who takes part in exactly one public project
    When a guest opens the expert page
    Then the section is headed «Участие в проектах», without «роль в каждом своя»

  @rule @EARS-9 @proof:unit @proof:app-e2e
  Scenario Outline: The closing block names projects only when there are some
    Given the catalogue is open and <projects>
    When a guest opens an expert page
    Then the closing block reads "<text>" and offers «Все эксперты»

    Examples:
      | projects                                        | text                                            |
      | no public project has a published expert        | Другие эксперты Академии и их эфиры.            |
      | one public project has a published expert       | Другие эксперты Академии, их эфиры и проекты.   |

  @rule @EARS-8 @proof:app-e2e
  Scenario: A failed section is not an empty one
    Given an expert with broadcasts and projects
    And the read of the broadcasts fails
    When a guest opens the expert page
    Then the person and the projects are shown, and the page says «Не удалось загрузить эфиры»
    When the read works again and the guest presses «Повторить»
    Then the broadcasts are shown in their place

  @rule @EARS-10 @proof:unit @proof:app-e2e
  Scenario: The metadata holds only what is known
    Given a published expert with a role and a photo and without an affiliation
    When the expert page is served
    Then its title, description, canonical address, Open Graph and structured data name the person and the role
    And they hold neither an affiliation nor the address of the photo

  @rule @EARS-12 @proof:unit @proof:app-e2e
  Scenario: Without projects to choose from there is no project field
    Given published experts, none of whom takes part in a public project
    When a guest opens the catalogue
    Then the search by name is shown and the field «Проект» is not

  @rule @EARS-14 @proof:unit @proof:app-e2e
  Scenario: An empty catalogue invites the first experts
    Given no published expert
    When a guest opens the catalogue
    Then the page says «Сообщество Академии только собирается» and offers «Присоединиться»
    And there is no search

  @rule @EARS-18 @proof:api
  Scenario: Retiring a card takes the person off the site, and publishing again returns them
    Given a published expert shown in the catalogue, on the home and as a speaker on an event page
    When an operator retires the card
    Then on the next read the person is in none of these places, the number is one less, and the address answers 404
    When the operator restores the card
    Then the address still answers 404
    When the operator publishes the card again
    Then the same address shows the person again

  @rule @EARS-19 @proof:app-e2e
  Scenario Outline: Both pages work on a phone and from the keyboard
    Given a screen 390 px wide
    When a visitor goes through <page> with the keyboard only
    Then every card is one stop named by its content, and nothing scrolls sideways
    And the page passes the accessibility check in both themes

    Examples:
      | page            |
      | the catalogue   |
      | an expert page  |

  @rule @EARS-5 @EARS-7 @EARS-9 @EARS-16 @EARS-20 @proof:app-e2e
  Scenario: The doctors' site has the expert page and no catalogue
    Given a published expert who speaks at a broadcast for doctors and takes part in a public project
    When a guest opens that event on doctor.school and presses the speaker's name
    Then the expert's page opens on doctor.school, with neither the breadcrumb «Эксперты» nor the closing block
    And the broadcast for doctors links to its event page on doctor.school
    And the project links to its page on the Academy
    And the address of an expert who is not public and the address of the catalogue answer 404 on doctor.school
