# 024 — The course path, lesson steps and the rules constructor — scenarios
# Tags map every scenario to the flat EARS clauses in 024-requirements-en.md.
# This is a user-facing spec: doctor, guest and admin journeys run through Playwright BDD
# against apps/doctor / apps/admin -> NestJS -> Postgres. Catalog, resolver and evaluator
# assertions without a visual surface run in Vitest (packages/learning, apps/api e2e).

@feature:024 @track:doctor @host:doctor
Feature: 024 — A doctor walks one course path of steps whose rules are settings
  As a doctor on doctor.school and in the mobile app
  I want one continuous path through the course, one screen per step, and rules I can read
  So that I always know where I am and what counts, and nothing I did is lost when rules change

  Background:
    Given the published school "ortho" of the direction "Травматология и ортопедия"
    And the published course "ortho-basic" titled "Ортобиология. Базовый" of the school "ortho" with one module "Суставы и хрящ"
    And the course has the preset «Путь (Duolingo)» applied
    And lesson 1 of the module has the steps video "Тест Лахмана" of 12 minutes, download "Сроки восстановления" of 3 minutes and the exit test "Тест по уроку 1"
    And lesson 2 of the module has the steps video "Разрыв ПКС у бегуньи" of 10 minutes and the exit test "Тест по уроку 2"

  @EARS-1 @EARS-2 @EARS-3 @EARS-5 @EARS-6 @EARS-7 @EARS-9 @EARS-11 @EARS-13 @EARS-14 @EARS-26 @learning-doctor-journeys @journey
  Scenario: A doctor who has not started sees the course as one path of steps with computed states
    Given a doctor is signed in on the doctor storefront
    And the doctor has done no step of the course
    When the doctor opens "/courses/ortho-basic"
    Then the path shows the section "Суставы и хрящ" with lesson 1 of 3 steps and lesson 2 of 2 steps, a club node and the document node
    And no step is marked «Вы здесь»
    And the band reads «2 урока и клуб» with «Начать курс» opening the step "Тест Лахмана"
    And the step "Тест Лахмана" is open
    And the step "Разрыв ПКС у бегуньи" is locked
    And exactly one step on the path carries «Откроется после предыдущего шага», the first locked step
    When the doctor selects the step "Разрыв ПКС у бегуньи"
    Then its summary names «Шаг откроется, когда будут пройдены предыдущие.»
    And no text on the page contains «бесплатно» or «проект»

  @EARS-14 @EARS-11 @learning-doctor-journeys @journey
  Scenario: A doctor in progress sees one «Вы здесь» and continues from it
    Given a doctor is signed in on the doctor storefront
    And the doctor has done lesson 1
    When the doctor opens "/courses/ortho-basic"
    Then lesson 1 is done on the path
    And the step "Разрыв ПКС у бегуньи" is the only step marked «Вы здесь»
    And the progress band reads «Пройдено 3 шага из 5» with its bar at 60 %
    And exactly one step on the path carries «Откроется после предыдущего шага», the first locked step
    When the doctor chooses «Продолжить — урок 2»
    Then the step "Разрыв ПКС у бегуньи" is selected and its summary offers «Продолжить»

  @EARS-14 @EARS-22 @learning-guest-journeys @journey
  Scenario: A guest sees the path with plain steps and opens a step through registration
    Given a visitor who is not signed in
    When the visitor opens "/courses/ortho-basic"
    Then every step on the path is plain, with no state word and no locked reason
    And no step is marked «Вы здесь»
    When the visitor selects the step "Тест Лахмана"
    Then its summary offers «Открыть», which leads to registration and back to the course path

  @EARS-10 @EARS-11 @EARS-12 @EARS-15 @EARS-16 @EARS-17 @EARS-18 @EARS-19 @EARS-32 @EARS-33 @EARS-34 @learning-doctor-journeys @journey
  Scenario: A doctor completes a lesson step by step through a mixed-format test and the next lesson opens
    Given a doctor is signed in on the doctor storefront
    And "Тест по уроку 1" has 10 questions mixing the formats choice, multi, statement, order, match and image-choice
    When the doctor opens the step "Тест Лахмана"
    Then the step screen reads «Урок 1 · 3 шага» and «Шаг засчитывается, когда видео просмотрено на 100 %»
    And the lesson completion line reads «Урок засчитывается, когда пройдены все шаги и тест сдан не ниже 80 %»
    When the doctor watches the video to the end
    And opens the download "Сроки восстановления" with «Скачать»
    And starts "Тест по уроку 1"
    Then each question shows its context line, its text and the controls of its format, with nothing marked correct
    When the doctor answers every question, the order question with the keyboard, getting one question wrong, and submits
    Then the result reads «Тест сдан: 90 % при пороге 80 %»
    And every question of the result shows the doctor's answer, the correct answer and its explanation
    And lesson 1 is done on the path
    And the step "Разрыв ПКС у бегуньи" is marked «Вы здесь»
    And feature 025 has received one "lesson.completed" fact for lesson 1 with mode "online"

  @EARS-18 @EARS-19 @learning-doctor-journeys
  Scenario: A failed test keeps the steps done and offers the corrective material
    Given a doctor is signed in on the doctor storefront
    And the doctor has done the video and the download of lesson 1
    And question 2 of "Тест по уроку 1" carries the corrective step "Разбор пациента"
    When the doctor answers "Тест по уроку 1" with a score of 60 %, getting question 2 wrong
    Then the result reads «Тест не сдан: 60 % при пороге 80 %. Пройденные шаги сохранены.»
    And every question of the result shows its explanation, the right ones too
    And «Разбор по этой ошибке» with «Посмотреть разбор» is offered for question 2 only
    And lesson 1 is not done on the path
    And feature 025 has received no fact for lesson 1

  @EARS-19 @rule @proof:api @proof:app-e2e
  Scenario: An entry test that does not count toward the lesson shows the score only
    Given a lesson opens with an entry test that the rules require but do not count
    When a doctor submits the entry test
    Then the result reads «Ответы приняты» and «Входной тест: N %.» with no pass mark
    And the result shows no verdict, no answer, no correct answer, no explanation and no corrective step, and the server returns none
    And the result reads «Урок открыт — дальше по шагам, начиная с микролекции. Результат входного теста не влияет на зачёт урока.»

  @EARS-33 @EARS-18 @rule
  Scenario Outline: A question is right only as a whole, by its format
    Given a doctor has started an attempt of a test with one <format> question
    When the doctor submits the answer <answer>
    Then the question is graded <grade>

    Examples:
      | format       | answer                                                     | grade |
      | choice       | the correct option                                         | right |
      | choice       | another option                                             | wrong |
      | image-choice | the correct option                                         | right |
      | multi        | exactly the correct options                                | right |
      | multi        | the correct options but one                                | wrong |
      | multi        | the correct options and one more                           | wrong |
      | statement    | the statement's truth value                                | right |
      | statement    | the opposite of the statement's truth value                | wrong |
      | order        | every item in the author's order                           | right |
      | order        | the author's order with two items swapped                  | wrong |
      | match        | every left item with its own right item                    | right |
      | match        | every left item with its own right item but two swapped    | wrong |
      | choice       | no answer                                                  | wrong |

  @EARS-33 @EARS-19 @rule
  Scenario: An attempt payload carries no correct answer of any format
    Given a test with one question of each of the six formats
    When a doctor starts an attempt
    Then no option carries a correct flag and the statement carries no truth value
    And the order items are served in an order that is never the correct one
    And the match left items are in the author's order and the right items are shuffled
    And every served id is new to the attempt and no right item's id equals or derives from its left item's id
    And no question carries its explanation
    When the doctor submits a "multi" answer naming an option of another question
    Then the submit is refused with "LEARNING_ANSWER_INVALID" and a field error, and no attempt fact is stored

  @EARS-32 @EARS-28 @rule
  Scenario Outline: A question failing its format's validation is refused on write
    Given a staff member composes "Тест по уроку 1" in apps/admin
    When the staff member saves a <format> question with <defect>
    Then the save is refused with a field error on <field>
    And nothing in the test has changed

    Examples:
      | format       | defect                                  | field         |
      | choice       | two options marked correct              | options       |
      | choice       | one option                              | options       |
      | multi        | no option marked correct                | options       |
      | multi        | eleven options                          | options       |
      | statement    | no truth value                          | statementTrue |
      | order        | two equal items                         | items         |
      | order        | two items                               | items         |
      | match        | three pairs, two with the same right    | pairs         |
      | match        | two pairs                               | pairs         |

  @EARS-4 @EARS-32 @rule
  Scenario: A lesson with an image-choice question missing its image cannot be published
    Given a staff member saves an image-choice question in "Тест по уроку 1" without its image
    Then the question is saved
    When the staff member publishes the lesson
    Then the publish is refused with "PUBLISH_REQUIREMENTS_NOT_MET" naming that question's image
    When the staff member uploads the image with its alt text and publishes the lesson
    Then the lesson is published

  @EARS-32 @EARS-33 @rule
  Scenario: A question stored before the formats reads and grades as a single choice
    Given a question of "Тест по уроку 1" stored with no format and one correct option
    When a doctor starts and submits an attempt choosing that option
    Then the question is served as "choice" and graded right

  @EARS-8 @EARS-18
  Scenario: Attempts beyond the limit are refused with the next opening instant
    Given the lesson 1 test settings are 2 attempts with a pause of 60 minutes
    And a doctor has failed "Тест по уроку 1" twice
    When the doctor starts "Тест по уроку 1" again
    Then the start is refused with "LEARNING_ATTEMPT_UNAVAILABLE" naming when the next attempt opens

  @EARS-20 @learning-doctor-journeys @journey
  Scenario: A doctor who knows the material tests out to a later lesson
    Given a doctor is signed in on the doctor storefront
    And lesson 2 has a test-out test with the threshold 80 %
    When the doctor chooses «Перейти сюда — сдать тест по пропущенному» on lesson 2
    Then the summary of lesson 2 shows «Досрочная сдача»
    When the doctor chooses «Начать досрочную сдачу»
    And answers the test-out test with a score of 90 %
    Then the result reads «Урок 2 засчитан» and «Досрочная сдача: 90 % при пороге 80 %.»
    And lessons 1 and 2 are done on the path
    And no step is marked «Вы здесь»
    And the summary of lesson 2 shows «Засчитан досрочно»

  @EARS-20 @rule @proof:app-e2e @proof:api
  Scenario: A failed test-out changes nothing
    Given a doctor is signed in on the doctor storefront
    And lesson 2 has a test-out test with the threshold 80 % and a pause of 60 minutes after a failed test-out
    When the doctor answers the test-out test of lesson 2 with a score of 50 %
    Then the result reads «Досрочная сдача: 50 % при пороге 80 %.» and «Досрочная сдача не засчитана — на пути ничего не изменилось.»
    And the screen shows «Следующая попытка досрочной сдачи — через 60 минут.» and offers «Продолжить с урока 1, шаг 1»
    And lessons 1 and 2 are not done on the path
    And the doctor stays at the step "Тест Лахмана"

  @EARS-9 @EARS-20 @rule @proof:api
  Scenario: «ДПО / аккредитация» offers no test-out unless the course overrides it
    Given the course "ortho-basic" has the preset «ДПО / аккредитация» applied
    And lesson 2 has a test-out test with the threshold 80 %
    When a signed-in doctor opens "/courses/ortho-basic"
    Then no node offers «Перейти сюда — сдать тест по пропущенному»
    When the course overrides "test-out allowed" to yes
    Then lesson 2 offers «Перейти сюда — сдать тест по пропущенному»

  @EARS-21 @learning-doctor-journeys
  Scenario: A doctor repeats a done lesson without losing the completion
    Given a doctor is signed in on the doctor storefront
    And the doctor has done lesson 1
    When the doctor chooses «Повторить» on lesson 1 and fails its test
    Then lesson 1 stays done on the path
    And feature 025 has received one "lesson.completed" fact for lesson 1

  @EARS-21 @rule
  Scenario: A done lesson is only read while repeat is not allowed
    Given the course "ortho-basic" overrides "repeat allowed" to no
    And a signed-in doctor has done lesson 1, and no unfinished item reads its steps
    When the doctor selects the video step of lesson 1 on the path
    Then the summary offers «Открыть» and not «Повторить»
    When the doctor watches that video again
    Then the fact is answered "not-recorded" with the stored progress and no fact is stored
    When the doctor opens the test of lesson 1
    Then its result is shown with neither «Начать тест» nor «Повторить тест»
    And starting an attempt answers 409 "LEARNING_ATTEMPT_UNAVAILABLE"
    When the course's completion rule starts to read the result of that test
    Then the doctor may take the test again

  @EARS-21 @EARS-37 @EARS-39 @rule
  Scenario: The other opinion of a done series is recorded while repeat is not allowed
    Given the course "ortho-basic" overrides "repeat allowed" to no
    And a signed-in doctor has done a lesson whose series they watched with one opinion
    When the doctor chooses the other opinion and watches it to its end
    Then the choice and the positions are answered "recorded"
    And the closing screen shows both opinions watched and the step counted
    When the doctor watches that opinion again
    Then the facts are answered "not-recorded" with 100 % watched

  @EARS-22 @EARS-10 @learning-guest-journeys
  Scenario: A guest sees the lesson and the honest registration gate
    Given a visitor who is not signed in
    When the visitor opens the step "Тест Лахмана" of "/courses/ortho-basic"
    Then the lesson description, the list of steps with durations and the teaser are shown
    And the step shows «Чтобы пройти урок, нужна регистрация. Вернём вас сюда.»
    And the step payload read answers 401
    When the visitor registers from the gate
    Then the doctor lands on the step "Тест Лахмана" showing «Смотреть видео»

  @EARS-10
  Scenario: A fact for a locked step is refused and a replay is a duplicate
    Given a doctor is signed in on the doctor storefront
    When the doctor's client reports progress on "Разрыв ПКС у бегуньи"
    Then the report is refused with "LEARNING_STEP_LOCKED" and nothing is stored
    When the doctor's client reports the same progress event on "Тест Лахмана" twice
    Then one fact is stored

  @EARS-16 @EARS-23 @learning-doctor-journeys
  Scenario: A partner's material is labelled and its feedback reaches the staff
    Given lesson 1 has the partner download "Протокол реабилитации" of the published organisation "Партнёр А"
    And a doctor is signed in on the doctor storefront
    When the doctor opens the step "Протокол реабилитации"
    Then the step reads «Партнёрский материал · Партнёр А»
    And the feedback form says it is read by Doctor.School staff and reaches the partner only as an anonymised aggregate
    When the doctor sends feedback "Полезная схема" on the step
    And rates lesson 1 with 4 stars
    Then the lesson composition screen of lesson 1 in the admin lists the feedback "Полезная схема"

  @EARS-10 @rule @proof:api
  Scenario: A microlearning step and a clinical case count by their own definitions
    Given lesson 1 also has a microlearning step of 5 cards and a clinical case with a question
    And a doctor is signed in on the doctor storefront
    When the doctor views every card with «Следующая карточка»
    And goes on to the clinical case
    And answers the case's question
    And reaches the end of the clinical case
    Then each of the two steps is done on the path

  @EARS-4 @EARS-28 @learning-admin-journeys
  Scenario: A staff member composes a lesson and cannot publish it incomplete
    Given a staff member who may edit the course is signed in to the admin with a second factor
    When the staff member creates lesson 3 "Тендинопатия ахиллова сухожилия" in "Суставы и хрящ"
    And adds a video step and a download step
    And publishes lesson 3
    Then the publish is refused naming the missing exit test
    When the staff member adds the exit test with two questions and publishes lesson 3
    Then lesson 3 is on the doctor's path of "ortho-basic"

  @EARS-4 @EARS-6 @EARS-8
  Scenario: With the exit test switched off a lesson publishes and completes without one
    Given the setting "exit test required" is overridden to off on lesson 3 of "Суставы и хрящ"
    And lesson 3 has a video step and a download step and no exit test
    When a staff member publishes lesson 3
    Then lesson 3 is on the doctor's path of "ortho-basic"
    When a doctor views both steps of lesson 3
    Then lesson 3 is done on the path

  @EARS-4 @EARS-13
  Scenario: An unpublished lesson leaves the doctor's path and keeps the facts
    Given a doctor has done the video of lesson 2
    When a staff member unpublishes lesson 2
    Then the path of "ortho-basic" shows no lesson 2
    And the doctor's fact for the video of lesson 2 is still stored

  @EARS-5 @EARS-9 @EARS-29 @learning-admin-journeys
  Scenario: A preset applies in one action and a module override wins
    Given a staff member who may edit the draft course "ortho-draft" is signed in to the admin with a second factor
    When the staff member applies «ДПО / аккредитация» to "ortho-draft"
    And overrides the order of its first module to free
    Then the rules of the first module show "order" as «Задано здесь»
    And the rules of the second module show "order" as «Унаследовано от: курс» with the preset «ДПО / аккредитация»
    And the threshold of every lesson shows 80 %

  @EARS-6 @EARS-29
  Scenario: A completion rule outside its scope is refused
    Given a staff member who may edit the draft course "ortho-draft" is signed in to the admin with a second factor
    When the staff member sets a lesson's completion to «N из M» with N greater than its conditions
    Then the rule is refused with a field error and nothing changes

  @EARS-30
  Scenario: Rules of a published course need the learning-rules role
    Given a staff member who may edit the course but has no «Редактор правил обучения» role
    When the staff member changes the threshold of lesson 1 of "ortho-basic"
    Then the change is refused and nothing changes

  @EARS-31 @EARS-24 @EARS-11 @EARS-17 @learning-admin-journeys
  Scenario: A rule change on a live course shows the impact and keeps earned completions
    Given a doctor passed "Тест по уроку 1" with 82 %
    And a staff member with the role «Редактор правил обучения» is signed in to the admin with a second factor
    When the staff member raises the threshold of lesson 1 to 85 %
    Then the change dialog shows 1 doctor whose status would change and «Сохранить заработанные зачёты» chosen
    When the staff member confirms the change
    Then lesson 1 stays done for the doctor
    And the lesson completion line reads «Урок засчитывается, когда пройдены все шаги и тест сдан не ниже 85 %»
    And one change-audit row names the staff member

  @EARS-31 @EARS-24
  Scenario: A rule change that requires completions again tells the doctor why
    Given a doctor passed "Тест по уроку 1" with 82 %
    And a staff member with the role «Редактор правил обучения» is signed in to the admin with a second factor
    When the staff member raises the threshold of lesson 1 to 85 % choosing «Потребовать заново»
    Then lesson 1 is not done for the doctor
    And lesson 1 shows the reason that its test threshold became 85 %
    And the doctor's attempt with 82 % is still stored

  @EARS-12
  Scenario: A module completion reaches 025 once
    Given the course "ortho-basic" has club in completion switched on
    And a doctor has done every lesson of "Суставы и хрящ" and attended its club
    Then feature 025 has received one "module.completed" fact for "Суставы и хрящ" with mode "online"

  @EARS-25 @learning-phone
  Scenario: The path and every step type work on a phone and pass axe
    Given a doctor is signed in on the doctor storefront at a 390 px viewport
    When the doctor opens "/courses/ortho-basic" and each step type
    Then no page scrolls horizontally and every control is keyboard-reachable
    And each page passes the playwright-axe gate

  @EARS-27
  Scenario: The Academy has no course path
    When a visitor opens "/courses/ortho-basic" on the Academy host
    Then the Academy not-found page is shown

  @EARS-35 @EARS-37 @EARS-38 @EARS-39 @EARS-43 @learning-doctor-journeys @journey
  Scenario: A doctor plays an interactive series, picks an opinion and the step counts at its end
    Given lesson 1 of "ortho-basic" has after its video the interactive series "Частичный разрыв ПКС: две тактики" with an intro, the choice «Кто прав?» and the options «Стандартный подход» and «Регенеративный подход»
    And a doctor is signed in on the doctor storefront and has done the video of lesson 1
    When the doctor opens the step "Частичный разрыв ПКС: две тактики"
    Then the series plays inside the lesson step with the player labelled «Вступление»
    And the step shows no «Пропустить»
    When the intro ends
    Then the choice «Кто прав?» opens over the paused frame with both options, each with the expert's photo, name and approach
    When the doctor picks «Регенеративный подход» and watches that branch to its end
    Then the closing screen shows «Шаг засчитан», the branch «Регенеративный подход» as «Просмотрено» and «Посмотреть другое мнение»
    And the step is done on the lesson's step strip
    And the step read names «Регенеративный подход» as the branch chosen first

  @EARS-38 @EARS-39 @rule
  Scenario: The intro alone and a branch short of the end do not count
    Given lesson 1 of "ortho-basic" has the interactive series "Частичный разрыв ПКС: две тактики"
    And a doctor is signed in on the doctor storefront
    When the doctor seeks the intro to its end
    Then the choice opens
    When the doctor watches the branch «Стандартный подход» to 95 %
    Then the step is not done
    And the step's completion line reads «Шаг засчитывается, когда одно из мнений досмотрено до конца»

  @EARS-40 @EARS-37 @learning-doctor-journeys @journey
  Scenario: A doctor leaves a branch half-way and later continues it from the same moment
    Given lesson 1 of "ortho-basic" has the interactive series "Частичный разрыв ПКС: две тактики"
    And a doctor is signed in on the doctor storefront
    And the doctor has picked «Стандартный подход» and watched it to 02:40
    When the doctor leaves the step through the lesson's step strip
    Then the step is not done
    When the doctor opens the step "Частичный разрыв ПКС: две тактики" again
    Then the closing screen shows «Шаг пока не засчитан», «Вы остановились на 02:40» with the expert's name in the nominative and «Стандартный подход», and «Продолжить с 02:40»
    When the doctor chooses «Продолжить с 02:40»
    Then the branch «Стандартный подход» plays from 02:40
    When the branch ends
    Then the closing screen shows «Шаг засчитан»

  @EARS-41 @rule
  Scenario: Full screen and «Свернуть» keep the part and the moment
    Given lesson 1 of "ortho-basic" has the interactive series "Частичный разрыв ПКС: две тактики"
    And a doctor is signed in on the doctor storefront and is watching the branch «Стандартный подход» at 01:10
    When the doctor activates «На весь экран»
    Then the same branch shows full screen at 01:10 with «Свернуть» and the kicker «Урок 1 · шаг 2 из 4 · Серия»
    And the address of the page is unchanged
    When the doctor activates «Свернуть»
    Then the lesson step shows the same branch still playing from the moment it was collapsed
    And no fact was recorded by either switch

  @EARS-40 @EARS-21 @rule
  Scenario: A done series replays from the intro and offers every opinion
    Given lesson 1 of "ortho-basic" has the interactive series "Частичный разрыв ПКС: две тактики"
    And a doctor is signed in on the doctor storefront and the series step is done by the branch «Регенеративный подход»
    When the doctor opens the step again
    Then the series plays from the intro
    And at the choice both «Стандартный подход» and «Регенеративный подход» can be picked
    And the step stays done whatever the doctor watches

  @EARS-37 @rule
  Scenario: A position on an opinion the doctor did not choose is refused
    Given lesson 1 of "ortho-basic" has the interactive series "Частичный разрыв ПКС: две тактики"
    And a doctor is signed in and has chosen no branch of it
    When the doctor's client reports a position on the branch «Стандартный подход»
    Then the report is refused with "422 LEARNING_SERIES_PART_INVALID" and nothing is stored
    When the doctor's client reports a choice of the intro or of a part of another step
    Then the report is refused with "422 LEARNING_SERIES_PART_INVALID" and nothing is stored

  @EARS-43 @EARS-22 @rule
  Scenario: The mobile app reads the same series and a guest reads none of it
    Given lesson 1 of "ortho-basic" has the interactive series "Частичный разрыв ПКС: две тактики"
    And a doctor has watched the branch «Стандартный подход» to 02:40 on the website
    When the doctor's mobile app reads the step
    Then the answer carries the intro and both options with their sources, each option's expert name and signed photo from the expert registry, the choice heading and prompt, and the branch «Стандартный подход» chosen first at 02:40
    When a guest reads the step
    Then the read is refused with "401" and no part is served

  @EARS-35 @EARS-36 @EARS-42 @learning-admin-journeys @journey
  Scenario: A staff member authors an interactive series and publishes it once it is complete
    Given a staff member who may edit the draft course "ortho-draft" is signed in to the admin with a second factor
    When the staff member adds an interactive-series step with the intro's source, the heading «Кто прав?», a prompt line and two options, each with an expert picked from the expert registry and an approach
    Then adding a fifth option or removing one of two is unavailable
    And each option shows its expert's name and photo from the registry
    When the staff member publishes the lesson while the second option's expert has no photo in the registry
    Then publishing is refused with "409 PUBLISH_REQUIREMENTS_NOT_MET" naming the expert photo of the second option
    When the staff member picks for the second option an expert with a photo, sets its branch source and publishes
    Then the lesson is published
    And the preview renders the series inside the lesson step

  @EARS-35 @rule
  Scenario: A series with one option or with five is refused on write
    Given a staff member who may edit the draft course "ortho-draft" is signed in to the admin with a second factor
    When the staff member saves an interactive-series step with one option
    Then the write is refused with a field error on the options and nothing changes
    When the staff member saves an interactive-series step with five options
    Then the write is refused with a field error on the options and nothing changes

  @EARS-39 @rule
  Scenario: With two or more opinions left the closing screen reopens the choice
    Given lesson 1 of "ortho-basic" has the interactive series "Три тактики" with three options
    And a doctor is signed in on the doctor storefront and has watched one branch of it to its end
    When the closing screen shows
    Then it offers «Выбрать другое мнение» and no «Посмотреть другое мнение»
    When the doctor chooses «Выбрать другое мнение»
    Then the choice opens with the watched option marked
    When the doctor watches a second branch to its end
    Then the closing screen offers «Посмотреть другое мнение», which plays the one option left

  @EARS-40 @rule
  Scenario: A not-done series with nothing chosen starts from the intro
    Given lesson 1 of "ortho-basic" has the interactive series "Частичный разрыв ПКС: две тактики"
    And a doctor is signed in on the doctor storefront and left the step during the intro at 01:24 without choosing
    When the doctor opens the step again
    Then the series plays from the start of the intro

  @EARS-35 @EARS-42 @rule
  Scenario: Removing an option from a published series is refused, editing it is not
    Given lesson 1 of "ortho-basic" is published with the interactive series "Частичный разрыв ПКС: две тактики"
    And a doctor has done the series step by the branch «Стандартный подход» only
    And a staff member who may edit the course "ortho-basic" is signed in to the admin with a second factor
    When the staff member saves the series without the option «Стандартный подход»
    Then the write is refused with "409 LEARNING_SERIES_OPTION_REMOVAL_REFUSED" naming the option «Стандартный подход» and nothing changes
    And the series step stays done for the doctor
    When the staff member edits the approach line of «Стандартный подход» and saves
    Then the write is accepted

  @EARS-35 @EARS-37 @rule
  Scenario: An option of an unpublished series that a doctor has played cannot be removed
    Given lesson 1 of "ortho-basic" holds the interactive series "Частичный разрыв ПКС: две тактики" and was unpublished after a doctor picked «Стандартный подход»
    And a staff member who may edit the course "ortho-basic" is signed in to the admin with a second factor
    When the staff member saves the series without the option «Стандартный подход»
    Then the write is refused with "409 LEARNING_SERIES_OPTION_REMOVAL_REFUSED" and nothing changes

  @EARS-35 @rule
  Scenario: A draft series nobody has played adds and removes options freely
    Given a staff member who may edit the draft course "ortho-draft" is signed in to the admin with a second factor
    And the draft course holds an interactive-series step with three options and no doctor's fact
    When the staff member removes the third option and saves
    Then the write is accepted and the step has two options
    When the staff member adds an option with an expert from the registry and saves
    Then the write is accepted and the step has three options

  @EARS-35 @rule
  Scenario: An option naming an expert outside the registry is refused
    Given a staff member who may edit the draft course "ortho-draft" is signed in to the admin with a second factor
    When the staff member saves an interactive-series option with an expert id that is unknown or retired in the expert registry
    Then the write is refused with a field error on that option's expert and nothing changes

  @EARS-4 @EARS-44 @EARS-45 @EARS-46 @EARS-47 @EARS-49 @learning-admin-journeys @journey
  Scenario: A staff member uploads a lesson video, sees it through to Kinescope and publishes the lesson
    Given a staff member who may edit the draft course "ortho-draft" is signed in to the admin with a second factor
    And the draft course holds a lesson with the video step "Тест Лахмана" with no source
    When the staff member uploads the video file "lachman.mp4" into the step
    Then the step shows the upload as «uploading» with its uploaded share
    And the file is stored as a master in the private bucket and never passes through the API
    And the step shows the handoff as «sending» and then «processing»
    When the staff member publishes the lesson while the video is processing
    Then publishing is refused with "409 PUBLISH_REQUIREMENTS_NOT_MET" naming the upload of the step "Тест Лахмана"
    When Kinescope reports the video done
    Then the step shows «done» and its source is "kinescope" with the Kinescope video id
    When the staff member publishes the lesson
    Then the lesson is published

  @EARS-50 @EARS-52 @EARS-10 @learning-doctor-journeys @journey
  Scenario: A doctor watches a lesson video played by Kinescope and the step counts
    Given the video step "Тест Лахмана" of lesson 1 of "ortho-basic" has a Kinescope source
    And a doctor is signed in on the doctor storefront
    When the doctor opens the step "Тест Лахмана"
    Then the step read carries a drmAuthToken bound to that Kinescope video with no personal data in it
    And the Kinescope player plays the video inside the step with no link to watch it on Kinescope
    When the player's TimeUpdate reaches the end of the video
    Then the step shows «Просмотрено 100 %» and is done

  @EARS-47 @rule
  Scenario: A handoff whose outcome is unknown adopts the video Kinescope already made
    Given a stored master of the video step "Тест Лахмана" whose handoff "H-1" is recorded as sending
    And the POST to Kinescope for "H-1" timed out after Kinescope had created the video titled "H-1"
    When the handoff is attempted again
    Then the project is searched for a video titled "H-1" before any new POST
    And the found video is adopted as the handoff's video and the handoff is processing
    And no second video is created

  @EARS-47 @EARS-49 @rule
  Scenario: A handoff whose outcome is unknown and whose video is not found is sent again under the same id, and the recorded video wins over a late duplicate
    Given a stored master whose handoff "H-2" is recorded as sending after a dropped connection
    And the project holds no video titled "H-2"
    When the handoff is attempted again
    Then the master is sent again with the title "H-2"
    And the video id Kinescope returns is recorded as the handoff's video and the handoff is processing
    When the first POST's video titled "H-2", created earlier than the recorded one, appears in the project
    And the reconciliation runs
    Then the recorded video stays the handoff's video and the earlier-created one is deleted through the Kinescope API

  @EARS-47 @rule
  Scenario: Of several videos found for a handoff with no recorded video, the earliest-created is adopted and the others are deleted
    Given a stored master whose handoff "H-3" is recorded as sending with no video id after a timeout
    And the project holds two videos titled "H-3"
    When the handoff is attempted again
    Then the earlier-created video is adopted and its id recorded as the handoff's video
    And the other video titled "H-3" is deleted through the Kinescope API and no new POST is sent

  @EARS-49 @rule
  Scenario: A duplicate that appears after the handoff is done is deleted within 24 hours
    Given the handoff "H-4" of the video step "Тест Лахмана" reached done 2 hours ago with its recorded video as the step's source
    And a second video titled "H-4" appears in the project
    When the reconciliation runs
    Then the second video is deleted through the Kinescope API
    And the step's source and the handoff's video are unchanged
    Given the handoff "H-4" reached done more than 24 hours ago
    When the reconciliation runs
    Then the project is not searched for "H-4" again

  @EARS-46 @EARS-47 @rule
  Scenario: A failed fetch shows the error and «Отправить заново» resends the same master
    Given a staff member who may edit the draft course "ortho-draft" is signed in to the admin with a second factor
    And the handoff of a video step's master ended with Kinescope reporting "error"
    Then the step shows «error» with its reason and «Отправить заново»
    When the staff member chooses «Отправить заново»
    Then a new handoff of the same master is sending and no file is uploaded again
    When the staff member asks to resend a handoff that is processing
    Then the request is refused with "409 INVALID_TRANSITION" and nothing changes

  @EARS-48 @rule
  Scenario: A webhook with wrong credentials or a forged status changes nothing
    Given a handoff whose Kinescope video the Kinescope API reports as processing
    When a request reaches "/v1/integrations/kinescope/webhook" with wrong Basic credentials
    Then it is answered "401" with no call to Kinescope and nothing changes
    When a request reaches the webhook with no Basic credentials
    Then it is answered "401" with no call to Kinescope and nothing changes
    When a request with the right Basic credentials names that video with the status "done" in its body
    Then the video's status is re-read through the Kinescope API
    And the handoff stays processing and the step keeps its source
    When a request with the right Basic credentials names a video no handoff of this environment records
    Then it is answered "200" and nothing changes

  @EARS-49 @rule
  Scenario: Reconciliation finishes a handoff whose webhook never came
    Given a handoff that is processing and whose webhook was lost
    And the Kinescope API reports its video done
    When the reconciliation runs
    Then the step's source is "kinescope" with that video id and the handoff is done
    Given a handoff that is still processing after the give-up setting
    When the reconciliation runs
    Then the handoff is error with the reason that Kinescope did not finish

  @EARS-51 @rule
  Scenario: The DRM check refuses wrong credentials, a token for another video, an expired token and a forged one
    Given a drmAuthToken issued for the Kinescope video "kv-1"
    When Kinescope asks "/v1/integrations/kinescope/drm-auth" about the video "kv-1" with that token and the environment's callback credentials
    Then the answer is "200"
    When a request asks about the video "kv-1" with that token and wrong callback credentials
    Then the answer is "403"
    When Kinescope asks about the video "kv-2" with the same token
    Then the answer is "403"
    When Kinescope asks about the video "kv-1" with that token after it expired
    Then the answer is "403"
    When Kinescope asks about the video "kv-1" with a token signed by another key or with no token
    Then the answer is "403"
    And neither the IP nor the user agent of the request is stored

  @EARS-50 @rule
  Scenario: A guest and a locked step get no DRM token
    Given the video step "Разрыв ПКС у бегуньи" of lesson 2 of "ortho-basic" has a Kinescope source
    When a guest reads the step
    Then the read is refused with "401" and carries no drmAuthToken
    When a doctor who has not done lesson 1 reads the step
    Then the read is refused with "403 LEARNING_STEP_LOCKED" and carries no drmAuthToken
    And the course path read carries no drmAuthToken

  @EARS-44 @rule
  Scenario: A Kinescope source cannot be typed in by hand
    Given a staff member who may edit the draft course "ortho-draft" is signed in to the admin with a second factor
    When the staff member sets a video step's source to the provider "kinescope" with a video id
    Then the write is refused with a field error on the provider and nothing changes
    When the staff member sets the source to the provider "rutube" with a Rutube id
    Then the write is accepted

  @EARS-45 @rule
  Scenario: An upload that is not a video, too large or incomplete is refused
    Given a staff member who may edit the draft course "ortho-draft" is signed in to the admin with a second factor
    When the staff member starts an upload of a file of the type "application/pdf" into a video step
    Then the upload is refused before any upload URL is issued
    When the staff member starts an upload declaring a size above the upload ceiling
    Then the upload is refused before any upload URL is issued
    When the staff member completes an upload whose stored size differs from the declared size
    Then the completion is refused with a field error and nothing is handed to Kinescope

  @EARS-36 @EARS-47 @rule
  Scenario: A series part's video is uploaded and its length comes from Kinescope
    Given a staff member who may edit the draft course "ortho-draft" is signed in to the admin with a second factor
    And the draft course holds an interactive-series step with an intro and two options
    When the staff member uploads a video into the second option's branch
    And publishes the lesson while that branch's video is processing
    Then publishing is refused with "409 PUBLISH_REQUIREMENTS_NOT_MET" naming the branch's upload
    When Kinescope reports the branch's video done
    Then the branch's source is "kinescope" with its media length from Kinescope

  @EARS-53 @rule
  Scenario: Each environment configures only its own project and only production registers the webhook
    Given the stage API is configured with the stage Kinescope project and the drm-auth callback URL of the stage main slot
    When the stage API boots with "KINESCOPE_ACCOUNT_SETTINGS=apply"
    Then it refuses to boot
    When the stage API boots without it
    Then it sets the strict DRM authorisation callback of the stage project only to the stage main slot's drm-auth route
    And it never calls the workspace-wide DRM authorisation setting nor the webhooks of the account
    When the stage API hands a master over
    Then the video is created in the stage project
    When the production API receives a webhook naming that stage video
    Then it is answered "200" and nothing changes in production
    When the production API boots with "KINESCOPE_ACCOUNT_SETTINGS=apply"
    Then it sets the strict DRM authorisation callback of the production project to production's drm-auth route
    And it registers the account's webhook of video status changes at production's webhook route with its Basic credentials
    When a local dev API boots with no callback URL
    Then it configures no DRM authorisation and calls no account-wide Kinescope endpoint

  @EARS-54 @EARS-55 @EARS-47 @rule
  Scenario: The first video of a lesson creates its folder path and gets a readable title
    Given the environment's Kinescope project has no folder of the integration yet
    And the lesson "Разрыв ПКС" sits in the module "Колено" of the course "Ортопедия: основы" of the school "Школа ортопедии"
    And a staff member who may edit the course is signed in to the admin with a second factor
    When the staff member uploads a video into the lesson's video step "Механизм травмы"
    Then the folders "Курсы" / "Школа ортопедии" / "Ортопедия: основы" / "Колено" / "Разрыв ПКС" are created once, each recorded before the next
    And the master is handed over with the "Разрыв ПКС" folder as its parent and titled with its handoff id
    When Kinescope answers with the video id
    Then the video is titled "Разрыв ПКС — Механизм травмы" and its description holds the handoff id
    When the staff member uploads a video into another lesson of the module "Колено"
    Then only that lesson's folder is created, under the existing "Колено" folder

  @EARS-54 @rule
  Scenario: A folder creation whose outcome is unknown is never repeated blindly and never takes an editor's folder
    Given a handoff needs the module folder "Колено" under the recorded course folder and its creation timed out
    And an editor's own folder "Колено" holding a video sits under the same course folder
    When the next attempt resolves the folder
    Then it first reads the project's folders
    And the editor's folder is not adopted because it holds something
    And a folder "Колено" there whose only content is an empty subfolder is not adopted, because a folder of the project's list names it as its parent
    And an empty folder "Колено" under the course folder that no node holds is adopted, creating none
    And when there is no such folder it creates "Колено" once

  @EARS-55 @EARS-49 @rule
  Scenario: A rename in DS reaches Kinescope by the next reconciliation and the video id stays
    Given the video step "Механизм травмы" of the lesson "Разрыв ПКС" plays the Kinescope video "kv-7" from that lesson's folder
    When a staff member renames the lesson to "Разрыв передней крестообразной связки"
    And the reconciliation runs
    Then the lesson's folder is renamed to "Разрыв передней крестообразной связки"
    And "kv-7" is retitled "Разрыв передней крестообразной связки — Механизм травмы"
    And the step's source is still "kinescope" with "kv-7" and its doctors' tokens stay valid
    When the reconciliation runs again with nothing changed in DS
    Then it makes no call that changes Kinescope

  @EARS-55 @rule
  Scenario: Series parts are titled by their place and a superseded video is marked unused
    Given the interactive-series step "Выбор тактики" of the lesson "Разрыв ПКС" has Kinescope videos for its intro and two options
    Then they are titled "Разрыв ПКС — Выбор тактики — вступление", "… — вариант 1" and "… — вариант 2"
    When a staff member swaps the two options and the reconciliation runs
    Then the two option videos are retitled by their new places
    When a new upload of the first option reaches done
    Then the earlier video of the first option stays in its folder titled "Разрыв ПКС — Выбор тактики — вариант 1 (не используется)"

  @EARS-54 @EARS-55 @rule
  Scenario: A lesson moved to another module moves its videos and the old folder is retired, never deleted
    Given the lesson "Разрыв ПКС" with its videos in the folder of the module "Колено"
    When the lesson comes under the module "Спортивная травма" and the reconciliation runs
    Then a "Разрыв ПКС" folder is created under the "Спортивная травма" folder
    And each of the lesson's laid-out videos is moved there through "PUT /v1/videos/{id}/move" with its video id unchanged
    And the old folder is renamed "Разрыв ПКС (не используется)" and keeps whatever else it holds
    And no folder is deleted

  @EARS-54 @EARS-55 @rule
  Scenario: A module moved to another course rebuilds its path and retires the old subtree
    Given the module "Колено" of the course "Ортопедия: основы" holds the lessons "Разрыв ПКС" with laid-out videos and "Мениск" with none
    When the module comes under the course "Спортивная медицина" and the reconciliation runs
    Then the old "Колено" folder and the "Разрыв ПКС" folder below it are renamed with " (не используется)" and written no more
    And "Колено" / "Разрыв ПКС" are created under the "Спортивная медицина" folder and the lesson's videos are moved there
    And no folder is created for "Мениск" until it has a video
    When the module is later renamed "Коленный сустав"
    Then only its new folder is renamed

  @EARS-54 @EARS-53 @rule
  Scenario: Material uploaded by hand is never touched
    Given an editor uploaded a promo video by hand into the project root and another into the "Колено" folder
    When the reconciliation runs and lays out every lesson video
    Then neither hand-uploaded video is retitled, moved or deleted
    And no folder outside the integration's records is renamed or deleted

  @EARS-55 @EARS-49 @rule
  Scenario: A hand-uploaded video linked to a step is left exactly as found
    Given an editor uploaded the video "kv-h" by hand into the project root titled "ПКС финал"
    And it is linked through the media registry as the source of the video step "Механизм травмы" of the lesson "Разрыв ПКС"
    When a staff member renames the lesson and the reconciliation runs
    Then "kv-h" keeps its title "ПКС финал", its description and its place in the project root
    And the step plays "kv-h" from where it lies

  @EARS-47 @EARS-55 @rule
  Scenario: A late duplicate is still found by the handoff id after the readable title is set
    Given a handoff "H-9" whose recorded video is titled "Разрыв ПКС — Механизм травмы"
    When a second video titled "H-9" appears in the lesson folder within 24 hours of done
    Then the reconciliation deletes the second video and keeps the recorded one

  @EARS-55 @EARS-49 @rule
  Scenario: Videos handed over before the taxonomy are laid out by the first run
    Given a Kinescope video recorded for a done handoff sits in the project root titled with its handoff id
    When the reconciliation runs with the layout in place
    Then the folders of its lesson's path are created
    And the video is moved into its lesson's folder and retitled with its readable title

  @EARS-56 @EARS-57 @EARS-61 @journey
  Scenario: A staff member adds existing events to a lesson of a published course
    Given a staff member who may edit lesson 1 is signed in to the admin
    And lesson 1 is published
    And the published doctor events "Осмотр коленного сустава: практический семинар" and "Конгресс по ортобиологии"
    And a cancelled event with the same title as the seminar
    When the staff member searches the event picker of lesson 1 for the seminar
    Then the two events of that title differ by the date and the state in their options
    When the staff member adds both published events to lesson 1 on the composition screen
    Then both are saved as optional with no change dialog
    And each shows its title, date, format, state and that doctors see it
    When the staff member moves "Конгресс по ортобиологии" to the first place and opens the course path
    Then the path shows "Конгресс по ортобиологии" before the seminar, after the last step of lesson 1
    When the staff member tries to add an event of the audience experts
    Then the event field shows that the event is for experts only and nothing is saved

  @EARS-57 @EARS-61 @rule
  Scenario Outline: Events of a lesson are edited whatever the lesson's state
    Given a <lesson> lesson of a published course
    When a staff member adds an optional event, moves it and removes it
    Then every write is saved at once with no change dialog
    And a write with a stale version of the lesson is refused and nothing changes
    And editing a step of that lesson is <step edit>

    Examples:
      | lesson    | step edit |
      | draft     | accepted  |
      | published | refused   |

  @EARS-13 @EARS-58 @EARS-59 @EARS-60 @journey
  Scenario: A doctor reaches the page of an event from the path and from a lesson step
    Given a doctor is signed in on the doctor storefront and has done no step of the course
    And lesson 2 has the optional published event "Осмотр коленного сустава: практический семинар"
    When the doctor opens "/courses/ortho-basic"
    Then the event is a branch beside the line after the last step of lesson 2, with no lock
    And lesson 2 still reads as 2 steps with its duration unchanged
    And «Начать курс» opens the step "Тест Лахмана"
    When the doctor opens the event from the path
    Then the existing event page of the seminar opens
    When the doctor opens the locked step "Разрыв ПКС у бегуньи"
    Then the screen shows the locked reason and the section «Событие к уроку» with the event card and «Участие по желанию: в зачёт урока не входит.»

  @EARS-22 @EARS-58 @EARS-59 @journey
  Scenario: A guest reaches the page of an event from the course path
    Given a visitor who is not signed in
    And lesson 1 has the optional published event "Осмотр коленного сустава: практический семинар"
    When the visitor opens "/courses/ortho-basic" and selects the event
    Then the public event page opens without registration

  @EARS-57 @rule
  Scenario Outline: An event doctors cannot be sent to is refused with its reason
    Given <event>
    When a staff member adds it to lesson 1
    Then the write is refused with a field error on the event that names the reason
    And the events of lesson 1 are unchanged

    Examples:
      | event                                        |
      | an event of the audience experts             |
      | a hidden event                               |
      | a cancelled event                            |
      | a removed event                              |
      | an event that already stands in lesson 1     |

  @EARS-58 @EARS-61 @rule
  Scenario Outline: Whether an event is shown follows its state at the moment of reading
    Given lesson 1 has an event that is now <state>
    When the course path and lesson 1 are read by a doctor and by a guest
    Then the event is <shown>

    Examples:
      | state                                | shown                                             |
      | published, live, ended or in archive | in both reads                                     |
      | cancelled after publication          | in both reads, marked «Отменено»                  |
      | a draft                              | absent, and the admin says it is not published    |
      | cancelled before publication         | absent, and the admin says so                     |
      | hidden                               | absent, and the admin says it is hidden           |
      | changed to the audience experts      | absent, and the admin says it is for experts only |

  @EARS-58 @EARS-59 @EARS-60 @rule
  Scenario Outline: Whether an event has passed is computed on the read
    Given lesson 1 has an event with no recording that is <event>
    When a doctor opens the course path and a step of lesson 1
    Then the event reads as <reading>
    And the event itself is unchanged

    Examples:
      | event                                                               | reading               |
      | ended                                                               | «Прошло · без записи» |
      | in archive                                                          | «Прошло · без записи» |
      | published, with its planned end and the air window behind           | «Прошло · без записи» |
      | published, with its planned end behind and the air window open      | still to come         |
      | published, with the air window behind and its planned end ahead     | still to come         |
      | live after its planned end                                          | «Идёт сейчас»         |
      | cancelled after publication, with its start behind                  | «Отменено»            |

  @EARS-56 @EARS-11 @rule
  Scenario: An optional event takes no part in completion
    Given lesson 1 has an optional event the doctor did not attend
    When the doctor finishes every step of lesson 1
    Then lesson 1 is done and the next lesson opens
    And the lesson's step count and duration do not include the event
    And feature 025 has received nothing about the event

  @EARS-4 @EARS-56 @rule
  Scenario: A lesson with an event and no step cannot be published
    Given a draft lesson with one event and no step
    When a staff member publishes it
    Then publishing is refused naming the missing step

  @EARS-62 @rule
  Scenario: A required event holds the course and nothing before it
    Given the published course "ortho-basic" has a required event in lesson 1
    When a doctor who took no part in the event finishes every lesson of the course
    Then every lesson is done
    And the course is not done until the doctor's participation is recorded

  @EARS-62 @EARS-63 @EARS-64 @EARS-65 @journey
  Scenario: A doctor who missed a required event completes the course through a substitute
    Given the course "ortho-basic" has the required event "Осмотр коленного сустава: практический семинар" in lesson 1 and leads to a document
    And a doctor is registered for it, did not take part, and has done every lesson of the course
    When the doctor opens "/courses/ortho-basic" after the event has passed
    Then the event stands on the path line with «Участие не отмечено» and «Курс завершится после участия.»
    And the document block says «Все уроки пройдены. Курс завершится после участия в обязательном событии — тогда документ станет доступен.»
    When a learning_rules_editor attaches "Конгресс по ортобиологии" as its substitute and confirms the change dialog
    And the doctor's participation in the congress is recorded
    Then the congress on the path reads «Вы участвовали» and the seminar carries no participation mark
    And the course is done and its document becomes available

  @EARS-62 @rule
  Scenario: A required event holds the course and nothing else
    Given lesson 1 has a required event the doctor did not attend
    When the doctor finishes every step of lesson 1
    Then lesson 1 is done and the next lesson opens
    And after the last lesson the module is done and the course is not, with no current step
    And a course rule overridden by the school keeps the requirement

  @EARS-63 @rule
  Scenario Outline: What meets a required event
    Given a required event and a doctor for whom <fact>
    When the course is evaluated
    Then the requirement is <result>

    Examples:
      | fact                                                              | result  |
      | a present attendance mark of the event is recorded                | met     |
      | the room presence reaches the resolved share of the event         | met     |
      | the room presence stays below that share                          | not met |
      | only a registration exists                                        | not met |
      | participation in the published replacement is recorded            | met     |
      | participation in an earlier, since re-pointed replacement is recorded | met |
      | participation in an attached substitute is recorded               | met     |
      | a learning_rules_editor marked participation by hand              | met     |
      | the event was cancelled and nothing else is recorded              | not met |

  @EARS-63 @rule
  Scenario: Attendance is recorded for any event and judged when a course needs it
    Given a broadcast no lesson refers to, in whose room a doctor was present for 60 % of its duration
    When the broadcast ends
    Then one online attendance fact of the doctor holds the share 60
    When the broadcast becomes a required event of a course whose resolved presence share is 70
    Then the requirement is not met
    When the presence share of that course becomes 50
    Then the requirement is met and no new fact was written

  @EARS-63 @EARS-65 @rule
  Scenario Outline: A substitute is attached only when the required event can no longer be attended
    Given a published lesson with a required event that is <event>
    When a learning_rules_editor attaches another event of the lesson as its substitute
    Then the write is <result>

    Examples:
      | event                     | result                         |
      | published and still ahead | refused with a field error     |
      | live                      | refused with a field error     |
      | still a draft             | refused with a field error     |
      | published and has passed  | saved through the change dialog |
      | ended                     | saved through the change dialog |
      | cancelled                 | saved through the change dialog |
      | hidden                    | saved through the change dialog |

  @EARS-64 @rule
  Scenario: A cancelled required event met by its replacement is not shown as attended
    Given a required event is cancelled and the doctor's participation in its replacement is recorded
    When the doctor opens the path and a step of the lesson
    Then the cancelled event reads «Отменено» with no «Вы участвовали»
    And the step screen says «Участие в событии засчитано для завершения курса.»

  @EARS-65 @EARS-64 @rule
  Scenario: A cancelled required event asks staff to act
    Given a required event of a published course is cancelled without a replacement
    When a staff member opens the lesson on the composition screen
    Then the event is marked as needing action with the reason and the two ways out
    And a doctor sees it marked «Отменено» with «Вместо него назначат другое событие.»

  @EARS-58 @EARS-64 @EARS-65 @rule
  Scenario: A required event nobody closed asks staff to act once it has passed
    Given a required seminar is still published, with its planned end and the air window behind
    When a staff member opens the lesson on the composition screen
    Then the seminar is marked as needing action because it has passed
    And a doctor who did not take part sees «Участие не отмечено»

  @EARS-65 @EARS-31 @rule
  Scenario: Making an event required on a published course is a rule change
    Given a published course that a doctor has done and whose published lesson 1 has an optional event the doctor did not attend
    When a staff member without the learning-rules role sets the event to required
    Then the write is refused and nothing changes
    When a learning_rules_editor sets it to required and keeps the earned completions
    Then the dialog has shown 1 affected doctor
    And the doctor's course stays done and no kept credit of a lesson is re-judged

  @EARS-65 @EARS-31 @rule
  Scenario: Unpublishing a lesson does not bypass the rule change
    Given a published course that a doctor has done and whose lesson 1 was unpublished
    When a staff member without the learning-rules role sets an event of lesson 1 to required
    Then the write is refused and nothing changes
    When a learning_rules_editor opens the lesson
    Then the screen says «Урок снят с публикации. Опубликуйте его, чтобы изменить обязательные события.» and the controls of the requirements are disabled
    When a learning_rules_editor sends the change all the same
    Then the write is refused on the participation and nothing changes
    When lesson 1 is published again
    Then the doctor's course stays done and the event can be set to required through the change dialog

  @EARS-31 @rule
  Scenario: Completions required again while a lesson is unpublished stay required when it is published
    Given a published course of two lessons that a doctor has done and whose lesson 2 was unpublished
    When a learning_rules_editor saves a rule of lesson 2 that the doctor does not meet, choosing «Потребовать заново»
    Then the dialog has shown 1 affected doctor
    When a step is added to lesson 2 and it is published again
    Then lesson 2, its module and the course are not done for the doctor
    And lesson 1 stays done for the doctor

  @EARS-31 @rule
  Scenario: A lesson published again after an edit takes nothing from a doctor who meets the rules
    Given a published course of two lessons that a doctor has done and whose lesson 2 was unpublished
    When a learning_rules_editor saves a rule of lesson 2 that the doctor meets, choosing «Потребовать заново»
    And a step is added to lesson 2 and it is published again
    Then lesson 2, its module and the course stay done for the doctor

  @EARS-31 @rule
  Scenario: A rule change is judged by the exit test the doctors passed, not by the one the edit puts in its place
    Given a published course of two lessons that a doctor has done and whose lesson 2 was unpublished
    And the exit test of lesson 2 was replaced by another one
    When a learning_rules_editor saves a rule of lesson 2 that the doctor does not meet, choosing «Потребовать заново»
    Then the dialog has shown 1 affected doctor
    When lesson 2 is published again
    Then lesson 2, its module and the course are not done for the doctor

  @EARS-31 @rule
  Scenario: Neither a later change nor another lesson's publish gives back what was required again
    Given a published course of three lessons that a doctor has done and whose lessons 2 and 3 were unpublished
    And a learning_rules_editor saved a rule of lesson 2 that the doctor does not meet, choosing «Потребовать заново»
    When a learning_rules_editor saves a rule of lesson 1 that the doctor does not meet, choosing «Сохранить заработанные зачёты»
    And lesson 3 is published again and then lesson 2
    Then lessons 1 and 3 stay done for the doctor
    And lesson 2, its module and the course are not done for the doctor

  @EARS-31 @rule
  Scenario: A lesson the doctor finished the course without hides nothing from «Потребовать заново»
    Given a published course of three lessons that a doctor has done while lesson 3 was unpublished
    And lesson 2 was unpublished after that
    When a learning_rules_editor saves a rule of lesson 2 that the doctor does not meet, choosing «Потребовать заново»
    Then the dialog has shown 1 affected doctor
    When lesson 2 is published again
    Then lesson 2, its module and the course are not done for the doctor

  @EARS-31 @rule
  Scenario: A fact that finishes nothing gives back nothing that was required again
    Given a published course of two lessons that a doctor has done
    And a learning_rules_editor saved a rule of lesson 2 that the doctor does not meet, choosing «Потребовать заново»
    And lesson 2 was unpublished after that
    When the doctor opens a finished step of lesson 1 again
    Then no completion of the course is recorded
    When lesson 2 is published again
    Then lesson 2, its module and the course are not done for the doctor

  @EARS-62 @rule
  Scenario: Editing a lesson completes no course without participation
    Given a published course whose published lesson 1 has a required event
    And two doctors have done every lesson, and only the second one took part in the event
    When a staff member without the learning-rules role unpublishes lesson 1, adds a step and publishes it again
    Then the first doctor's course was done neither meanwhile nor after
    And the second doctor's course stays done
