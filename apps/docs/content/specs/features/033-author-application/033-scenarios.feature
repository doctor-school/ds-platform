@feature:033 @track:academy @host:academy
Feature: 033 — Author application: the «Подать заявку» page and the shared application queue
  As an expert and as a platform administrator
  I want to apply under my one Doctor.School account and have every request land in one admin queue
  So that no application is lost and the team works them in one place

  Background:
    Given the personal-data consent of purpose "author-application-personal-data" has a current version
    And the team channel is configured
    And an active platform administrator

  @EARS-1 @EARS-2 @EARS-3 @journey @application-queue-journey
  Scenario: A guest opens the page from the home and meets the account gate
    Given a visitor is not signed in
    When the visitor activates «Экспертам → Подать заявку» on the Academy home
    Then the page «Подать заявку» opens under the heading «Заявка автора» with «Что будет дальше» and «Условия автора»
    And the account gate «Заявка отправляется под той же учётной записью, что у врача» is shown with one action «Войти / Регистрация»
    And no form field is shown
    And the page names no producer and links to no expert page

  @EARS-3 @EARS-4 @journey @application-queue-journey
  Scenario: After sign-in the expert returns to the form
    Given a visitor is not signed in on «Подать заявку»
    When the visitor signs in as "anna@example.test" through «Войти / Регистрация»
    Then the visitor is back on «Подать заявку»
    And the form shows «Отправите как Анна Крылова · anna@example.test»

  @EARS-4 @EARS-6 @EARS-7 @EARS-9 @EARS-11 @EARS-12 @journey @application-queue-journey
  Scenario: A signed-in expert sends an application
    Given the expert "anna@example.test" is signed in on «Подать заявку»
    When the expert fills «Тема» with "Ортобиология в амбулаторной практике"
    And chooses the specialty "Травматология и ортопедия" and the format «курс-сериал»
    And ticks the personal-data consent
    And taps «Отправить заявку»
    Then the page shows «Заявка отправлена»
    And one application of kind "author" with status "new" is stored with its consent record
    And the team channel receives one message with the kind, the time and the link to the application in the admin
    And that message names neither the topic nor the applicant
    And "anna@example.test" receives the email «Заявка получена» that names no topic

  @EARS-5 @journey @application-queue-journey
  Scenario: A missing topic is reported and the rest of the input is kept
    Given the expert "anna@example.test" is signed in on «Подать заявку»
    When the expert chooses the format «подкаст», ticks the consent, leaves «Тема» empty and taps «Отправить заявку»
    Then nothing is sent
    And «Тема» shows what to fix and receives focus
    And the format «подкаст» is still chosen

  @EARS-5 @EARS-6 @journey @application-queue-journey
  Scenario: The application cannot be sent without the consent
    Given the expert "anna@example.test" is signed in on «Подать заявку»
    When the expert fills the required fields, leaves the consent unticked and taps «Отправить заявку»
    Then nothing is sent
    And the consent row shows «Отметьте согласие — без него заявку не отправить.»

  @EARS-8 @EARS-7 @journey @application-queue-journey
  Scenario: A server failure keeps the input and a retry creates one application
    Given the expert "anna@example.test" is signed in on «Подать заявку» with the form filled
    And the server is unavailable
    When the expert taps «Отправить заявку»
    Then the page shows «Не удалось отправить — сервер недоступен. Введённое сохранено.»
    And every value is still in the form
    When the server is available again and the expert taps «Попробовать ещё раз»
    Then the page shows «Заявка отправлена»
    And exactly one application is stored for that submission

  @EARS-11 @journey @application-queue-journey
  Scenario: A failed team notification never loses the application
    Given the expert "anna@example.test" is signed in on «Подать заявку» with the form filled
    And the team channel refuses every message
    When the expert taps «Отправить заявку»
    Then the page shows «Заявка отправлена»
    And the application is stored
    And the admin list marks it «Команда не уведомлена»

  @EARS-11 @rule @proof:api
  Scenario: With no team channel configured the application is kept and marked
    Given the team channel is not configured
    And the expert "anna@example.test" is signed in on «Подать заявку» with the form filled
    When the expert taps «Отправить заявку»
    Then the page shows «Заявка отправлена»
    And the application is stored with its team notification "skipped"
    And the admin list marks it «Команда не уведомлена»

  @EARS-10 @journey @application-queue-journey
  Scenario: An expert with an application in work can send another one
    Given the expert "anna@example.test" has an application that is not closed
    When the expert opens «Подать заявку»
    Then the page shows «Ваша предыдущая заявка в работе. Новую можно отправить, если это другой проект.»
    And the form is available

  @EARS-13 @EARS-14 @EARS-15 @EARS-16 @EARS-17 @journey @application-queue-journey
  Scenario: An administrator works an application through to an outcome
    Given a platform administrator is signed in to the admin with a second factor
    And the expert "anna@example.test" has sent an application
    When the administrator opens «Заявки» and filters «Автор»
    Then the application is first in the list with its topic and status «Новая»
    When the administrator opens it
    Then the detail shows every field sent, the consent version and the account "anna@example.test"
    When the administrator takes it into review, adds the note "Позвонить во вторник" and closes it as «Принята»
    Then the application is closed with the outcome «Принята» attributed to the administrator
    And "anna@example.test" sees no note and no outcome on «Подать заявку»

  @EARS-15 @journey @application-queue-journey
  Scenario: A closed application cannot be reopened
    Given a platform administrator is signed in to the admin with a second factor
    And an application is closed as «Отклонена»
    When the administrator moves it to «На рассмотрении»
    Then the move is refused and the application stays closed

  @EARS-17 @journey @application-queue-journey
  Scenario: The queue is refused to anyone but a platform administrator with the second factor
    Given a staff member without the role "platform_admin" is signed in to the admin
    When the staff member opens «Заявки»
    Then access is refused

  @EARS-18 @EARS-19 @journey @application-queue-journey
  Scenario: Interim partnership requests are in the same queue
    Given the interim submissions directory holds 3 partnership records
    When the operator runs the partnership import twice
    Then 3 applications of kind "partnership" are stored
    And the second run reports 3 already present
    And no team notification is sent for them
    And the admin list shows no «Команда не уведомлена» mark on them

  @EARS-20 @journey @application-queue-journey
  Scenario: The applicant's personal data is erased on request
    Given a platform administrator is signed in to the admin with a second factor
    And the expert "anna@example.test" has a closed application
    When the administrator erases the applicant's personal data on it
    Then the application shows «Персональные данные стёрты» and keeps its kind, status and outcome
    And its notes read the erasure sentinel

  @EARS-23
  Scenario: An application nobody took up expires and is later erased
    Given an application of kind "partnership" with status "new" and no status change for one year
    When the daily purge runs
    Then the application is closed with the outcome «Истекла» and no acting administrator
    And one year after that closing the daily purge erases its personal data

  @EARS-24 @rule @proof:api
  Scenario: Erasing the applicant's account erases the applications
    Given the expert "anna@example.test" has one open and one closed application
    When the account of "anna@example.test" is erased
    Then both applications show «Персональные данные стёрты»

  @EARS-25 @rule @proof:api
  Scenario: The change audit never holds the application's content
    Given the expert "anna@example.test" has sent an application with the topic "Ортобиология в амбулаторной практике"
    And a platform administrator has added a note and erased the applicant's personal data
    Then no change-audit row of the application or its notes contains "Ортобиология в амбулаторной практике" or the note text

  @EARS-21 @journey @apply-not-ready-journey
  Scenario: «Пока не готовы?» leads to the projects
    Given the project "Ортобиология" is the first public project of the catalog
    When a visitor opens «Подать заявку»
    Then «Пока не готовы?» shows the card of "Ортобиология" and «Посмотреть проекты →» to the catalog

  @EARS-22 @journey @application-queue-journey
  Scenario: The page and the queue work on a phone
    Given the viewport is 390 px wide
    When a visitor opens «Подать заявку» and a platform administrator opens «Заявки»
    Then neither page scrolls horizontally
    And both pass the accessibility check
    When the expert "anna@example.test" signs in on «Подать заявку» and taps «Отправить заявку» with the form empty
    Then the form with its errors does not scroll horizontally and passes the accessibility check
    When the expert fills the form and taps «Отправить заявку»
    Then the confirmation does not scroll horizontally and passes the accessibility check
    When the administrator opens the application
    Then the application detail does not scroll horizontally and passes the accessibility check

  @EARS-2 @journey @application-queue-journey
  Scenario: The doctor storefront has no application page
    When a visitor opens "/apply" on doctor.school
    Then the doctor storefront not-found page is shown

  @EARS-26 @EARS-27 @rule @proof:api
  Scenario: One form on the landing creates the account and files the application
    Given the email "maria@example.test" has no account
    When a doctor sends the clinical-case form with that email, the consent ticked and a case text
    Then "maria@example.test" has one account without a password
    And one application of kind "clinical_case" and one consent of the current version belong to it
    And the answer carries a sign-in reference

  @EARS-26 @rule @proof:api
  Scenario: A refused clinical-case form leaves nothing behind
    When a doctor sends the clinical-case form without the consent, without a bot proof, with an unknown specialty or with a case longer than 2000 characters
    Then the form is refused
    And no account and no application are stored

  @EARS-27 @EARS-28 @rule @proof:api
  Scenario: A known email gets the same answer and keeps its profile
    Given the expert "anna@example.test" has an account
    When the clinical-case form is sent with "anna@example.test" and another name and phone
    Then the application belongs to the account of "anna@example.test"
    And that account is unchanged
    And the answer does not differ from the answer for a new email

  @EARS-29 @rule @proof:api
  Scenario: The consent version comes from the server
    When a doctor sends the clinical-case form with the consent ticked
    Then the stored consent has the purpose "author-application-personal-data" and the current document version
    And a form that names a version of its own is refused

  @EARS-30 @rule @proof:api
  Scenario: The clinical case is in the queue and nowhere else
    Given a doctor has sent a clinical case
    When a platform administrator filters «Заявки» by «Клинический случай» and opens it
    Then the detail shows the case, the typed contacts and the account
    And no email, change-audit row, log line or captured error contains the case text

  @EARS-31 @rule @proof:api
  Scenario: A support request of the old platform is in the queue without a consent
    Given a support request of the old platform with a number, a message and a typed phone is stored
    When a platform administrator filters «Заявки» by «Поддержка» and opens it
    Then the detail shows the number, the message and the typed contact, and no consent
    And the database refuses a request of this kind with a consent and one of another kind without it

  @EARS-32 @rule @proof:api
  Scenario: The daily purge leaves a support request, an erasure on request does not
    Given an open and a closed support request of 2024
    When the daily purge runs
    Then both requests are unchanged
    When a platform administrator erases the personal data of the closed one
    Then it shows «Персональные данные стёрты»
