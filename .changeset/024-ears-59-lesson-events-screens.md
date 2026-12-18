---
"@ds/admin": minor
"@ds/design-system": minor
"@ds/doctor": minor
"@ds/events-storefront": minor
"@ds/learning": minor
---

024 EARS-59/60/61 (#4839): the screens of the events in a lesson. The course path of the doctor storefront shows a lesson's events after its last step: a calendar leaf on a branch beside the line, the kind, weekday and time, the title in at most three lines and the state, or «Вы записаны». It links to the event page, carries no lock, and «Начать курс» / «Продолжить» still point at a step. Every step screen of such a lesson, a locked one and a guest's included, shows «Событие к уроку» / «События к уроку» with the card of the events feed, through the new `@ds/events-storefront/event-cards`. On the admin lesson screen staff add events through the event picker, whose options name the date and the state, put them in order and remove them, on a draft and on a published lesson alike; each event says whether doctors see it and why not, and a refused choice says why on the field until another is picked. `Link` of `@ds/design-system` gains the variant `title`: a title of at most three lines, underlined on each.
