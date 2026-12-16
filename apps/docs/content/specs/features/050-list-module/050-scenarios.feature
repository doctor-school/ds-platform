@feature:050 @track:platform @host:both
Feature: 050 — One list module for both sites
  As a visitor of the Academy or of the doctor storefront
  I want every catalogue to be searched, filtered and opened further in the same way
  So that I find what I need among three records or among two hundred, and can send the result to a colleague

  @journey @EARS-1 @EARS-3 @EARS-5 @EARS-6 @EARS-7 @EARS-8 @EARS-12 @EARS-19
  Scenario: A visitor narrows a catalogue, opens a record and comes back to the same list
    Given 62 published experts, 30 of whom take part in the projects "Ортобиология" or "Школа кардиологии"
    When a visitor opens the experts catalogue
    Then the first 24 experts are shown with «Всего: 62 эксперта · показаны первые 24»
    When the visitor picks "Ортобиология" and "Школа кардиологии" in «Проект»
    Then 24 of the 30 experts are shown, and both projects stand as removable chips
    When the visitor presses «Показать ещё»
    Then all 30 experts are shown and «Показать ещё» is gone
    When the visitor opens an expert and returns with the browser's «назад»
    Then the same 30 experts and both chips are shown
    And the same address opened in a clean browser shows the same list

  @journey @EARS-5 @EARS-14 @EARS-3
  Scenario: A search that finds nobody explains itself and is cleared in one action
    Given 62 published experts and none called "Иваноо"
    When a visitor types "Иваноо" in «Имя»
    Then the page says «Эксперта «Иваноо» в каталоге нет» and keeps the bar
    When the visitor presses «Сбросить всё»
    Then the whole catalogue is shown and the address has no search in it

  @journey @EARS-15
  Scenario: A failed read is not an empty list
    Given the experts catalogue is searched for "петрова"
    And the next read of the list fails
    When the visitor reloads the page
    Then the page shows only «Не удалось загрузить экспертов» and «Повторить», without the bar
    And the address still carries the search
    When the read works again and the visitor presses «Повторить»
    Then the experts called "петрова" are shown and the search field says "петрова"

  @journey @EARS-20 @EARS-17
  Scenario: A visitor on a phone filters the projects
    Given public projects of all three stages with results of several kinds
    When a visitor opens the projects catalogue on a 390 px screen
    Then the search stands on the page and the facets are behind «Фильтры»
    When the visitor opens «Фильтры» and picks «Проект идёт» and the result "Подкаст"
    Then the sheet offers «Показать» with the number of running projects that produce a podcast
    When the visitor presses it
    Then those projects are shown and the button says «Фильтры (2)»

  @journey @EARS-22
  Scenario: A doctor finds a course in a large school
    Given a school with 22 published courses, two of which the signed-in doctor has started
    When the doctor opens the school
    Then the two started courses stand as cards under «Вы учитесь» and 10 of the other 20 as rows
    When the doctor types a word of the title of the 18th course in «Найти курс»
    Then that course is shown as a row, and the «Вы учитесь» cards have not changed
    When the doctor reloads the page
    Then the search and its result are the same

  @journey @EARS-23 @EARS-5
  Scenario: A visitor of the Academy finds an event by its title
    Given the Academy events page with upcoming events of several projects
    When a visitor types a word of one event's title in the search of the side panel
    Then the feed shows only the events with that word in the title
    When the visitor switches to the month view
    Then the month shows only the same events, and the search is still in the panel
    And the «Идёт сейчас» strip shows no live event without that word in the title

  @journey @EARS-24
  Scenario: A signed-in visitor finds a past event in «Мои события»
    Given a signed-in visitor of either site with 35 past events
    When the visitor opens «Записи» in «Мои события»
    Then the 10 most recent are shown, and the tab counts 35
    When the visitor types a word of the title of the oldest event
    Then that event is shown, and the tab still counts 35

  @rule @EARS-5 @proof:api
  Scenario Outline: The search forgives case, spaces, word order and «ё»
    Given the published expert "Семёнов Николай Васильевич"
    When the list is searched for "<text>"
    Then the expert is found

    Examples:
      | text               |
      | семенов            |
      | СЕМЁНОВ            |
      | николай   семёнов  |
      | васил сем          |

  @rule @EARS-5 @proof:api
  Scenario: A percent sign is an ordinary character
    Given no expert has "%" in the name
    When the list is searched for "%"
    Then nobody is found

  @rule @EARS-2 @EARS-6 @EARS-19
  Scenario: Values of one facet widen and different facets narrow
    Given the running project A with a podcast, the running project B with a course and the completed project C with a podcast
    When the projects are filtered by «Проект идёт» and the results "Подкаст" and "Курс"
    Then A and B are shown and C is not
    And the total is 2

  @rule @EARS-4
  Scenario: A facet appears with its first value
    Given no project has a published expert
    When a visitor opens the experts catalogue
    Then there is no «Проект» field
    When the first project gets a published expert
    Then the next visitor sees the «Проект» field with that project in it

  @rule @EARS-4
  Scenario: A picked value with no match left can still be removed
    Given "Ортобиология" is picked and the search leaves none of its experts
    When the visitor looks at the bar
    Then "Ортобиология" is still a chip that can be removed

  @rule @EARS-10 @EARS-23
  Scenario: One wrong value in a link does not drop the others
    Given a link to the doctor events with a malformed city and the format «Онлайн»
    When a doctor opens the link
    Then the events are filtered by «Онлайн»
    And nothing on the page comes from the malformed city

  @rule @EARS-10 @EARS-19 @proof:api
  Scenario: A hidden record in a link cannot be told from an unknown one
    Given the draft project "Черновик"
    When a link picks "Черновик" in the experts catalogue
    Then the answer is the same as for a project that never existed
    And the whole catalogue is shown

  @rule @EARS-8 @EARS-9
  Scenario: Typing does not fill the browser history
    Given a visitor came to the experts catalogue from the Academy home
    When the visitor types "петрова" and presses «назад»
    Then the Academy home is shown

  @rule @EARS-8
  Scenario: A new filter starts the list from its first length
    Given a visitor has opened the list to 48 experts
    When the visitor picks a project with 30 experts
    Then 24 experts are shown

  @rule @EARS-11
  Scenario: A filtered page names the plain page as canonical
    When the experts catalogue is opened with a search in the address
    Then its canonical address is the experts catalogue without the search

  @rule @EARS-13
  Scenario: A list with no record shows the page's own empty state
    Given there is no public project
    When a visitor opens the projects catalogue
    Then the page says that projects are being prepared
    And there is no search, facet, count or «Показать ещё»
    When the visitor opens the same catalogue from a link with a search in it
    Then the page is the same and does not say that nothing was found

  @rule @EARS-14 @EARS-19
  Scenario: The answer tells an empty list from a search without a match
    Given 12 public projects and none with "Иваноо" in the title or description
    When the projects are searched for "Иваноо"
    Then the total is 0 and the total of the whole list is 12

  @rule @EARS-12 @EARS-23
  Scenario: The events pages keep their own length
    Given more than 1000 past events, 1000 of them on the screen
    When a visitor looks at the end of «Прошедшие»
    Then «Показать ещё» is still offered

  @rule @EARS-16
  Scenario: The old list stays while the new one is read
    Given the read of the list is slow
    When the visitor picks a project
    Then the previous experts stay on the screen marked busy until the new ones arrive

  @rule @EARS-18
  Scenario: Focus is not lost
    Given a visitor works with the keyboard and 48 experts match
    When the visitor presses «Показать ещё» and the button disappears
    Then the focus is on the 25th expert
    When the visitor removes the last project chip
    Then the focus is on the «Проект» field

  @rule @EARS-21
  Scenario: The broadcasts of an expert are paged without a bar
    Given an expert with 40 past broadcasts
    When a visitor opens the expert's page
    Then the broadcasts are paged with «Показать ещё»
    And they have no search and no facets
